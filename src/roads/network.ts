// Road graph: nodes + cubic-bezier segments. Handles snapping, splitting at
// crossings, vertical profiles (bridges over water), terrain grading, trims at
// intersections, upgrades (ONE MORE LANE) and removal.
import { WATER } from '../config';
import { Emitter } from '../core/events';
import { fromBase64, toBase64 } from '../core/snapshot';
import {
  bezPoint, clamp, closestOnSampled, Cubic, dist, lerp, lineCubic, norm, Sampled, sampleCubic, segIntersect,
  smoothstep, SpatialHash, splitCubic, sub, tAt, tangentAt, V2,
} from '../core/math';
import type { Terrain } from '../world/terrain';
import type { Trees } from '../world/trees';
import { ROAD_TYPES, RoadType, RoadTypeId } from './roadTypes';
import { roadName } from './names';

export interface RNode {
  id: number;
  x: number;
  z: number;
  y: number;
  segs: number[];
}

export interface RSeg {
  id: number;
  a: number;
  b: number;
  type: RoadTypeId;
  curve: Cubic;
  samp: Sampled;
  hs: number[]; // road surface height per sample
  ground: number[]; // terrain height under each sample at build time
  length: number;
  name: string;
  street: number; // segments drawn in one stroke share a street id
  trimA: number;
  trimB: number;
  minX: number;
  minZ: number;
  maxX: number;
  maxZ: number;
  builtDay: number;
  /** vehicles currently on the segment, per direction [a->b, b->a] */
  load: [number, number];
  /** smoothed congestion 0..1+ (volume / capacity) */
  vc: number;
  blocked: number; // seconds a lane is blocked (crash, protest)
  /** overpass: raised this many metres mid-span, with ramps; roads it crosses
   * pass underneath instead of joining it */
  over?: number;
}

/** Roads meeting at a node must be at least this far apart (radians). */
export const MIN_JUNCTION_ANGLE = (15 * Math.PI) / 180;

export type Snap =
  | { kind: 'node'; id: number; x: number; z: number }
  | { kind: 'seg'; id: number; t: number; x: number; z: number }
  | { kind: 'free'; x: number; z: number };

export interface Plan {
  ok: boolean;
  reason?: string;
  /** the commune whose land the road would cross (the tool offers its buy-out / lawsuit) */
  blocker?: number;
  /** rise over run between the two ends (the rule allows 15%, plus 2 m of slack) */
  grade?: number;
  /** homes and shops this road would bulldoze (and which: the preview outlines them) */
  demolish?: number;
  demolishIds?: number[];
  length: number;
  cost: number;
  grant: number;
  bridgeLen: number;
  crossings: V2[];
}

type Events = {
  segAdded: RSeg;
  segRemoved: RSeg;
  /** Only a junction end was pulled back (trimA/trimB): same id, length and route. */
  segTrimmed: RSeg;
  segChanged: RSeg;
  /** A street joined mid-piece: `old` is gone and `into` (two new ids) is the same road, so whatever remembered `old` can follow it. */
  segSplit: { old: number; into: [RSeg, RSeg] };
  nodeChanged: RNode;
  changed: void;
};

/**
 * A road as saved: id, its two nodes, type, the curve's four points, name, street, the day it was built, the overpass height (0 for
 * none), then what makes a reload exact (saves from before had none of it): the surface and ground profiles as the bytes of
 * Float32Arrays (base64), congestion, the seconds a lane is still blocked and the cars on it each way.
 */
type SegRow = [number, number, number, RoadTypeId, [number, number][], string, number, number, number?, string?, string?, number?, number?, number?, number?];
const f32 = (a: readonly number[]) => toBase64(new Float32Array(a));
const unf32 = (s: string) => Array.from(new Float32Array(fromBase64(s).buffer));

const MAX_PIECE = 110; // long strokes are split into pieces this long
const BRIDGE_DECK = WATER + 5.5;

/** The middle of a road, along its length: where news about it happened. */
export function segMiddle(seg: RSeg): { x: number; z: number } {
  const p = seg.samp.pts[seg.samp.pts.length >> 1];
  return { x: p.x, z: p.z };
}

export class RoadNetwork {
  /** The starter access road is built before the player takes control. */
  get hasPlayerStreet(): boolean {
    for (const seg of this.segs.values()) if (seg.name !== 'Old County Road') return true;
    return false;
  }
  nodes = new Map<number, RNode>();
  segs = new Map<number, RSeg>();
  events = new Emitter<Events>();
  day = 0;
  private nextNode = 1;
  private nextSeg = 1;
  private nextStreet = 1;
  private hash = new SpatialHash<number>(64);
  /** Areas where roads may not go (hippie communes). */
  blockers: { x: number; z: number; r: number; name: string; id: number }[] = [];
  /** the rule and the way out when a road would cross a commune (set by the game, which knows the prices) */
  blockerReason?: (id: number) => string;
  /** buildings under a planned road's pavement: a reason it can't go (a service
   * or landmark in the way), and which zoned buildings it would bulldoze */
  buildingsUnder?: (pts: V2[], halfWidth: number) => { reason?: string; demolish: number; ids?: number[] };
  /** land the player may build on (null = everywhere); see sim/land.ts */
  allowed: ((x: number, z: number) => boolean) | null = null;
  /** new road pieces went down: once per build(), or once for everything built inside together() */
  onBuilt?: (segIds: number[]) => void;
  /** ONE MORE LANE widened a piece in place; lanes = its lanes now, both ways together */
  onLaneAdded?: (seg: RSeg, lanes: number) => void;
  /** trees came down for a road (count > 0 only): (x, z) the middle of the piece's box, r the box's half diagonal (m) */
  onTreesCut?: (x: number, z: number, r: number, count: number) => void;
  /** ids built so far inside together(), or null outside it */
  private held: number[] | null = null;

  constructor(public terrain: Terrain, public trees: Trees) {}

  type(id: RoadTypeId): RoadType {
    return ROAD_TYPES[id];
  }

  // ------------------------------------------------------------------ queries
  segsNear(minX: number, minZ: number, maxX: number, maxZ: number): RSeg[] {
    const out: RSeg[] = [];
    for (const id of this.hash.query(minX, minZ, maxX, maxZ)) {
      const s = this.segs.get(id);
      if (s && s.maxX >= minX && s.minX <= maxX && s.maxZ >= minZ && s.minZ <= maxZ) out.push(s);
    }
    return out;
  }

  /** Closest segment to a point within maxDist of its edge. */
  pickSeg(x: number, z: number, extra = 2): { seg: RSeg; s: number; t: number; d: number } | null {
    let best: { seg: RSeg; s: number; t: number; d: number } | null = null;
    for (const seg of this.segsNear(x - 40, z - 40, x + 40, z + 40)) {
      const c = closestOnSampled({ x, z }, seg.samp);
      const hw = this.type(seg.type).width / 2;
      if (c.d < hw + extra && (!best || c.d - hw < best.d)) best = { seg, s: c.s, t: c.t, d: c.d - hw };
    }
    return best;
  }

  /** half the width of the widest kind of road there is */
  private widestHalf = 0;

  /**
   * Is the point on a road, or within `extra` metres of its edge? The same answer as `pickSeg(x, z, extra) !== null` for an
   * `extra` up to 40, at a fraction of the work: it asks only the roads whose middle could be that near (pickSeg asks every
   * road within 40 m and measures each to find the nearest), and stops at the first that is.
   */
  onRoad(x: number, z: number, extra = 2): boolean {
    if (!this.widestHalf) for (const t of Object.values(ROAD_TYPES)) this.widestHalf = Math.max(this.widestHalf, t.width / 2);
    // (a road this near has a point of its middle within r of here, so its bounds cross this box)
    const r = this.widestHalf + extra;
    if (!this.hash.any(x - r, z - r, x + r, z + r)) return false;
    const p = { x, z };
    for (const seg of this.segsNear(x - r, z - r, x + r, z + r)) if (closestOnSampled(p, seg.samp).d < this.type(seg.type).width / 2 + extra) return true;
    return false;
  }

  snap(x: number, z: number, radius = 10): Snap {
    let bestNode: RNode | null = null;
    let bd = Infinity;
    for (const n of this.nodes.values()) {
      const d = Math.hypot(n.x - x, n.z - z);
      const hw = Math.max(0, ...n.segs.map((s) => this.type(this.segs.get(s)!.type).width / 2));
      if (d < Math.max(radius, hw + 3) && d < bd) { bd = d; bestNode = n; }
    }
    if (bestNode) return { kind: 'node', id: bestNode.id, x: bestNode.x, z: bestNode.z };
    const p = this.pickSeg(x, z, 3);
    if (p) {
      const pt = bezPoint(p.seg.curve, p.t);
      // snap to an end node if we're close to one
      const len = p.seg.length;
      if (p.s < 12) { const n = this.nodes.get(p.seg.a)!; return { kind: 'node', id: n.id, x: n.x, z: n.z }; }
      if (len - p.s < 12) { const n = this.nodes.get(p.seg.b)!; return { kind: 'node', id: n.id, x: n.x, z: n.z }; }
      return { kind: 'seg', id: p.seg.id, t: p.t, x: pt.x, z: pt.z };
    }
    return { kind: 'free', x, z };
  }

  /** Directions of the roads leaving a snapped point (a node's arms, or both ways along a road). */
  armDirs(s: Snap): V2[] {
    if (s.kind === 'node') {
      const n = this.nodes.get(s.id);
      if (!n) return [];
      return n.segs.map((id) => {
        const seg = this.segs.get(id)!, pts = seg.samp.pts;
        return seg.a === n.id ? norm(sub(pts[Math.min(3, pts.length - 1)], pts[0])) : norm(sub(pts[Math.max(0, pts.length - 4)], pts[pts.length - 1]));
      });
    }
    if (s.kind === 'seg') {
      const seg = this.segs.get(s.id);
      if (!seg) return [];
      const a = bezPoint(seg.curve, Math.max(0, s.t - 0.01)), b = bezPoint(seg.curve, Math.min(1, s.t + 0.01));
      const d = norm(sub(b, a));
      return [d, { x: -d.x, z: -d.z }];
    }
    return [];
  }

  /** Direction a snapped road would continue in (for freeform/curve tools). */
  continueDir(s: Snap): V2 | null {
    if (s.kind !== 'node') return null;
    const n = this.nodes.get(s.id)!;
    if (n.segs.length !== 1) return null;
    const seg = this.segs.get(n.segs[0])!;
    const pts = seg.samp.pts;
    if (seg.a === n.id) return norm(sub(pts[0], pts[Math.min(3, pts.length - 1)]));
    return norm(sub(pts[pts.length - 1], pts[Math.max(0, pts.length - 4)]));
  }

  // ------------------------------------------------------------------ planning
  plan(start: Snap, curve: Cubic, typeId: RoadTypeId, money = Infinity, opts: { over?: number } = {}): Plan {
    const t = this.type(typeId);
    const samp = sampleCubic(curve, 4);
    const crossings: V2[] = [];
    const res: Plan = { ok: true, length: samp.length, cost: 0, grant: 0, bridgeLen: 0, crossings };
    if (samp.length < 8) return { ...res, ok: false, reason: 'Too short' };
    {
      const pe = samp.pts[samp.pts.length - 1];
      for (const sn of [start, this.snap(pe.x, pe.z, 6)]) {
        if (sn.kind === 'seg' && this.segs.get(sn.id)?.over) return { ...res, ok: false, reason: 'That road is up on an overpass here. Join it at either end, where it meets the ground.' };
      }
    }
    let prevAng: number | null = null;
    let water = 0;
    for (let i = 0; i < samp.pts.length; i++) {
      const p = samp.pts[i];
      if (!this.terrain.inBounds(p.x, p.z, 6)) return { ...res, ok: false, reason: 'Outside the county line' };
      if (this.allowed && !this.allowed(p.x, p.z)) return { ...res, ok: false, reason: "You don't own this land yet. Buy it in 🏞️ Land." };
      if (this.terrain.h(p.x, p.z) < WATER + 0.4) water += i > 0 ? samp.cum[i] - samp.cum[i - 1] : 0;
      for (const b of this.blockers) {
        if (Math.hypot(p.x - b.x, p.z - b.z) < b.r + t.width / 2) return { ...res, ok: false, blocker: b.id, reason: this.blockerReason?.(b.id) ?? `Commune land: roads can't cross ${b.name}.` };
      }
      if (i > 0) {
        const d = sub(p, samp.pts[i - 1]);
        const ang = Math.atan2(d.z, d.x);
        if (prevAng !== null) {
          let da = Math.abs(ang - prevAng);
          if (da > Math.PI) da = Math.PI * 2 - da;
          if (da > 0.5) return { ...res, ok: false, reason: 'Curve too tight' };
        }
        prevAng = ang;
      }
    }
    // junction angle: a road meeting another almost parallel leaves a long
    // sliver of overlapping asphalt with crossed lane lines (the playtest's odd
    // intersections)
    {
      const pe = samp.pts[samp.pts.length - 1];
      const ends: [Snap, V2][] = [
        [start, norm(sub(samp.pts[Math.min(3, samp.pts.length - 1)], samp.pts[0]))],
        [this.snap(pe.x, pe.z, 6), norm(sub(samp.pts[Math.max(0, samp.pts.length - 4)], pe))],
      ];
      for (const [sn, d] of ends) {
        for (const a of this.armDirs(sn)) {
          const cos = d.x * a.x + d.z * a.z;
          if (cos > Math.cos(MIN_JUNCTION_ANGLE)) return { ...res, ok: false, reason: `Too sharp a junction (${Math.round((Math.acos(Math.min(1, cos)) * 180) / Math.PI)}°). Roads need to meet at ${Math.round((MIN_JUNCTION_ANGLE * 180) / Math.PI)}° or more: curve it in, or meet at a wider angle.` };
        }
      }
    }
    // overlap with existing roads running alongside (not just crossing)
    for (const seg of this.segsNear(Math.min(curve.p0.x, curve.p3.x) - 80, Math.min(curve.p0.z, curve.p3.z) - 80, Math.max(curve.p0.x, curve.p3.x) + 80, Math.max(curve.p0.z, curve.p3.z) + 80)) {
      const hw = (this.type(seg.type).width + t.width) / 2 - 1;
      let close = 0;
      for (let i = 2; i < samp.pts.length - 2; i++) {
        const c = closestOnSampled(samp.pts[i], seg.samp);
        if (c.d >= hw * 0.7) continue;
        // only count stretches that run alongside; a clean crossing is fine
        const a = sub(samp.pts[i + 1], samp.pts[i - 1]);
        const b = tangentAt(seg.samp, c.s);
        const al = Math.hypot(a.x, a.z) || 1, bl = Math.hypot(b.x, b.z) || 1;
        if (Math.abs((a.x * b.x + a.z * b.z) / (al * bl)) > 0.75) close++;
      }
      if (close > 4) return { ...res, ok: false, reason: 'Overlaps an existing road' };
      for (const x of this.crossingsWith(samp, seg)) crossings.push(x.p);
    }
    // grade between the two ends: the road can cut and fill between them, but
    // not climb a cliff (heights are what the junctions would actually get)
    {
      const ya = start.kind === 'node' ? this.nodes.get(start.id)!.y : this.nodeHeight(samp.pts[0].x, samp.pts[0].z);
      const pe = samp.pts[samp.pts.length - 1];
      const snapEnd = this.snap(pe.x, pe.z, 6);
      const yb = snapEnd.kind === 'node' ? this.nodes.get(snapEnd.id)!.y : this.nodeHeight(pe.x, pe.z);
      res.grade = Math.abs(yb - ya) / Math.max(1, samp.length);
      if (Math.abs(yb - ya) > 0.15 * samp.length + 2) return { ...res, ok: false, reason: `Too steep (${Math.round((Math.abs(yb - ya) / samp.length) * 100)}% grade; roads climb at most 15%). Go around the red shading, or zig-zag up.` };
    }
    // buildings in the way: homes and shops make way; services and landmarks don't
    if (this.buildingsUnder && !opts.over) {
      const u = this.buildingsUnder(samp.pts, t.width / 2);
      if (u.reason) return { ...res, ok: false, reason: u.reason };
      res.demolish = u.demolish;
      res.demolishIds = u.ids;
    }
    res.bridgeLen = water;
    // an overpass is mostly bridge and embankment
    const deck = opts.over ? Math.max(0, samp.length - 2 * Math.min(samp.length * 0.42, 85)) + Math.min(samp.length * 0.42, 85) : 0;
    res.cost = Math.round(samp.length * t.costPerM + (water + deck) * t.costPerM * 2.5);
    res.grant = Math.round(res.cost * t.fedGrant);
    if (res.cost - res.grant > money) return { ...res, ok: false, reason: `Needs $${Math.round(res.cost - res.grant).toLocaleString()}; you can spend $${Math.max(0, Math.round(money)).toLocaleString()} (cash + credit). Try a shorter road or a loan.` };
    return res;
  }

  private crossingsWith(samp: Sampled, seg: RSeg): { p: V2; tNew: number }[] {
    const out: { p: V2; tNew: number }[] = [];
    const a = samp.pts, b = seg.samp.pts;
    for (let i = 0; i < a.length - 1; i++) {
      for (let j = 0; j < b.length - 1; j++) {
        const r = segIntersect(a[i], a[i + 1], b[j], b[j + 1]);
        if (r) {
          const tNew = lerp(samp.ts[i], samp.ts[i + 1], r.u);
          out.push({ p: { x: a[i].x + (a[i + 1].x - a[i].x) * r.u, z: a[i].z + (a[i + 1].z - a[i].z) * r.u }, tNew });
        }
      }
    }
    return out;
  }

  // ------------------------------------------------------------------ building
  /** Ground height for a new junction: averaged over the junction's footprint
   *  so a node on a crest or in a gully doesn't pin the road to a spike. */
  nodeHeight(x: number, z: number): number {
    const g = this.terrain.h(x, z);
    if (g < WATER + 0.6) return BRIDGE_DECK;
    let s = g * 2, c = 2;
    for (let k = 0; k < 8; k++) {
      const a = (k / 8) * Math.PI * 2;
      for (const r of [8, 18]) {
        const h = this.terrain.h(x + Math.cos(a) * r, z + Math.sin(a) * r);
        if (h < WATER + 0.6) continue;
        s += h;
        c++;
      }
    }
    return s / c;
  }

  private addNode(x: number, z: number): RNode {
    const n: RNode = { id: this.nextNode++, x, z, y: this.nodeHeight(x, z), segs: [] };
    this.nodes.set(n.id, n);
    return n;
  }

  private resolve(s: Snap): RNode {
    if (s.kind === 'node') return this.nodes.get(s.id)!;
    if (s.kind === 'seg') {
      const seg = this.segs.get(s.id);
      if (seg) return this.splitSeg(seg, s.t);
      return this.addNode(s.x, s.z);
    }
    // a free point may still land right on a node/segment created mid-build
    const again = this.snap(s.x, s.z, 4);
    if (again.kind !== 'free') return this.resolve(again);
    return this.addNode(s.x, s.z);
  }

  /**
   * Several build() calls that are one action (a street grid): onBuilt is said once, at the end, with every piece they
   * made that still stands (a later street splitting an earlier one is followed to the two new pieces).
   */
  together<T>(fn: () => T): T {
    if (this.held) return fn();
    this.held = [];
    try {
      return fn();
    } finally {
      const ids = this.held.filter((id) => this.segs.has(id));
      this.held = null;
      if (ids.length) this.onBuilt?.(ids);
    }
  }

  /** Build a road. Returns the created segments (possibly several). */
  build(start: Snap, end: Snap, curve: Cubic, typeId: RoadTypeId, streetName?: string, opts: { over?: number } = {}): RSeg[] {
    const street = this.nextStreet++;
    const samp = sampleCubic(curve, 4);
    const name = streetName ?? roadName(typeId, this.terrain, samp.pts[Math.floor(samp.pts.length / 2)], this.map);
    // gather crossing points with existing roads (an overpass crosses over
    // everything, and everything passes under an overpass)
    const cross: { p: V2; tNew: number }[] = [];
    if (!opts.over) {
      for (const seg of this.segsNear(Math.min(curve.p0.x, curve.p3.x, curve.p1.x, curve.p2.x) - 20, Math.min(curve.p0.z, curve.p3.z, curve.p1.z, curve.p2.z) - 20, Math.max(curve.p0.x, curve.p3.x, curve.p1.x, curve.p2.x) + 20, Math.max(curve.p0.z, curve.p3.z, curve.p1.z, curve.p2.z) + 20)) {
        if (seg.over) continue;
        cross.push(...this.crossingsWith(samp, seg));
      }
    }
    // a dead end the new road runs over or touches joins it (a T junction):
    // otherwise its capped stub sat on top of the new road, unconnected (the
    // playtest's odd junction at the old county road's end)
    const hwNew = this.type(typeId).width / 2;
    for (const n of opts.over ? [] : this.nodes.values()) {
      if (n.segs.length !== 1) continue;
      const c = closestOnSampled({ x: n.x, z: n.z }, samp);
      if (c.d > hwNew + 2 || c.s < 10 || c.s > samp.length - 10) continue;
      cross.push({ p: { x: n.x, z: n.z }, tNew: tAt(samp, c.s) });
    }
    const startNode = this.resolve(start);
    const endNode = this.resolve(end);
    // stops along the new road: [param t, node]
    const stops: { t: number; node: RNode }[] = [{ t: 0, node: startNode }];
    cross.sort((a, b) => a.tNew - b.tNew);
    for (const c of cross) {
      const pt = bezPoint(curve, c.tNew);
      if (dist(pt, startNode) < 10 || dist(pt, endNode) < 10) continue;
      if (stops.length && dist(pt, stops[stops.length - 1].node) < 8) continue;
      const sn = this.snap(pt.x, pt.z, 8);
      if (sn.kind === 'free') continue;
      const node = this.resolve(sn);
      stops.push({ t: c.tNew, node });
    }
    stops.push({ t: 1, node: endNode });

    // split the new curve at the stops and add long-piece intermediate nodes
    const created: RSeg[] = [];
    let rest: Cubic = curve;
    let restT0 = 0;
    for (let k = 1; k < stops.length; k++) {
      const a = stops[k - 1], b = stops[k];
      if (a.node === b.node) continue;
      let piece: Cubic;
      if (k === stops.length - 1) piece = rest;
      else {
        const local = (b.t - restT0) / (1 - restT0);
        const [p1, p2] = splitCubic(rest, clamp(local, 0.001, 0.999));
        piece = p1;
        rest = p2;
        restT0 = b.t;
      }
      piece = { ...piece, p0: { x: a.node.x, z: a.node.z }, p3: { x: b.node.x, z: b.node.z } };
      // chop long pieces
      const len = sampleCubic(piece, 8).length;
      // an overpass stays one piece: a node mid-span would sit on the ground
      const parts = opts.over ? 1 : Math.max(1, Math.ceil(len / MAX_PIECE));
      let from = a.node;
      let cur = piece;
      for (let q = 0; q < parts; q++) {
        let sub_: Cubic;
        let to: RNode;
        if (q === parts - 1) { sub_ = cur; to = b.node; }
        else {
          const [x1, x2] = splitCubic(cur, 1 / (parts - q));
          sub_ = x1;
          cur = x2;
          to = this.addNode(x1.p3.x, x1.p3.z);
        }
        const s = this.addSeg(from, to, { ...sub_, p0: { x: from.x, z: from.z }, p3: { x: to.x, z: to.z } }, typeId, name, street, opts.over);
        if (s) created.push(s);
        from = to;
      }
    }
    for (const s of created) this.finalizeSeg(s);
    const touched = new Set<number>();
    for (const s of created) { touched.add(s.a); touched.add(s.b); }
    for (const id of touched) this.updateTrims(id);
    this.events.emit('changed', undefined);
    if (created.length) {
      if (this.held) for (const s of created) this.held.push(s.id);
      else if (this.onBuilt) this.onBuilt(created.map((s) => s.id));
    }
    return created;
  }

  map: { id: string } = { id: 'appalachia' };

  // ------------------------------------------------------------------ save / load
  serialize() {
    return {
      // (every number whole: a curve rounded to the centimetre comes back a slightly different length, and every car on it is elsewhere)
      nodes: [...this.nodes.values()].map((n): [number, number, number, number] => [n.id, n.x, n.z, n.y]),
      segs: [...this.segs.values()].map((s): SegRow => [s.id, s.a, s.b, s.type, [s.curve.p0, s.curve.p1, s.curve.p2, s.curve.p3].map((p) => [p.x, p.z] as [number, number]), s.name, s.street, s.builtDay, s.over ?? 0, f32(s.hs), f32(s.ground), s.vc, s.blocked, s.load[0], s.load[1]]),
      next: [this.nextNode, this.nextSeg, this.nextStreet] as [number, number, number],
    };
  }

  restore(data: ReturnType<RoadNetwork['serialize']>) {
    for (const [id, x, z, y] of data.nodes) this.nodes.set(id, { id, x, z, y, segs: [] });
    const made: RSeg[] = [];
    for (const [id, a, b, type, pts, name, street, built, over, hs, ground, vc, blocked, load0, load1] of data.segs) {
      const A = this.nodes.get(a), B = this.nodes.get(b);
      if (!A || !B) continue;
      this.nextSeg = id;
      const curve = { p0: { x: pts[0][0], z: pts[0][1] }, p1: { x: pts[1][0], z: pts[1][1] }, p2: { x: pts[2][0], z: pts[2][1] }, p3: { x: pts[3][0], z: pts[3][1] } };
      const s = this.addSeg(A, B, curve, type, name, street, over || undefined);
      if (!s) continue;
      s.builtDay = built;
      // the profile it was built with (the ground has changed since: worked out again today it would come out different)
      if (hs && ground) { const H = unf32(hs), G = unf32(ground); if (H.length === s.hs.length && G.length === s.ground.length) { s.hs = H; s.ground = G; } }
      if (vc !== undefined) s.vc = vc;
      if (blocked !== undefined) s.blocked = blocked;
      if (load0 !== undefined && load1 !== undefined) s.load = [load0, load1];   // (cars on it at the last step: the next step's routing reads it before it is counted again)
      made.push(s);
    }
    [this.nextNode, this.nextSeg, this.nextStreet] = data.next;
    for (const s of made) this.finalizeSeg(s, true);
    for (const id of this.nodes.keys()) this.updateTrims(id);
    this.events.emit('changed', undefined);
  }

  private addSeg(a: RNode, b: RNode, curve: Cubic, type: RoadTypeId, name: string, street: number, over?: number): RSeg | null {
    if (a.id === b.id) return null;
    // avoid duplicate segment between same nodes
    for (const sid of a.segs) {
      const s = this.segs.get(sid)!;
      if ((s.a === a.id && s.b === b.id) || (s.a === b.id && s.b === a.id)) return null;
    }
    const samp = sampleCubic(curve, 2);
    const seg: RSeg = {
      id: this.nextSeg++, a: a.id, b: b.id, type, curve, samp, hs: [], ground: [], length: samp.length, name, street,
      trimA: 0, trimB: 0, minX: 0, minZ: 0, maxX: 0, maxZ: 0, builtDay: this.day, load: [0, 0], vc: 0, blocked: 0,
    };
    if (over) seg.over = over;
    this.computeBounds(seg);
    this.computeProfile(seg);
    this.segs.set(seg.id, seg);
    this.hash.insert(seg.id, seg.minX, seg.minZ, seg.maxX, seg.maxZ);
    a.segs.push(seg.id);
    b.segs.push(seg.id);
    return seg;
  }

  private computeBounds(seg: RSeg) {
    const hw = this.type(seg.type).width / 2 + 4;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of seg.samp.pts) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    seg.minX = minX - hw; seg.minZ = minZ - hw; seg.maxX = maxX + hw; seg.maxZ = maxZ + hw;
  }

  /** Vertical profile: follow smoothed terrain, bridge over water, cap grade. */
  private computeProfile(seg: RSeg) {
    const pts = seg.samp.pts;
    const n = pts.length;
    const A = this.nodes.get(seg.a)!, B = this.nodes.get(seg.b)!;
    const ground = pts.map((p) => this.terrain.h(p.x, p.z));
    let y = ground.map((g) => (g < WATER + 0.6 ? BRIDGE_DECK : g));
    for (let pass = 0; pass < 4; pass++) {
      const next = y.slice();
      for (let i = 1; i < n - 1; i++) {
        let s = 0, c = 0;
        for (let k = -4; k <= 4; k++) { const j = clamp(i + k, 0, n - 1); s += y[j]; c++; }
        next[i] = s / c;
      }
      y = next;
    }
    const L = seg.samp.length;
    for (let i = 0; i < n; i++) {
      const d = seg.samp.cum[i];
      const wa = 1 - smoothstep(0, Math.min(24, L / 2), d);
      const wb = 1 - smoothstep(0, Math.min(24, L / 2), L - d);
      y[i] = lerp(lerp(y[i], A.y, wa), B.y, wb * (1 - wa));
      if (ground[i] < WATER + 0.6) y[i] = Math.max(y[i], WATER + 3.2);
      // overpass: climb to the clearance within the ramps at each end
      if (seg.over) {
        const R = Math.min(L * 0.42, 85);
        const k = smoothstep(0, R, d) * smoothstep(0, R, L - d);
        y[i] = Math.max(y[i], Math.max(ground[i], WATER + 0.6) + seg.over * k);
      }
    }
    // grade clamp with both ends pinned: alternate forward/backward passes until
    // consistent (a single pair of passes can leave a cliff next to an endpoint)
    const g = Math.max(0.11, (Math.abs(B.y - A.y) / Math.max(1, L)) * 1.05);
    for (let it = 0; it < 6; it++) {
      y[0] = A.y;
      y[n - 1] = B.y;
      let moved = 0;
      for (let i = 1; i < n - 1; i++) {
        const ds = seg.samp.cum[i] - seg.samp.cum[i - 1];
        const v = clamp(y[i], y[i - 1] - g * ds, y[i - 1] + g * ds);
        moved += Math.abs(v - y[i]);
        y[i] = v;
      }
      for (let i = n - 2; i >= 1; i--) {
        const ds = seg.samp.cum[i + 1] - seg.samp.cum[i];
        const v = clamp(y[i], y[i + 1] - g * ds, y[i + 1] + g * ds);
        moved += Math.abs(v - y[i]);
        y[i] = v;
      }
      if (moved < 0.01) break;
    }
    y[0] = A.y;
    y[n - 1] = B.y;
    // (single precision, as the terrain is: a save holds them as they are, in half the room)
    seg.hs = y.map(Math.fround);
    seg.ground = ground.map(Math.fround);
  }

  /** `restoring`: a save coming back, where the trees it clears were cleared long ago (nothing is said) */
  private finalizeSeg(seg: RSeg, restoring = false) {
    const t = this.type(seg.type);
    // an overpass keeps its air: only a short fill at its ends
    this.terrain.gradeRoad(seg.samp.pts, seg.hs, t.width / 2, seg.over ? 4.5 : 14);
    // clear far enough that crowns (about 4 m across) don't hang over the pavement
    const hw = t.width / 2 + 4;
    const pts = seg.samp.pts;
    const felled = this.trees.cut(seg.minX, seg.minZ, seg.maxX, seg.maxZ, (x, z) => {
      for (let i = 0; i < pts.length - 1; i += 1) {
        const a = pts[i], b = pts[i + 1];
        const abx = b.x - a.x, abz = b.z - a.z;
        const l2 = abx * abx + abz * abz || 1;
        const tt = clamp(((x - a.x) * abx + (z - a.z) * abz) / l2, 0, 1);
        if (Math.hypot(a.x + abx * tt - x, a.z + abz * tt - z) < hw) return true;
      }
      return false;
    });
    if (felled && !restoring) this.treesCut(seg, felled);
    this.events.emit('segAdded', seg);
  }

  private treesCut(seg: RSeg, count: number) {
    this.onTreesCut?.((seg.minX + seg.maxX) / 2, (seg.minZ + seg.maxZ) / 2, Math.hypot(seg.maxX - seg.minX, seg.maxZ - seg.minZ) / 2, count);
  }

  /** Id of the segment being split right now (its removal is a split, not a demolition). */
  splitting = -1;

  /** Split a segment at curve param t; returns the new middle node. */
  splitSeg(seg: RSeg, t: number): RNode {
    const pt = bezPoint(seg.curve, t);
    const A = this.nodes.get(seg.a)!, B = this.nodes.get(seg.b)!;
    if (dist(pt, A) < 6) return A;
    if (dist(pt, B) < 6) return B;
    const [c1, c2] = splitCubic(seg.curve, t);
    // height at split = road surface height there
    const idx = Math.round(t * (seg.hs.length - 1));
    const node: RNode = { id: this.nextNode++, x: pt.x, z: pt.z, y: seg.hs[clamp(idx, 0, seg.hs.length - 1)], segs: [] };
    this.nodes.set(node.id, node);
    this.splitting = seg.id;
    this.detachSeg(seg);
    this.splitting = -1;
    const s1 = this.addSeg(A, node, { ...c1, p3: { x: node.x, z: node.z } }, seg.type, seg.name, seg.street)!;
    const s2 = this.addSeg(node, B, { ...c2, p0: { x: node.x, z: node.z } }, seg.type, seg.name, seg.street)!;
    s1.builtDay = s2.builtDay = seg.builtDay;
    // a piece built earlier in the same together() action: it is the two halves now
    if (this.held) { const i = this.held.indexOf(seg.id); if (i >= 0) this.held.splice(i, 1, s1.id, s2.id); }
    this.events.emit('segAdded', s1);
    this.events.emit('segAdded', s2);
    this.events.emit('segSplit', { old: seg.id, into: [s1, s2] });
    this.updateTrims(A.id);
    this.updateTrims(B.id);
    this.updateTrims(node.id);
    return node;
  }

  private detachSeg(seg: RSeg) {
    this.segs.delete(seg.id);
    this.hash.remove(seg.id, seg.minX, seg.minZ, seg.maxX, seg.maxZ);
    for (const nid of [seg.a, seg.b]) {
      const n = this.nodes.get(nid);
      if (n) n.segs = n.segs.filter((s) => s !== seg.id);
    }
    this.events.emit('segRemoved', seg);
  }

  removeSeg(id: number) {
    const seg = this.segs.get(id);
    if (!seg) return;
    this.detachSeg(seg);
    this.terrain.forgetRoad(seg.samp.pts, this.type(seg.type).width / 2);
    for (const nid of [seg.a, seg.b]) {
      const n = this.nodes.get(nid);
      if (!n) continue;
      if (n.segs.length === 0) {
        this.nodes.delete(nid);
        this.events.emit('nodeChanged', n);
      } else this.updateTrims(nid);
    }
    this.events.emit('changed', undefined);
  }

  /** Turn a one-way around: its lanes run b -> a from now on. */
  flip(id: number): RSeg | null {
    const seg = this.segs.get(id);
    if (!seg || !this.type(seg.type).oneWay) return null;
    [seg.a, seg.b] = [seg.b, seg.a];
    const c = seg.curve;
    seg.curve = { p0: c.p3, p1: c.p2, p2: c.p1, p3: c.p0 };
    seg.samp = sampleCubic(seg.curve, 2);
    seg.length = seg.samp.length;
    [seg.trimA, seg.trimB] = [seg.trimB, seg.trimA];
    seg.load = [seg.load[1], seg.load[0]];
    this.computeProfile(seg);
    this.updateTrims(seg.a);
    this.updateTrims(seg.b);
    this.finalizeSegChanged(seg);
    this.events.emit('changed', undefined);
    return seg;
  }

  /** ONE MORE LANE: bump a segment to the next road type. */
  upgrade(id: number, to?: RoadTypeId): RSeg | null {
    const seg = this.segs.get(id);
    if (!seg) return null;
    const was = this.type(seg.type);
    const next = to ?? was.next;
    if (!next) return null;
    this.hash.remove(seg.id, seg.minX, seg.minZ, seg.maxX, seg.maxZ);
    seg.type = next;
    seg.builtDay = this.day;
    this.computeBounds(seg);
    this.hash.insert(seg.id, seg.minX, seg.minZ, seg.maxX, seg.maxZ);
    this.finalizeSegChanged(seg);
    this.updateTrims(seg.a);
    this.updateTrims(seg.b);
    this.events.emit('changed', undefined);
    // a step up the One More Lane chain is a lane added; an undo stepping back down is not
    if (next === was.next) { const t = this.type(next); this.onLaneAdded?.(seg, t.lanesPerDir * (t.oneWay ? 1 : 2)); }
    return seg;
  }

  private finalizeSegChanged(seg: RSeg) {
    const t = this.type(seg.type);
    this.terrain.gradeRoad(seg.samp.pts, seg.hs, t.width / 2, seg.over ? 4.5 : 14);
    // clear far enough that crowns (about 4 m across) don't hang over the pavement
    const hw = t.width / 2 + 4;
    const pts = seg.samp.pts;
    const felled = this.trees.cut(seg.minX, seg.minZ, seg.maxX, seg.maxZ, (x, z) => closestOnSampled({ x, z }, seg.samp).d < hw);
    if (felled) this.treesCut(seg, felled);
    void pts;
    this.events.emit('segChanged', seg);
  }

  /** Intersection trims: pull segment ends back so junction polygons fit. */
  updateTrims(nodeId: number) {
    const n = this.nodes.get(nodeId);
    if (!n) return;
    const ends = n.segs.map((sid) => {
      const s = this.segs.get(sid)!;
      const atA = s.a === n.id;
      const pts = s.samp.pts;
      const dir = atA ? norm(sub(pts[Math.min(2, pts.length - 1)], pts[0])) : norm(sub(pts[Math.max(0, pts.length - 3)], pts[pts.length - 1]));
      return { s, atA, dir, hw: this.type(s.type).width / 2 };
    });
    const smooth = ends.length === 2 && ends[0].s.type === ends[1].s.type && ends[0].dir.x * ends[1].dir.x + ends[0].dir.z * ends[1].dir.z < -0.94;
    for (const e of ends) {
      let trim = 0;
      if (ends.length >= 3 || (ends.length === 2 && !smooth)) {
        for (const o of ends) {
          if (o === e) continue;
          const sin = Math.abs(e.dir.x * o.dir.z - e.dir.z * o.dir.x);
          const cos = e.dir.x * o.dir.x + e.dir.z * o.dir.z;
          if (cos < -0.9) continue; // straight across
          trim = Math.max(trim, o.hw / Math.max(0.35, sin) + 1.5);
        }
        trim = Math.min(trim, e.s.length * 0.45);
      }
      const old = e.atA ? e.s.trimA : e.s.trimB;
      if (Math.abs(old - trim) > 0.01) {
        if (e.atA) e.s.trimA = trim;
        else e.s.trimB = trim;
        // a new street joining here reshapes the junction, it doesn't change
        // the road: cars keep their routes (see segChanged for real changes)
        this.events.emit('segTrimmed', e.s);
      }
    }
    this.events.emit('nodeChanged', n);
  }

  /** Other end of a segment. */
  other(seg: RSeg, nodeId: number) {
    return seg.a === nodeId ? seg.b : seg.a;
  }

  totalLength(): number {
    let L = 0;
    for (const s of this.segs.values()) L += s.length;
    return L;
  }

  /** Weekly upkeep. Age makes it worse: the Growth Ponzi's bill coming due. */
  /**
   * The town's weekly road bill, `ahead` days from now (roads cost more as
   * they age: a third for the first year, full price by year four, up to
   * 2.5x after that). The Old County Road is the state's: the town pays only
   * for widening it.
   */
  upkeep(ahead = 0): number {
    let c = 0;
    for (const s of this.segs.values()) {
      const ageYears = (this.day + ahead - s.builtDay) / 365;
      const ageMul = ageYears < 1 ? 0.35 : ageYears < 4 ? 0.35 + (ageYears - 1) * 0.22 : 1 + Math.min(1.5, (ageYears - 4) * 0.12);
      const perM = this.type(s.type).upkeepPerM - (isCountyRoad(s) ? ROAD_TYPES.stroad4.upkeepPerM : 0);
      if (perM > 0) c += s.length * perM * ageMul;
    }
    return c;
  }
}

/** The county road the map starts with: the state maintains it. */
export const COUNTY_ROAD = 'Old County Road';
export function isCountyRoad(s: RSeg): boolean {
  return s.name === COUNTY_ROAD;
}

export function straightTo(a: V2, b: V2): Cubic {
  return lineCubic(a, b);
}
