import { Matrix4 } from 'three';
import { closestOnSampled, lerp, locate } from '../core/math';
import { ROAD_TYPES } from '../roads/roadTypes';
import { visualTrim } from '../roads/roadJunction';
import { WALK_TOP } from '../roads/roadSection';
import type { RoadNetwork, RSeg } from '../roads/network';
import type { Bld } from '../sim/buildings';
import { M, MB } from './mesh';

export interface WalkPanel { matrix: Matrix4; rail: boolean; }

/** One shared building-batch geometry per detail level. X runs along the grade, Z across the walk. */
export function shopWalkGeometry(rail: boolean) {
  const mb = new MB();
  const slab = M('concretePad', 1, 1, 0xdbd4c9, { ao: false }), face = M('concrete', 1, 1.2, 0xb6b1a6);
  mb.box(0, 1, -1.4, 0, 0, 1, { top: slab, side: face });
  if (rail) {
    const metal = M('metal', 1, 1, 0x5a645d, { ao: false });
    for (const x of [.045, .50, .955]) mb.box(x-.004, x+.004, 0, .83, .91, .95, { side: metal, top: metal });
    mb.box(.037, .963, .81, .86, .90, .96, { side: metal, top: metal });
    mb.box(.045, .955, .40, .43, .915, .945, { side: metal, top: metal });
  }
  return mb.build();
}

export function sidewalkAt(net: RoadNetwork, seg: RSeg, sn: number, cs: number, world: (x: number, z: number) => {x: number; z: number}) {
  const road = ROAD_TYPES[seg.type];
  const trimA = visualTrim(net, seg, seg.a), trimB = visualTrim(net, seg, seg.b);
  const front = (x: number) => {
    const face = world(x, 0), hit = closestOnSampled(face, seg.samp);
    const { i, f } = locate(seg.samp, hit.s), p = seg.samp.pts[i], q = seg.samp.pts[i+1];
    const len = Math.hypot(q.x-p.x, q.z-p.z);
    const parallel = Math.abs(((q.x-p.x)*cs - (q.z-p.z)*sn) / len);
    if (parallel < .985 || hit.s < trimA + .15 || hit.s > seg.length - trimB - .15) return;
    if ((hit.pt.x-face.x)*sn + (hit.pt.z-face.z)*cs <= 0) return;
    const gap = (hit.d - road.width/2)/parallel;
    if (gap < -.20 || gap > 3.5) return;
    return { gap, y: lerp(seg.hs[i], seg.hs[i+1], f) + WALK_TOP };
  };
  return front;
}

/** Localized pedestrian connection between the rendered sidewalk and the entrance. Every panel is
 * outside the lot except the level landing's lip. No parked-car coordinate or terrain height is changed. */
export function shopFrontage(net: RoadNetwork, b: Pick<Bld, 'x'|'y'|'z'|'yaw'|'hw'|'hd'|'seg'|'model'>, pad = b.y + .108): WalkPanel[] {
  const door = b.model.shopDoor?.x, seg = net.segs.get(b.seg);
  if (door === undefined || !seg || seg.over) return [];
  const road = ROAD_TYPES[seg.type];
  if (road.sidewalk < 1.3) return [];
  const sn = Math.sin(b.yaw), cs = Math.cos(b.yaw);
  const world = (x: number, z: number) => ({ x: b.x + cs*x + sn*(b.hd+z), z: b.z - sn*x + cs*(b.hd+z) });
  const front = sidewalkAt(net,seg,sn,cs,world);
  // A unit panel can represent both a sloping flight and a level landing. The section can also
  // tilt across its width to follow the longitudinal grade of the sidewalk at a direct crossing.
  const panel = (x0: number, x1: number, z0: number, z1: number, y0: number, y1: number, crossRise = 0, rail = false): WalkPanel => {
    const o = world(x0, z0), dx = x1-x0, dz = z1-z0;
    return { rail, matrix: new Matrix4().set(cs*dx, 0, sn*dz, o.x, y1-y0, 1, crossRise, y0, -sn*dx, 0, cs*dz, o.z, 0, 0, 0, 1) };
  };
  const width = 1.38, half = width/2, center = front(door);
  if (!center) return [];
  const left = front(door-half), right = front(door+half);
  if (!left || !right) return [];
  const join = Math.max(left.gap,right.gap) + .38;
  const sw = (left.y + right.y)/2 + .012;
  if (join > .15 && Math.abs(pad-sw) <= .025 + join*.08 && Math.abs(left.y-right.y) < .05) {
    return [panel(door-half, door+half, -.09, join, pad, pad, sw-pad)];
  }
  // Run the flight along the retaining wall. Start on the higher sidewalk end to minimize the climb.
  const candidates = [-1,1].map(side => {
    const end = door + side*half, toe = side*(b.hw-.14), start = toe - side*1.20;
    const a = front(start), low = front(toe), mid = front((start + end)/2);
    if (!a || !low || !mid || (start-end)*side < 2) return;
    const toeY = a.y+.016, rise = pad-toeY, grade = rise/Math.abs(end-start);
    if (rise < -.02 || grade > .085) return;
    // Keep a clear sidewalk corridor beside the spur; the first slab overlaps the exposed walk.
    const depth = Math.min(1.24, Math.min(a.gap, mid.gap, center.gap) + road.sidewalk - .93);
    if (depth < .93 || Math.min(a.gap,low.gap) > depth-.18) return;
    const toeDepth = Math.max(depth, Math.max(a.gap,low.gap)+.55);
    const entryPoint = world((toe+start)/2, toeDepth-.04);
    if (net.terrain.h(entryPoint.x, entryPoint.z) > (a.y+low.y)/2+.018) return;
    // Use increasing horizontal axes; mirrored matrices would invert the faces of the shared BatchedMesh.
    const span = (x: number, y: number, xx: number, yy: number, zi: number, zo: number, rail = false) =>
      x < xx ? panel(x,xx,zi,zo,y,yy,0,rail) : panel(xx,x,zi,zo,yy,y,0,rail);
    return { grade, panels: [
      span(toe,low.y+.016,start,toeY,.025,toeDepth),
      span(start,toeY,end,pad,.025,depth,rise>.24),
      panel(door-half,door+half,-.09,depth,pad,pad),
    ] };
  }).filter(candidate => candidate !== undefined).sort((a,b) => a.grade-b.grade);
  return candidates[0]?.panels ?? [];
}
