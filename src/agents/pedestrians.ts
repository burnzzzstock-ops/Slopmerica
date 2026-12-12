// Pedestrians near the camera: sidewalk walkers, smokers and drinkers loitering
// outside businesses, commune drum circles, and protesters blocking roads.
import * as THREE from 'three';
import type { PersonAction } from '../contracts';
import { clamp, closestOnSampled, closestOnSeg, lerp, locate, norm, sub, type V2 } from '../core/math';
import { fx, Rng } from '../core/rng';
import { TOP_SPEED } from '../core/time';
import { decode, encode, type Json, type Refs } from '../core/snapshot';
import type { RoadNetwork, RSeg } from '../roads/network';
import { armCrossing, bendShape, bendTrim, sidewalkEnds, type RoadBend } from '../roads/roadJunction';
import { carriageHalf, ROAD_TYPES } from '../roads/roadTypes';
import { CURB_REVEAL, WALK_TOP } from '../roads/roadSection'; // (display height only: the raised sidewalk)
import { isZoned, type Bld, type Buildings } from '../sim/buildings';
import { TUNING } from '../sim/tuning';
import type { Terrain } from '../world/terrain';
import { ARCHETYPES, PeopleRenderer } from './people';
import type { Communes } from './communes';

/** a person about to be added: add() gives them their number and their place in the draw pool */
type NewPed = Omit<Ped, 'h' | 'id' | 'look'>;

/** The people system's fields that are not state: what it is wired to and what it draws with. */
const PEOPLE_NOT_SAVED = new Set(['renderer', 'net', 'b', 'terrain', 'communes', 'rng', 'rnd', 'max', 'hip', 'merch', 'norm', 'group', 'kerbCache']);

export interface Ped {
  /** this person's number: unique for the session, never reused (follow-cam targets name people by it) */
  id: number;
  /** drawn pose now and a step ago (x, y, z, heading, stride phase) and the action shown: draw() puts them between the two */
  pose?: Float64Array;
  pose0?: Float64Array;
  act?: PersonAction;
  /** where they were last drawn: x, y, z, heading (what a camera following them reads) */
  shown?: Float64Array;
  /** their place in the people renderer, or -1: simulated, not drawn (out of the camera's range, or the preset's pool is full) */
  h: number;
  /** what they look like: a number the renderer turns into clothes and build (rolled once, so they look the same whenever they are drawn) */
  look: number;
  arch: number;
  kind: 'walk' | 'loiter' | 'commune' | 'protest' | 'wait';
  action: PersonAction;
  seg: number;
  dir: 1 | -1;
  s: number;
  side: 1 | -1;
  speed: number;
  life: number;
  x: number;
  y: number;
  z: number;
  yaw: number;
  phase: number;
  communeId?: number;
  transitStopId?: number;
  targetS?: number;
  label: string;
  /** walking between a door/spot and the ped's place (nobody pops in or out) */
  go?: { fx: number; fz: number; tx: number; tz: number; fy?: number; ty?: number; t: number; T: number; remove: boolean };
  /** where to walk back to when done (door, camp, curb); walkers find a door */
  home?: V2;
  leaving?: boolean;
  gone?: boolean;
  retries?: number;
  /** the building this person came out of (each lets only a few of its occupants out at once) */
  fromBld?: number;
  /** drawn heading, eased round corners */
  ryaw?: number;
  /** extra step to the walker's right (m): walking side by side, keeping right */
  lat?: number;
  /** which way to face once they've walked to their spot */
  face?: number;
  /** crossing a junction arm on foot (cars on those arms stop for them) */
  crossing?: { node: number; segs: number[] };
  /** at the kerb they step off to cross a junction arm, waiting for the walk phase or a gap (`secs`: the crossing's walk) */
  kerb?: { node: number; segs: number[]; secs: number };
  /** seconds spent waiting at the kerb for traffic before crossing */
  kerbWait?: number;
  /** the rest of a walk over a junction: to the crosswalk, over it (`cross`), and on to the next sidewalk */
  legs?: { x: number; z: number; y?: number; cross?: { node: number; segs: number[] } }[];
}

/** at a junction with no lights, a walker gives up waiting for a gap after this long and steps out anyway (cars stop for them) */
const KERB_PATIENCE = 20;
/** people reaching the kerb this soon after others stepped out cross with them */
const CROSS_JOIN = 3;
/** after a crossing clears, the cars waiting for it get this long before the next person steps out */
const CROSS_TURN = 4;

/** Leg cycles per metre: a stride (two steps) is about 1.4 m walking, 2.2 m running. */
const STRIDE = { walk: 1.42, run: 2.2 };

const angEase = (a: number, b: number, t: number) => {
  let d = b - a;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return a + d * t;
};

const hippies = () => ARCHETYPES.map((a, i) => (a.hippie ? i : -1)).filter((i) => i >= 0);
const normies = () => ARCHETYPES.map((a, i) => (!a.hippie ? i : -1)).filter((i) => i >= 0);
const merchHeads = () => ARCHETYPES.map((a, i) => (a.merch ? i : -1)).filter((i) => i >= 0);

/** Which side of a road a point is on, relative to the road's own direction (the sidewalk `side`). */
function sideOf(seg: RSeg, x: number, z: number): 1 | -1 {
  const c = closestOnSampled({ x, z }, seg.samp);
  const { i } = locate(seg.samp, clamp(c.s, 0, seg.length));
  const t = norm(sub(seg.samp.pts[i + 1], seg.samp.pts[i]));
  return (x - c.pt.x) * -t.z + (z - c.pt.z) * t.x >= 0 ? 1 : -1;
}

/** Follow the same transverse sections as the concrete, including the walker's usual keeping-right offset. */
function bendWalk(bend: RoadBend, incoming: RSeg, hand: number, lat = 0) {
  const forward = incoming === bend.legs[0], travel = forward ? 1 : -1;
  const ordered = forward ? bend.rows : bend.rows.slice().reverse();
  return ordered.map(row => {
    const keep = Math.min(.45, (row.outer - row.curb) * .22) + lat;
    const off = travel * (hand * (row.outer + row.curb) / 2 + keep);
    return { x: row.p.x + row.normal.x * off, z: row.p.z + row.normal.z * off, y: row.y + CURB_REVEAL + .02 };
  });
}

/** Distance from point to segment a-b. */
function ptSeg(px: number, pz: number, ax: number, az: number, bx: number, bz: number): number {
  const dx = bx - ax, dz = bz - az, L = dx * dx + dz * dz;
  const t = L > 1e-9 ? clamp(((px - ax) * dx + (pz - az) * dz) / L, 0, 1) : 0;
  return Math.hypot(px - (ax + dx * t), pz - (az + dz * t));
}
/** Closest distance between segments p1-p2 and p3-p4 (0 when they cross). */
function segDist(x1: number, z1: number, x2: number, z2: number, x3: number, z3: number, x4: number, z4: number): number {
  if (segmentsCross(x1, z1, x2, z2, x3, z3, x4, z4)) return 0;
  return Math.min(ptSeg(x1, z1, x3, z3, x4, z4), ptSeg(x2, z2, x3, z3, x4, z4), ptSeg(x3, z3, x1, z1, x2, z2), ptSeg(x4, z4, x1, z1, x2, z2));
}

/** Do segments p1-p2 and p3-p4 cross (strictly)? */
function segmentsCross(x1: number, z1: number, x2: number, z2: number, x3: number, z3: number, x4: number, z4: number): boolean {
  const d = (x2 - x1) * (z4 - z3) - (z2 - z1) * (x4 - x3);
  if (Math.abs(d) < 1e-9) return false;
  const u = ((x3 - x1) * (z4 - z3) - (z3 - z1) * (x4 - x3)) / d;
  const v = ((x3 - x1) * (z2 - z1) - (z3 - z1) * (x2 - x1)) / d;
  return u > 0 && u < 1 && v > 0 && v < 1;
}

/** seconds between people leaving the same building (plus 0-4 s by building) */
const DOOR_GAP = 6;

export class Pedestrians {
  peds: Ped[] = [];
  readonly renderer: PeopleRenderer;
  private hip: number[];
  private norm: number[];
  private merch: number[];
  private spawnT = 0;
  // codex:transit begin - visible riders waiting at registered curb stops
  transitStops?: () => { id: number; seg: number; s: number; side: 1 | -1; label: string; riders: number }[];
  // codex:transit end
  outdoorMul = 1;
  // codex:policies begin -- separate from the weather multiplier reset by Game.frame
  policyOutdoorMul = 1;
  policySmokingAllowedAt?: (x: number, z: number) => boolean;
  // codex:policies end
  /** scales the crowd with the city: nobody walks in a town of 50 */
  population = 0;
  /**
   * game wiring: may someone start over these junction arms now, taking `secs`
   * to cross? (a walk phase at lights; no car close; `impatient`: they've waited
   * long enough at a junction without lights to step out anyway)
   */
  canCross?: (node: number, segs: number[], secs: number, impatient: boolean) => boolean;
  /** people on each crosswalk right now, by `node:seg`: where they are and which way they're walking */
  private onCrosswalk = new Map<string, { x: number; z: number; dx: number; dz: number }[]>();
  /** when each crosswalk's current crossing started, and when the last one cleared (walking clock) */
  private cwSince = new Map<string, number>();
  private cwClear = new Map<string, number>();
  /** walking time (seconds at the pace people walk, which follows the game speed up to 3x) */
  private walkClock = 0;
  /** Is someone walking over this arm of this junction? */
  crosswalkBusy(node: number, seg: number): boolean {
    return (this.onCrosswalk.get(`${node}:${seg}`)?.length ?? 0) > 0;
  }
  /** The people on this arm's crosswalk (cars wait while one is on or heading into their lanes). */
  crosswalkWalkers(node: number, seg: number) {
    return this.onCrosswalk.get(`${node}:${seg}`);
  }
  /** where each road's sidewalks end, by `seg:side` (with the junction layout it was worked out for) */
  private kerbCache = new Map<string, [number, number]>();
  /** Where a road's sidewalk on this side ends at each end (roadJunction.ts sidewalkEnds), cached until the junctions change. */
  private kerbs(seg: RSeg, side: 1 | -1): [number, number] {
    const key = `${seg.id}:${side}`, hit = this.kerbCache.get(key);
    if (hit) return hit;
    const ab = sidewalkEnds(this.net, seg, side);
    this.kerbCache.set(key, ab);
    return ab;
  }

  /** People cross together, and between groups the waiting cars get a turn. */
  private crossingTurn(nodeId: number, arms: number[]): boolean {
    for (const sid of arms) {
      const k = `${nodeId}:${sid}`, since = this.cwSince.get(k);
      if (since !== undefined ? this.walkClock - since > CROSS_JOIN : this.walkClock - (this.cwClear.get(k) ?? -1e9) < CROSS_TURN) return false;
    }
    return true;
  }

  /**
   * The junction arms a walk from (fx, fz) to (tx, tz) past this node crosses:
   * the ones whose centreline, from the node out past the box, the walk cuts.
   */
  private armsCrossed(nodeId: number, fx: number, fz: number, tx: number, tz: number): number[] {
    const node = this.net.nodes.get(nodeId);
    if (!node) return [];
    const out: number[] = [];
    for (const id of node.segs) {
      const sg = this.net.segs.get(id);
      if (!sg || ROAD_TYPES[sg.type].width < 4) continue;
      const atA = sg.a === nodeId, P = sg.samp.pts;
      const q = atA ? P[Math.min(P.length - 1, 3)] : P[Math.max(0, P.length - 4)];
      const dx = q.x - node.x, dz = q.z - node.z, dl = Math.hypot(dx, dz) || 1;
      const reach = Math.min(sg.length * 0.5, (atA ? sg.trimA : sg.trimB) + 4);
      const ex = node.x + (dx / dl) * reach, ez = node.z + (dz / dl) * reach;
      // over the roadway: the walk cuts the arm's centreline, or passes within its
      // carriageway of it (a crossing that starts or ends on the road's own kerb)
      if (segmentsCross(fx, fz, tx, tz, node.x, node.z, ex, ez) || segDist(fx, fz, tx, tz, node.x, node.z, ex, ez) < carriageHalf(ROAD_TYPES[sg.type]) - 0.3) out.push(id);
    }
    return out;
  }

  constructor(scene: THREE.Scene, private net: RoadNetwork, private b: Buildings, private terrain: Terrain, private communes: Communes, private max: number) {
    net.events.on('changed', () => this.kerbCache.clear());
    this.renderer = new PeopleRenderer(scene, max);
    this.hip = hippies();
    this.norm = normies();
    this.merch = merchHeads();
    if (!this.hip.length) this.hip = [0];
    if (!this.norm.length) this.norm = [0];
  }

  private archFor(kind: Ped['kind'], brand?: string) {
    if (kind === 'commune' || (kind === 'protest' && this.rnd() < 0.8)) return this.hip[Math.floor(this.rnd() * this.hip.length)];
    if (brand === 'slop' && this.merch.length && this.rnd() < 0.7) return this.merch[Math.floor(this.rnd() * this.merch.length)];
    return this.norm[Math.floor(this.rnd() * this.norm.length)];
  }

  private nextId = 1;
  private add(p: NewPed) {
    // Whether they exist does not wait on the renderer having room for them: draw() gives the ones near the camera a place.
    // (It used to: a preset with a smaller pool had fewer people at the kerb, so its cars waited at fewer crossings.)
    this.peds.push({ ...p, h: -1, look: Math.floor(this.rnd() * 1e6), id: this.nextId++ });
  }

  /** seconds of pedestrian time (for per-building departure spacing) */
  private clock = 0;
  /** when each building last let someone out */
  private lastOut = new Map<number, number>();

  /** People on their own, for tests and dev pages: real seconds at a speed, then drawn. The game calls step() and draw(). */
  update(dtReal: number, simSpeed: number, cam?: THREE.Vector3, camDist?: number) {
    if (dtReal * simSpeed > 0) this.step(dtReal * simSpeed);
    this.draw(1, dtReal, cam, camDist);
  }
  /** the people's own random stream, seeded from the county's seed */
  readonly rng = new Rng(0x9ed5);

  /** Everyone out and about, exactly, and the clocks and dice that decide who comes out next (what is only drawn is made again on load). */
  serialize(refs: Refs): Json {
    const part: Record<string, unknown> = {};
    const self = this as unknown as Record<string, unknown>;
    for (const k of Object.keys(self)) if (!PEOPLE_NOT_SAVED.has(k) && typeof self[k] !== 'function') part[k] = self[k];
    return { rng: this.rng.state, v: encode(part, refs, { skip: (k, holder) => (k === 'h' || k === 'shown') && 'arch' in holder && 'life' in holder }) };
  }

  restore(j: Json | undefined, refs: Refs) {
    const d = j as { rng: number; v: Json } | undefined;
    if (!d || typeof d !== 'object' || !d.v) return;
    for (const p of this.peds) if (p.h >= 0) this.renderer.remove(p.h);
    const part = decode<Record<string, unknown>>(d.v, refs);
    const self = this as unknown as Record<string, unknown>;
    for (const k of Object.keys(part)) if (k !== 'kerbCache') self[k] = part[k];
    this.kerbCache.clear();
    this.rng.state = d.rng;
    // (not drawn until draw() finds them near the camera; a save from before people had a look gets one now)
    for (const p of this.peds) {
      p.h = -1;
      p.look ??= Math.floor(fx.float() * 1e6);
      if ('kerbCache' in part) this.restoreOldBendWalk(p);
    }
  }
  private readonly rnd = () => this.rng.float();

  /** A legacy walker may already be inside the part of an approach replaced by a rounded corner. */
  private restoreOldBendWalk(p: Ped) {
    if (p.kind !== 'walk' || p.leaving || p.go?.remove ||
        (p.go && p.home && p.go.fx === p.home.x && p.go.fz === p.home.z)) return;
    const seg = this.net.segs.get(p.seg);
    if (!seg) return;
    const id = [seg.a, seg.b].find(node => (node === seg.a ? p.s : seg.length - p.s) < bendTrim(this.net, node));
    const bend = id === undefined ? null : bendShape(this.net, id);
    if (!bend) return;
    const other = bend.legs.find(s => s !== seg)!;
    const departing = (seg.a === id) === (p.dir === 1), dst = departing ? seg : other;
    const hand = p.side * p.dir, path = bendWalk(bend, departing ? other : seg, hand, p.lat);
    const old = { x: p.x, z: p.z };
    p.seg = dst.id;
    p.dir = dst.a === id ? 1 : -1;
    p.side = (p.dir * hand) as 1 | -1;
    p.s = p.dir > 0 ? bend.trim + .5 : dst.length - bend.trim - .5;
    this.placeOnSidewalk(p);
    path.push({ x: p.x, y: p.y, z: p.z });
    let nearest = Infinity, next = 1;
    for (let i = 1; i < path.length; i++) {
      const hit = closestOnSeg(old, path[i-1], path[i]);
      if (hit.d >= nearest) continue;
      nearest = hit.d; next = i;
      p.x = hit.pt.x; p.z = hit.pt.z; p.y = lerp(path[i-1].y, path[i].y, hit.t);
    }
    const leg = path[next];
    if (next + 1 < path.length) p.legs = path.slice(next + 1); else delete p.legs;
    delete p.kerb; delete p.kerbWait; delete p.crossing;
    this.goTo(p, p.x, p.z, leg.x, leg.z, false, leg.y);
    p.go!.T = Math.max(.05, Math.hypot(p.x - leg.x, p.z - leg.z) / Math.max(.8, p.speed));
    this.put(p, p.x, p.y, p.z, p.yaw, 'walk', p.phase);
    p.pose0!.set(p.pose!);
  }

  /**
   * One fixed step of `dt` game seconds. (The clocks below were written in real seconds at a speed; they run at the pace they had at top speed.)
   * Nothing here knows where the camera is or which graphics preset is on: people are all over the town, as many as the town's size
   * says (TUNING.people.max at most), and they hold cars at crossings whether or not anyone is looking. draw() decides who is shown.
   */
  step(dt: number) {
    const simSpeed = TOP_SPEED, dtReal = dt / TOP_SPEED;
    for (const p of this.peds) if (p.pose) p.pose0!.set(p.pose);
    this.clock += dtReal;
    this.walkClock += dtReal * Math.max(0.3, Math.min(simSpeed, 3));
    this.onCrosswalk.clear();
    for (const p of this.peds) {
      if (!p.crossing || !p.go) continue;
      const g = p.go, gl = Math.hypot(g.tx - g.fx, g.tz - g.fz) || 1;
      for (const sid of p.crossing.segs) {
        const k = `${p.crossing.node}:${sid}`;
        let list = this.onCrosswalk.get(k);
        if (!list) this.onCrosswalk.set(k, (list = []));
        list.push({ x: p.x, z: p.z, dx: (g.tx - g.fx) / gl, dz: (g.tz - g.fz) / gl });
      }
    }
    for (const k of this.onCrosswalk.keys()) if (!this.cwSince.has(k)) this.cwSince.set(k, this.walkClock);
    for (const k of [...this.cwSince.keys()]) if (!this.onCrosswalk.has(k)) { this.cwSince.delete(k); this.cwClear.set(k, this.walkClock); }
    // gone home, or their commune or their street has gone
    for (let i = this.peds.length - 1; i >= 0; i--) {
      const p = this.peds[i];
      p.life -= dtReal * Math.max(0.5, simSpeed);
      const communeGone = p.kind === 'commune' && this.communes.list.find((c) => c.id === p.communeId)?.state === 'gone';
      const segGone = p.kind !== 'commune' && p.kind !== 'loiter' && !this.net.segs.get(p.seg);
      if (p.gone || communeGone || segGone || (p.life <= 0 && !this.leave(p))) {
        if (p.h >= 0) this.renderer.remove(p.h);
        this.peds[i] = this.peds[this.peds.length - 1];
        this.peds.pop();
      }
    }
    {
      this.spawnT -= dtReal;
      if (this.spawnT <= 0) {
        this.spawnT = 0.15;
        // People out and about in proportion to the town: about 7% of residents,
        // so a town of 200 has a dozen or two, not a crowd.
        // Commune members have their own budget (they live outside the town).
        // codex:policies begin -- Ban Bikes visibly reduces ambient walking
        const townBudget = Math.floor(Math.min(TUNING.people.max, 3 + this.population * 0.07) * clamp(this.outdoorMul * this.policyOutdoorMul, 0.1, 1.2));
        // codex:policies end
        const communeBudget = Math.min(TUNING.people.max, this.communes.list.filter((c) => c.state !== 'gone').length * 6);
        let town = 0, commune = 0;
        for (const p of this.peds) if (p.kind === 'commune') commune++; else town++;
        // a couple at a time: people trickle out rather than flood out
        for (let k = 0; k < 2 && (town < townBudget || commune < communeBudget); k++) {
          const n = this.peds.length;
          this.trySpawn(town < townBudget, commune < communeBudget);
          if (this.peds.length > n) { if (this.peds[this.peds.length - 1].kind === 'commune') commune++; else town++; }
        }
      }
    }
    for (const p of this.peds) {
      if (p.kerb) {
        // at the kerb they step off: wait for the walk phase at lights, or for no car close (at a junction without
        // lights, go anyway after a while: cars stop for people on it); cross in groups, and let waiting cars go between
        const K = p.kerb;
        if (this.canCross && (!this.crossingTurn(K.node, K.segs) || !this.canCross(K.node, K.segs, K.secs, (p.kerbWait ?? 0) >= KERB_PATIENCE))) {
          p.kerbWait = (p.kerbWait ?? 0) + dtReal * Math.max(0.3, Math.min(simSpeed, 3));
          p.action = 'idle';
          this.put(p, p.x, p.y, p.z, p.ryaw ?? p.yaw, 'idle', p.phase);
          continue;
        }
        delete p.kerb;
        p.kerbWait = 0;
        p.action = 'walk';
        const leg = p.legs?.shift();
        if (leg) {
          if (!p.legs!.length) delete p.legs;
          this.goTo(p, p.x, p.z, leg.x, leg.z, false);
          p.go!.T = Math.max(0.4, Math.hypot(leg.x - p.x, leg.z - p.z) / Math.max(0.8, p.speed));
          if (leg.cross) p.crossing = leg.cross;
        }
      }
      if (p.go) {
        // walking out of a door / back inside
        const g = p.go;
        const k = Math.max(0.3, Math.min(simSpeed, 3));
        g.t += dtReal * k;
        const gd = Math.hypot(g.tx - g.fx, g.tz - g.fz);
        p.phase += (dtReal * k * (gd / Math.max(0.4, g.T))) / STRIDE.walk;
        const u = Math.min(1, g.t / g.T);
        p.x = lerp(g.fx, g.tx, u);
        p.z = lerp(g.fz, g.tz, u);
        p.y = g.ty === undefined ? this.terrain.h(p.x, p.z) + 0.06 : lerp(g.fy!, g.ty, u);
        if (gd > 0.2) p.yaw = Math.atan2(g.tx - g.fx, g.tz - g.fz);
        p.ryaw = p.yaw;
        if (u >= 1) {
          delete p.go;
          delete p.crossing;
          if (g.remove) { p.gone = true; continue; }
          // at the kerb of the arm they're crossing: wait there for the walk or a gap (next frame)
          if (p.legs?.[0]?.cross) {
            const L = p.legs[0];
            p.kerb = { node: L.cross!.node, segs: L.cross!.segs, secs: Math.hypot(L.x - p.x, L.z - p.z) / Math.max(0.8, p.speed) };
            this.put(p, p.x, p.y, p.z, p.ryaw ?? p.yaw, 'idle', p.phase);
            continue;
          }
          // on over the junction: the next leg of the walk
          const leg = p.legs?.shift();
          if (leg) {
            if (!p.legs!.length) delete p.legs;
            const d = Math.hypot(leg.x - p.x, leg.z - p.z);
            this.goTo(p, p.x, p.z, leg.x, leg.z, false, leg.y);
            p.go!.T = Math.max(leg.y === undefined ? 0.4 : 0.05, d / Math.max(0.8, p.speed));
            this.put(p, p.x, p.y, p.z, p.ryaw ?? p.yaw, 'walk', p.phase);
            continue;
          }
          // arrived: turn to face the street, the grill, each other
          if (p.face !== undefined && p.kind !== 'walk') p.yaw = p.face;
          if (p.kind === 'walk') this.placeOnSidewalk(p);
        }
        this.put(p, p.x, p.y, p.z, p.ryaw ?? p.yaw, p.go ? 'walk' : p.action, p.phase);
        continue;
      }
      // feet planted: the legs cycle as fast as the body moves (they used to shuffle at 3x)
      const k = Math.max(0.3, Math.min(simSpeed, 3));
      p.phase += p.kind === 'walk' ? (dt * p.speed) / (p.action === 'run' ? STRIDE.run : STRIDE.walk) : dtReal * k;
      if (p.kind === 'walk') {
        const seg = this.net.segs.get(p.seg);
        if (!seg) continue;
        p.s += p.speed * dt * p.dir;
        if (p.targetS !== undefined && ((p.dir > 0 && p.s >= p.targetS) || (p.dir < 0 && p.s <= p.targetS))) {
          p.s = p.targetS;
          p.kind = 'wait';
          p.action = this.rnd() < 0.55 ? 'phone' : 'idle';
          p.speed = 0;
          p.life = 22 + this.rnd() * 30;
          delete p.targetS;
          this.placeOnSidewalk(p);
          this.put(p, p.x, p.y, p.z, p.yaw, p.action, p.phase);
          continue;
        }
        // (the sidewalk ends at the kerb where the junction box starts: walking on to
        // the node took people into the middle of the box, among the turning cars)
        const [kA, kB] = this.kerbs(seg, p.side);
        if (p.s < kA || p.s > kB) {
          // hop to a connected segment at the node
          const nodeId = p.s > kB ? seg.b : seg.a;
          const node = this.net.nodes.get(nodeId);
          // on foot, people cross one arm of a junction at a time, at the kerb: a road
          // reached only by walking diagonally over the box (over two or more arms)
          // isn't an option from this corner
          // Over an arm, the walk goes to that arm's kerb on this side, straight over
          // its crosswalk at the box's edge, and on to the next sidewalk (a straight
          // line from kerb to kerb cut through the box, among the turning cars).
          // Not over an arm whose kerbs sit well back from the box (a sharp corner:
          // the cars there don't stop short of them).
          const hand0 = p.side * p.dir;
          const bend = node?.segs.length === 2 ? bendShape(this.net, nodeId) : null;
          const route = (nid: number) => {
            const ns = this.net.segs.get(nid);
            if (!ns) return null;
            const dir = (ns.a === nodeId ? 1 : -1) as 1 | -1;
            const [nA, nB] = this.kerbs(ns, (hand0 * dir) as 1 | -1);
            const t = { ...p, seg: nid, dir, side: (hand0 * dir) as 1 | -1, s: dir > 0 ? nA + 0.5 : nB - 0.5 };
            this.placeOnSidewalk(t as Ped);
            if (bend) {
              const legs = bendWalk(bend, seg, hand0, p.lat);
              const first = legs.shift()!;
              legs.push({ x: t.x, y: t.y, z: t.z });
              return { arms: [], legs: legs as NonNullable<Ped['legs']>, tx: first.x, tz: first.z, ty: first.y };
            }
            const arms = this.armsCrossed(nodeId, p.x, p.z, t.x, t.z);
            if (!arms.length) return { arms, legs: [] as NonNullable<Ped['legs']>, tx: t.x, tz: t.z };
            if (arms.length > 1) return null;
            const xs = this.net.segs.get(arms[0])!, atA = xs.a === nodeId;
            if (!armCrossing(this.net, xs, nodeId).open) return null;
            const q: V2[] = [];
            for (const sd of [1, -1] as const) {
              const [a, b] = this.kerbs(xs, sd);
              const k = { ...p, seg: xs.id, side: sd, dir: 1 as const, lat: 0, s: atA ? a : b };
              this.placeOnSidewalk(k as Ped);
              q.push({ x: k.x, z: k.z });
            }
            const [n1, n2] = Math.hypot(q[0].x - p.x, q[0].z - p.z) <= Math.hypot(q[1].x - p.x, q[1].z - p.z) ? q : [q[1], q[0]];
            if (this.armsCrossed(nodeId, p.x, p.z, n1.x, n1.z).length || this.armsCrossed(nodeId, n2.x, n2.z, t.x, t.z).length) return null;
            return { arms, legs: [{ x: n2.x, z: n2.z, cross: { node: nodeId, segs: arms } }, { x: t.x, z: t.z }], tx: n1.x, tz: n1.z };
          };
          const opts = (node?.segs ?? []).flatMap(id => {
            const rt = id !== seg.id && route(id);
            return rt ? [{ id, rt }] : [];
          });
          if (!opts.length) {
            // dead end: turn round on the same sidewalk (stepping over to keep right)
            const fx = p.x, fz = p.z;
            p.dir = -p.dir as 1 | -1;
            p.s = clamp(p.s, kA, kB);
            this.placeOnSidewalk(p);
            const gd = Math.hypot(p.x - fx, p.z - fz);
            if (gd > 0.3) {
              this.goTo(p, fx, fz, p.x, p.z, false);
              const go = (p as Ped).go as Ped['go'];
              if (go) go.T = Math.max(0.4, gd / Math.max(0.8, p.speed));
              continue;
            }
          } else {
            const { id: nid, rt } = opts[Math.floor(this.rnd() * opts.length)];
            const ns = this.net.segs.get(nid)!;
            // the side is relative to the road's direction: keep the walker on
            // their own hand (they used to pop across the street at corners)
            const hand = p.side * p.dir;
            const fx = p.x, fy = p.y, fz = p.z;
            p.seg = nid;
            p.dir = ns.a === nodeId ? 1 : -1;
            p.side = (hand * p.dir) as 1 | -1;
            const [nA, nB] = this.kerbs(ns, p.side);
            p.s = p.dir > 0 ? nA + 0.5 : nB - 0.5;
            this.placeOnSidewalk(p);
            // over a crosswalk: round the corner to the kerb they'll step off, and wait there (p.kerb, when they
            // get there): waiting here, back at the corner, they were let go by a car that was about to set off, and it was
            // past its line by the time they'd walked round to the kerb and stepped out
            const { tx, tz } = rt;
            p.action = 'walk';
            // round the corner (or over the crosswalk) on foot
            const gd = Math.hypot(tx - fx, tz - fz);
            if (rt.legs.length) p.legs = rt.legs;
            if (gd > 0.3 || p.legs) {
              p.y = fy;
              this.goTo(p, fx, fz, tx, tz, false, rt.ty);
              const go = (p as Ped).go as Ped['go'];
              if (go) go.T = Math.max(rt.ty === undefined ? 0.4 : 0.05, gd / Math.max(0.8, p.speed));
              continue;
            }
          }
        }
        this.placeOnSidewalk(p);
      } else if (p.kind === 'protest') {
        const seg = this.net.segs.get(p.seg);
        if (!seg || seg.blocked <= 0) { p.life = 0; continue; }
      }
      p.ryaw = p.yaw;
      this.put(p, p.x, p.y, p.z, p.ryaw, p.action, p.phase);
    }
  }

  /** where a person is after this step (draw() shows them between this and where they were a step ago) */
  private put(p: Ped, x: number, y: number, z: number, yaw: number, action: PersonAction, phase: number) {
    let P = p.pose;
    const fresh = !P;
    if (!P) { P = p.pose = new Float64Array(5); p.pose0 = new Float64Array(5); }
    P[0] = x; P[1] = y; P[2] = z; P[3] = yaw; P[4] = phase;
    p.act = action;
    if (fresh) p.pose0!.set(P);
  }

  /**
   * Put the people on screen, `alpha` of the way (0..1) from where each was a step ago to where they are now. The body turns toward
   * its heading over a moment of real time (`dtReal` seconds since the last draw). Changes nothing they do.
   */
  draw(alpha: number, dtReal = 0, cam?: THREE.Vector3, camDist = 0) {
    const a = Math.max(0, Math.min(1, alpha)), turn = dtReal > 0 ? 1 - Math.exp(-dtReal * 9) : 1;
    // Who is shown: the people round where the camera is looking, from close enough to make them out (the range in which
    // people used to exist at all), as far as the preset's pool goes. Without a camera (a test, a dev page): everyone there is room for.
    const seen = !cam || camDist < 900, R = cam ? Math.min(520, camDist * 0.9 + 120) * 1.3 : Infinity;
    for (const p of this.peds) {
      const P = p.pose, P0 = p.pose0;
      if (!P || !P0) continue;
      const inView = seen && (!cam || (Math.abs(P[0] - cam.x) <= R && Math.abs(P[2] - cam.z) <= R));
      if (!inView && p.h >= 0) { this.renderer.remove(p.h); p.h = -1; }
      else if (inView && p.h < 0) p.h = this.renderer.add(p.arch, p.look);   // (-1 again when the pool is full: tried again next frame)
      const S = (p.shown ??= new Float64Array(4));
      const fresh = S[1] === 0 && S[0] === 0 && S[2] === 0;
      if (a >= 1) { S[0] = P[0]; S[1] = P[1]; S[2] = P[2]; } else { S[0] = P0[0] + (P[0] - P0[0]) * a; S[1] = P0[1] + (P[1] - P0[1]) * a; S[2] = P0[2] + (P[2] - P0[2]) * a; }
      S[3] = fresh ? P[3] : angEase(S[3], P[3], turn);
      if (p.h >= 0) this.renderer.set(p.h, S[0], S[1], S[2], S[3], p.act ?? p.action, a >= 1 ? P[4] : P0[4] + (P[4] - P0[4]) * a);
    }
    this.renderer.flush();
  }

  /** Front door of a building (lot-local +Z faces the road). */
  private door(b: Bld): V2 {
    const lz = b.hd - 1.2;
    return { x: b.x + lz * Math.sin(b.yaw), z: b.z + lz * Math.cos(b.yaw) };
  }

  /** Start a short walk from (fx,fz) to (tx,tz). */
  private goTo(p: Ped | NewPed, fx: number, fz: number, tx: number, tz: number, remove: boolean, ty?: number) {
    const d = Math.hypot(tx - fx, tz - fz);
    p.go = { fx, fz, tx, tz, t: 0, T: Math.max(0.4, d / 1.3), remove };
    p.x = fx;
    p.z = fz;
    if (ty !== undefined) { p.go.fy = p.y; p.go.ty = ty; }
    else p.y = this.terrain.h(fx, fz) + 0.06;
  }

  /** Time's up: walk somewhere believable and disappear there. false = remove now. */
  private leave(p: Ped): boolean {
    if (p.leaving) return true;
    if (p.kind === 'walk' && (p.go || p.legs)) return true; // over the junction first (not straight from mid-road to a door)
    if (p.kind === 'walk') {
      // step into the nearest building along this street, on this side of it
      // (a door across the road meant a straight walk over the lanes, through the traffic)
      const seg = this.net.segs.get(p.seg);
      // (and close: a straight walk to a door 50 m away cut across the road)
      let best: Bld | null = null, bd = 14;
      for (const b of this.b.near(p.x, p.z, 20)) {
        if (b.seg !== p.seg || b.state !== 'active' || !isZoned(b)) continue;
        if (seg && sideOf(seg, b.x, b.z) !== p.side) continue;
        const d = Math.hypot(b.x - p.x, b.z - p.z);
        if (d < bd) { bd = d; best = b; }
      }
      if (!best) {
        p.retries = (p.retries ?? 0) + 1;
        if (p.retries > 10) return false;
        p.life = 6; // keep strolling until a door comes up
        return true;
      }
      const dr = this.door(best);
      p.leaving = true;
      this.goTo(p, p.x, p.z, dr.x, dr.z, true);
      return true;
    }
    if (p.home) {
      p.leaving = true;
      this.goTo(p, p.x, p.z, p.home.x, p.home.z, true);
      return true;
    }
    return false;
  }

  /** Add a ped that walks in from `from` to its spot first. */
  private addFrom(p: NewPed, from: V2) {
    const tx = p.x, tz = p.z;
    p.home = from;
    p.face = p.yaw;
    this.goTo(p, from.x, from.z, tx, tz, false);
    this.add(p);
  }

  private placeOnSidewalk(p: Ped) {
    const seg = this.net.segs.get(p.seg)!;
    const t = ROAD_TYPES[seg.type];
    const { i, f } = locate(seg.samp, clamp(p.s, 0, seg.length));
    const a = seg.samp.pts[i], b = seg.samp.pts[i + 1];
    const tan = norm(sub(b, a));
    const r = { x: -tan.z, z: tan.x };
    const off = t.sidewalk > 0 ? t.width / 2 - t.sidewalk / 2 : t.width / 2 + 1.3; // no sidewalk: walk in the grass
    // walkers keep to their right, so two coming the other way pass instead of walking through each other
    const keep = p.kind === 'walk' ? Math.min(0.45, t.sidewalk * 0.22) * p.dir + (p.lat ?? 0) * p.dir : 0;
    p.x = lerp(a.x, b.x, f) + r.x * (off * p.side + keep);
    p.z = lerp(a.z, b.z, f) + r.z * (off * p.side + keep);
    p.y = t.sidewalk > 0 ? lerp(seg.hs[i], seg.hs[i + 1], f) + WALK_TOP + 0.02 : this.terrain.h(p.x, p.z);
    p.yaw = Math.atan2(tan.x * p.dir, tan.z * p.dir);
  }

  /** how many people are outside from each building right now */
  private outFrom() {
    const m = new Map<number, number>();
    for (const p of this.peds) if (p.fromBld !== undefined) m.set(p.fromBld, (m.get(p.fromBld) ?? 0) + 1);
    return m;
  }

  /** a building picked in proportion to its occupants, among those with room for one more outside */
  private pickBuilding(list: Bld[]): Bld | null {
    const out = this.outFrom();
    // one person out of a door every several seconds: people leaving together
    // walked off single file (the playtest's lines outside a factory)
    const ok = list.filter((b) => (out.get(b.id) ?? 0) < Math.max(1, Math.ceil(b.occ * 0.12)) && this.clock - (this.lastOut.get(b.id) ?? -1e9) >= DOOR_GAP + (b.id % 5));
    let total = 0;
    for (const b of ok) total += Math.max(1, b.occ);
    let r = this.rnd() * total;
    let pick: Bld | null = ok[ok.length - 1] ?? null;
    for (const b of ok) { r -= Math.max(1, b.occ); if (r <= 0) { pick = b; break; } }
    if (pick) this.lastOut.set(pick.id, this.clock);
    return pick;
  }

  private trySpawn(town = true, communeOk = true) {
    const r = communeOk && !town ? 0.18 : this.rnd();
    if (!town && r >= 0.2) return;
    // codex:transit begin - turn simulated boardings into small visible waiting crowds
    if (r < 0.16 && this.transitStops && town) {
      const atStop = new Map<number, number>();
      for (const p of this.peds) if (p.transitStopId !== undefined) atStop.set(p.transitStopId, (atStop.get(p.transitStopId) ?? 0) + 1);
      const stops = this.transitStops().filter((s) => {
        const seg = this.net.segs.get(s.seg);
        if (!seg) return false;
        return (atStop.get(s.id) ?? 0) < Math.min(8, Math.ceil(s.riders / 8));
      });
      const stop = stops[Math.floor(this.rnd() * stops.length)];
      const seg = stop && this.net.segs.get(stop.seg);
      if (stop && seg) {
        const approach = 18 + this.rnd() * 34;
        const dir: 1 | -1 = stop.s > seg.length / 2 ? -1 : 1;
        const startS = clamp(stop.s - approach * dir, 0, seg.length);
        const p: NewPed = { arch: this.archFor('wait'), kind: 'walk', action: 'walk', seg: stop.seg, dir, s: startS, side: stop.side, speed: 1.05 + this.rnd() * 0.35, life: 65, x: 0, y: 0, z: 0, yaw: 0, phase: this.rnd() * 10, label: stop.label, transitStopId: stop.id, targetS: stop.s };
        this.placeOnSidewalk(p as Ped);
        // riders come out of a building on that street when there is one
        const from = this.b.near(p.x, p.z, 70).find((b) => b.seg === stop.seg && b.state === 'active' && isZoned(b));
        if (from) { const dr = this.door(from); this.goTo(p, dr.x, dr.z, p.x, p.z, false); }
        this.add(p);
        return;
      }
    }
    // codex:transit end
    // commune folks
    if (r < 0.2 && communeOk) {
      // (any commune with room, not the first in the list every time)
      const camps = this.communes.list.filter((c) => c.state !== 'gone' && this.peds.filter((p) => p.communeId === c.id).length < Math.min(24, c.members));
      const c = camps.length ? camps[Math.floor(this.rnd() * camps.length)] : undefined;
      if (c) {
        const a = this.rnd() * Math.PI * 2, d = this.rnd() * c.r * 0.7;
        const x = c.x + Math.cos(a) * d, z = c.z + Math.sin(a) * d;
        const acts: PersonAction[] = ['drum', 'dance', 'yoga', 'smoke', 'idle', 'dance', 'drum', 'sit'];
        // codex:policies begin -- smoke-free districts suppress visible smoking actions
        let action = acts[Math.floor(this.rnd() * acts.length)];
        if (action === 'smoke' && this.policySmokingAllowedAt?.(x, z) === false) action = 'idle';
        // codex:policies end
        const hx = c.x + (this.rnd() - 0.5) * 6, hz = c.z + (this.rnd() - 0.5) * 6;
        this.addFrom({ arch: this.archFor('commune'), kind: 'commune', action, seg: 0, dir: 1, s: 0, side: 1, speed: 0, life: 60 + this.rnd() * 90, x, y: this.terrain.h(x, z), z, yaw: Math.atan2(c.x + 8 - x, c.z - 4 - z), phase: this.rnd() * 10, communeId: c.id, label: c.name }, { x: hx, z: hz });
        return;
      }
    }
    // everything below is the town's own people: only when its budget has room
    if (!town) return;
    // protesters on blocked segments
    if (r < 0.32) {
      for (const seg of this.net.segs.values()) {
        if (seg.blocked <= 0 || !seg.name.startsWith('')) continue;
        const protestors = this.peds.filter((p) => p.kind === 'protest' && p.seg === seg.id).length;
        if (protestors > 14) continue;
        const { i, f } = locate(seg.samp, seg.length / 2 + (this.rnd() - 0.5) * 16);
        const a = seg.samp.pts[i], b = seg.samp.pts[i + 1];
        const tan = norm(sub(b, a));
        const w = (this.rnd() - 0.5) * ROAD_TYPES[seg.type].width * 0.8;
        const x = lerp(a.x, b.x, f) - tan.z * w, z = lerp(a.z, b.z, f) + tan.x * w;
        const side = this.rnd() < 0.5 ? 1 : -1, hw = ROAD_TYPES[seg.type].width / 2 + 1.5;
        const curb = { x: lerp(a.x, b.x, f) - tan.z * hw * side, z: lerp(a.z, b.z, f) + tan.x * hw * side };
        this.addFrom({ arch: this.archFor('protest'), kind: 'protest', action: 'protest', seg: seg.id, dir: 1, s: 0, side: 1, speed: 0, life: 200, x, y: lerp(seg.hs[i], seg.hs[i + 1], f) + 0.1, z, yaw: Math.atan2(tan.x, tan.z) + (this.rnd() < 0.5 ? 0 : Math.PI), phase: this.rnd() * 10, label: 'Protester' }, curb);
        return;
      }
    }
    // loiterers outside businesses
    if (r < 0.55) {
      const list = this.everyBuilding().filter((b) => b.state === 'active' && b.occ > 0 && (b.zone === 'comLow' || b.zone === 'comHigh' || b.zone === 'office' || b.zone === 'resHigh'));
      const bld = list.length ? this.pickBuilding(list) : null;
      if (bld) {
        const c = Math.cos(bld.yaw), s = Math.sin(bld.yaw);
        const lx = (this.rnd() - 0.5) * bld.hw * 1.6, lz = bld.hd - 2 - this.rnd() * 3;
        const x = bld.x + lx * c + lz * s, z = bld.z - lx * s + lz * c;
        const arch = this.archFor('loiter', bld.brand);
        // codex:policies begin -- smoke-free districts remove smoke/vape loiter actions
        let vices = ARCHETYPES[arch]?.vices?.length ? [...ARCHETYPES[arch].vices] : (['smoke', 'phone', 'drink', 'vape'] as PersonAction[]);
        if (this.policySmokingAllowedAt?.(x, z) === false) vices = vices.filter((a) => a !== 'smoke' && a !== 'vape');
        if (!vices.length) vices = ['phone'];
        // codex:policies end
        this.addFrom({ arch, kind: 'loiter', action: vices[Math.floor(this.rnd() * vices.length)], seg: 0, dir: 1, s: 0, side: 1, speed: 0, life: 25 + this.rnd() * 40, x, y: bld.y + 0.05, z, yaw: bld.yaw + (this.rnd() - 0.5) * 1.5, phase: this.rnd() * 10, label: bld.label, fromBld: bld.id }, this.door(bld));
        return;
      }
    }
    // residents out in their yards: a beer on the lawn, on the phone, a smoke, the backyard hang
    if (r < 0.72) {
      const yards = this.everyBuilding().filter((b) => b.state === 'active' && b.zone === 'resLow' && b.occ > 0 && b.abandoned === undefined);
      const bld = yards.length ? this.pickBuilding(yards) : null;
      if (bld) {
        const c = Math.cos(bld.yaw), s = Math.sin(bld.yaw);
        const back = this.rnd() < 0.5;
        const lx = (this.rnd() - 0.5) * bld.hw * 1.3, lz = back ? -bld.hd + 2 + this.rnd() * 2.5 : bld.hd - 1.6 - this.rnd() * 2;
        const at = (ox: number, oz: number) => ({ x: bld.x + ox * c + oz * s, z: bld.z - ox * s + oz * c });
        const acts: PersonAction[] = back ? ['drink', 'drink', 'phone', 'smoke', 'idle', 'dance', 'drink'] : ['phone', 'idle', 'drink', 'smoke', 'idle'];
        const pick = () => {
          const a = acts[Math.floor(this.rnd() * acts.length)];
          return (a === 'smoke' || a === 'vape') && this.policySmokingAllowedAt?.(bld.x, bld.z) === false ? 'idle' : a;
        };
        // out back, often two of them facing each other
        const pals = back && this.rnd() < 0.45 ? 2 : 1;
        // they come round the side of the house (the front door for the front yard)
        const from = back ? at(Math.sign(lx || 1) * bld.hw * 0.9, lz) : this.door(bld);
        for (let k = 0; k < pals; k++) {
          const p = at(lx + k * 1.3, lz);
          const yaw = pals > 1 ? bld.yaw + (k ? -Math.PI / 2 : Math.PI / 2) : bld.yaw + (back ? Math.PI : 0) + (this.rnd() - 0.5) * 1.2;
          this.addFrom({ arch: this.archFor('loiter'), kind: 'loiter', action: pick(), seg: 0, dir: 1, s: 0, side: 1, speed: 0, life: 30 + this.rnd() * 45, x: p.x, y: this.terrain.h(p.x, p.z) + 0.05, z: p.z, yaw, phase: this.rnd() * 10, label: bld.label, fromBld: bld.id }, from);
        }
        return;
      }
    }
    // sidewalk walkers walk out of a front door onto the sidewalk
    const homes = this.everyBuilding().filter((b) => b.state === 'active' && isZoned(b) && b.abandoned === undefined && b.occ > 0);
    const bld = homes.length ? this.pickBuilding(homes) : null;
    if (!bld) return;
    const seg: RSeg | undefined = this.net.segs.get(bld.seg);
    if (!seg || seg.type === 'highway') return;
    const c = closestOnSampled({ x: bld.x, z: bld.z }, seg.samp);
    // anywhere along the frontage, not all from the same spot
    const sAt = clamp(c.s + (this.rnd() - 0.5) * Math.min(10, bld.hw * 1.6), 1, seg.length - 1);
    const { i, f } = locate(seg.samp, sAt);
    const a = seg.samp.pts[i], b = seg.samp.pts[i + 1];
    const tan = norm(sub(b, a));
    const side: 1 | -1 = (bld.x - lerp(a.x, b.x, f)) * -tan.z + (bld.z - lerp(a.z, b.z, f)) * tan.x >= 0 ? 1 : -1;
    const p: NewPed = { arch: this.archFor('walk', bld.brand), kind: 'walk', action: this.rnd() < 0.1 ? 'run' : 'walk', seg: seg.id, dir: this.rnd() < 0.5 ? 1 : -1, s: sAt, side, speed: 1.1 + this.rnd() * 0.6, life: 40 + this.rnd() * 60, x: 0, y: 0, z: 0, yaw: 0, phase: this.rnd() * 10, label: seg.name, fromBld: bld.id, lat: 0 };
    if (p.action === 'run') p.speed = 3;
    this.placeOnSidewalk(p as Ped);
    // a quarter walk with someone, side by side, in step-ish
    if (p.action === 'walk' && (ROAD_TYPES[seg.type].sidewalk > 1.5) && this.rnd() < 0.25 && this.peds.length < TUNING.people.max - 1) {
      const q: NewPed = { ...p, arch: this.archFor('walk', bld.brand), lat: -0.72, phase: p.phase + 0.45 + this.rnd() * 0.1, x: 0, y: 0, z: 0 };
      this.placeOnSidewalk(q as Ped);
      const dr = this.door(bld);
      this.goTo(q as Ped, dr.x, dr.z, q.x, q.z, false);
      if (q.go) q.go.T += 0.5;
      this.add(q);
    }
    const dr = this.door(bld);
    this.goTo(p, dr.x, dr.z, p.x, p.z, false);
    this.add(p);
  }

  /** every building in the county, in the order they were built (the same order on every machine and after every reload) */
  private everyBuilding(): Bld[] { return [...this.b.list.values()]; }

  pick(ray: THREE.Raycaster): Ped | null {
    const h = this.renderer.pick(ray);
    if (h === null) return null;
    return this.peds.find((p) => p.h === h) ?? null;
  }

  setNight(n: number) {
    this.renderer.setNight(n);
  }
}
