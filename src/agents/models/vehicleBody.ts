// Passenger-vehicle bodies from a plan: a lofted hull (the sheet metal, with real wheel arches cut into its lower edge, a
// crowned hood and deck, a sill and bumper shaded dark) and a greenhouse of separate pillars, roof and inset glass panes.
// A sedan, a hatch, an SUV, a minivan, a pickup cab and a van differ by a few dozen numbers in a CarPlan, not by code.
import * as THREE from 'three';
import { tileUv } from './vehicleDecals';
import { addFormedHull, addTouringBumper, addTouringCab, addTouringGrille, addTouringMirrors } from './vehicleCoachwork';
import { addWheel, boxG, clamp, curve, cylG, extrudeG, lerp, loftG, mirrorX, ModelBuilder, planeG, quadG, smooth, sphereG, triG, ZONE, type V3, type WheelSpec } from './vehicleKit';

export interface CabPlan {
  ws0: number; ws1: number; y1: number;      // windshield base z, top z, roof height at the top of the windshield
  rf1: number; y2: number;                   // roof rear end z and height
  bl: number;                                // backlight base z (at the deck)
  roofHW: number; beltHW: number;            // greenhouse half width at the roof / at the belt
  pillars: number[];                         // z of the interior (B, C ...) pillars, front to rear
  pillarW?: number;                          // pillar width (m)
  noRear?: boolean;                          // vans: no separate backlight pane (a solid tailgate panel with a window)
  solidFrom?: number;                        // side panes behind this z are solid panels, not glass (a cargo van)
  header?: number;                           // a solid band this tall between the top of the glass and the roof edge (buses, cabs, vans)
  roofColor?: number;                        // roof and pillars in a fixed colour instead of the car's paint (a two-tone van)
  vent?: boolean;                            // add a small vent/quarter window
  glassTint?: number;
  rails?: boolean;                           // roof rails
  visorFront?: boolean;
}

export interface CarPlan {
  touringCab?: boolean;
  wheels: WheelSpec;
  zF: number; zR: number;
  axles?: number[];                          // every axle z, rear to front (default [zR, zF]); the front-most steers
  hwAt?: Array<[number, number]>;            // half width along the body [z, hw] (a box wider than its cab); overrides hw
  ride: number; archGap?: number;
  top: Array<[number, number]>;              // top-centre profile, rear to front: [z, y]
  crown?: number;                            // how much the top centre stands above the side edge
  hw: number;                                // body half width
  noseTaper?: number; tailTaper?: number;    // how much the corners narrow at the very end (0..1)
  cornerR?: number;                          // length of the rounded plan corners (m)
  belt: number;
  cab: CabPlan;
  flare?: boolean;                           // black plastic arch flares
  trim?: number;                             // sill / lower cladding height (dark)
  claddingColor?: number;
  bumperF?: 'body' | 'black' | 'chrome' | 'bull';
  bumperR?: 'body' | 'black' | 'chrome';
  grille?: 'slim' | 'wide' | 'tall' | 'vw' | 'none';
  plateRear?: number;                        // plate height
  lampF?: { y: number; w: number; h: number; x: number };
  lampR?: { y: number; w: number; h: number; x: number; bar?: boolean };
  mirror?: { y: number; z: number; big?: boolean };
  split?: { z: number; color?: number; zone?: number }; // behind this z the hull is a fixed colour (a green compactor, a white box) or, without a colour, plain paint again
  handles?: boolean;
  roundLamps?: boolean;                      // round headlamps (the hippie bus)
  frontFace?: 'flat';                         // a cab-over or van nose: no lamps drawn as a hood corner
  doors?: number[];                          // z of door cut lines (front to rear)
  slideDoor?: boolean;                       // a minivan's sliding door (rail + long door gap)
  exhaust?: 'single' | 'dual' | 'none';
  spoiler?: number;                          // trunk lip / wing height above deck (0 none)
  fastbackDeck?: boolean;
  zNose?: number; zTail?: number;            // where the hull ends front and rear (default +-L/2): a truck cab ends behind the doors
  noRear?: boolean;                          // no tail lamps, plate or bumper (the hull is only a cab; a bed or body follows)
}

/** A box between two points (pillars, rails): w across the beam, t through it. */
export function beamG(a: V3, b: V3, w: number, t: number): THREE.BufferGeometry {
  const d = new THREE.Vector3(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  const len = d.length(); d.divideScalar(len || 1);
  const ref = Math.abs(d.x) > 0.9 ? new THREE.Vector3(0, 0, 1) : new THREE.Vector3(1, 0, 0);
  const zAxis = new THREE.Vector3().crossVectors(ref, d).normalize();
  const xAxis = new THREE.Vector3().crossVectors(d, zAxis).normalize();
  const g = new THREE.BoxGeometry(w, len, t).toNonIndexed();
  g.applyMatrix4(new THREE.Matrix4().makeBasis(xAxis, d, zAxis).setPosition((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2));
  return g;
}

/** Move each corner of a quad toward the middle of it, so a pane sits inside its frame. */
function inset(q: [V3, V3, V3, V3], amt: number): [V3, V3, V3, V3] {
  const c = [0, 1, 2].map((k) => (q[0][k] + q[1][k] + q[2][k] + q[3][k]) / 4);
  return q.map((p) => {
    const d = [c[0] - p[0], c[1] - p[1], c[2] - p[2]], l = Math.hypot(d[0], d[1], d[2]) || 1, s = Math.min(amt, l * 0.45) / l;
    return [p[0] + d[0] * s, p[1] + d[1] * s, p[2] + d[2] * s] as V3;
  }) as [V3, V3, V3, V3];
}

const DARK = [0.06, 0.065, 0.07] as const;

export interface CarBuild { hw: (z: number) => number; top: (z: number) => number; under: (z: number) => number; plan: CarPlan; L: number; W: number; H: number }

function addRegularCab(mb: ModelBuilder, cab: CabPlan, beltTop: number, wsB: number, deckAt: number): void {
  const close = mb.close, pw = cab.pillarW ?? 0.075;
  const bHW = cab.beltHW, rHW = cab.roofHW;
  const roofAt = (z: number) => lerp(cab.y1, cab.y2, clamp((cab.ws1-z)/(cab.ws1-cab.rf1),0,1));
  // roof panel
  const rf = (z: number): V3[] => { const y = roofAt(z), hwz = rHW + 0.012; return [[hwz, y - 0.04, z], [hwz, y, z], [0, y + 0.014, z], [-hwz, y, z], [-hwz, y - 0.04, z]]; };
  // Loft faces wind outwards from rear to front. In reverse, the flat
  // underside shows through the culled roof and loses the pressed crown.
  const roofRings = [rf(cab.rf1), rf((cab.ws1 + cab.rf1) / 2), rf(cab.ws1)];
  const roofGeo = loftG(close ? roofRings : [roofRings[0], roofRings[2]], { tint: [[1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1]], closeFirst: true, closeLast: true });
  const fixedRoof = cab.roofColor !== undefined;
  if (fixedRoof) mb.add(roofGeo, cab.roofColor!, ZONE.PANEL, 0); else mb.add(roofGeo, [1, 1, 1], ZONE.PAINT, 1);
  const pillar = (g: THREE.BufferGeometry) => { if (fixedRoof) mb.add(g, cab.roofColor!, ZONE.PANEL, 0); else mb.body(g); };
  // pillars: A (windshield), interior, C (backlight)
  const beltPt = (z: number, side: number): V3 => [side * bHW, beltTop - 0.02, z];
  const roofPt = (z: number, side: number): V3 => [side * (rHW - 0.005), roofAt(z) - 0.03, z];
  const A: [number, number] = [cab.ws0, cab.ws1], C: [number, number] = [cab.bl, cab.rf1];
  const pillarZs = cab.pillars;
  if (mb.lod < 2) for (const side of [1, -1]) {
    pillar(beamG(beltPt(A[0], side), roofPt(A[1], side), pw * 1.15, 0.07));
    if (!cab.noRear) pillar(beamG(beltPt(C[0], side), roofPt(C[1], side), pw * 1.4, 0.07));
    for (const z of pillarZs) pillar(beamG(beltPt(z, side), roofPt(z, side), pw, 0.07));
    // beltline trim: the dark strip under the side windows
    if (close) mb.add(beamG([side * (bHW + 0.006), beltTop, C[0] + 0.05], [side * (bHW + 0.006), beltTop, A[0] - 0.02], 0.026, 0.026), 0x0d0e0f, ZONE.PLASTIC, 0);
  }
  if (cab.rails && mb.lod < 2) for (const side of [1, -1]) {
    const y = roofAt((cab.ws1 + cab.rf1) / 2) + 0.05;
    mb.add(boxG(0.045, 0.045, cab.ws1 - cab.rf1 - 0.35, side * (rHW - 0.09), y, (cab.ws1 + cab.rf1) / 2), 0x2b2d2f, ZONE.PLASTIC, 0);
    if (close) for (const z of [cab.ws1 - 0.15, (cab.ws1 + cab.rf1) / 2, cab.rf1 + 0.15]) mb.add(boxG(0.04, 0.04, 0.05, side * (rHW - 0.09), y - 0.025, z), 0x2b2d2f, ZONE.PLASTIC, 0);
  }
  // glass: side panes between the pillar lines (one long pane per side at far range)
  const glassColor = cab.glassTint ?? 0x1c2a33;
  const lines: Array<{ zb: number; zt: number }> = mb.lod === 2
    ? [{ zb: A[0], zt: A[1] }, { zb: C[0], zt: C[1] }]
    : [{ zb: A[0], zt: A[1] }, ...pillarZs.map((z) => ({ zb: z, zt: z })), ...(cab.noRear ? [] : [{ zb: C[0], zt: C[1] }])];
  if (cab.noRear && mb.lod < 2) lines.push({ zb: cab.rf1, zt: cab.rf1 });
  const sideX = (side: number, y: number, z: number) => side * lerp(bHW, rHW, clamp((y - beltTop) / Math.max(0.1, roofAt(z) - beltTop), 0, 1));
  for (const side of [1, -1]) for (let i = 0; i < lines.length - 1; i++) {
    const f = lines[i], b = lines[i + 1];
    const bl: V3 = [sideX(side, beltTop, f.zb), beltTop, f.zb], tl: V3 = [sideX(side, roofAt(f.zt), f.zt), roofAt(f.zt) - 0.02, f.zt];
    const tr: V3 = [sideX(side, roofAt(b.zt), b.zt), roofAt(b.zt) - 0.02, b.zt], br: V3 = [sideX(side, beltTop, b.zb), beltTop, b.zb];
    const q = inset(side > 0 ? [bl, br, tr, tl] : [br, bl, tl, tr], mb.lod === 2 ? 0.03 : pw * 0.55);
    if (mb.detailed) {
      const flange = (p: V3, dy: number): V3 => [p[0] - side * .012, p[1] + dy, p[2]];
      const frame = side > 0
        ? quadG(flange(bl,-.073),flange(br,-.073),flange(tr,.019),flange(tl,.019))
        : quadG(flange(br,-.073),flange(bl,-.073),flange(tl,.019),flange(tr,.019));
      mb.add(frame, 0x373b3e, ZONE.PLASTIC);
    }
    const off = side * 0.006;
    const off3 = (p: V3): V3 => [p[0] + off, p[1], p[2]];
    // a header band: the glass stops `header` below the roof edge and a paint panel closes the rest
    const hdr = cab.header ?? 0;
    const lerp3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];
    // q runs bottom-left, bottom-right, top-right, top-left (+x side) or the mirror; the two vertical edges are 3-0 and 2-1 (+x) / 2-1 and 3-0 (-x)
    const tGlass = hdr > 0 ? clamp(1 - hdr / Math.max(0.2, Math.abs(q[3][1] - q[0][1])), 0.3, 1) : 1;
    const g0 = q[0], g1 = q[1], g2 = tGlass < 1 ? lerp3(q[1], q[2], tGlass) : q[2], g3 = tGlass < 1 ? lerp3(q[0], q[3], tGlass) : q[3];
    const pane = quadG(off3(g0), off3(g1), off3(g2), off3(g3));
    if (cab.solidFrom !== undefined && (f.zb + b.zb) / 2 < cab.solidFrom) mb.body(quadG(off3(q[0]), off3(q[1]), off3(q[2]), off3(q[3]))); else {
      // The rear cabin glass is more absorptive than the front door glass.
      mb.add(pane, glassColor, ZONE.GLASS, i > 0 ? 0.36 : 0);
      if (tGlass < 1) mb.body(quadG(off3(g3), off3(g2), off3(q[2]), off3(q[3])));
    }
  }
  // windshield and backlight
  if (mb.detailed) {
    mb.add(quadG([-bHW,wsB-.065,cab.ws0-.035],[bHW,wsB-.065,cab.ws0-.035],
      [rHW,cab.y1-.002,cab.ws1-.055],[-rHW,cab.y1-.002,cab.ws1-.055]),0x34393c,ZONE.PLASTIC);
    if (!cab.noRear) mb.add(quadG([bHW,deckAt-.065,cab.bl+.055],[-bHW,deckAt-.065,cab.bl+.055],
      [-rHW,cab.y2-.002,cab.rf1+.055],[rHW,cab.y2-.002,cab.rf1+.055]),0x34393c,ZONE.PLASTIC);
  }
  // At driving and boulevard distances the panes themselves must meet the
  // pillars. The detailed cab has a separate flange behind the inset glass.
  const ws: [V3, V3, V3, V3] = mb.detailed ? inset([[-bHW * 0.95, wsB - 0.01, cab.ws0 - 0.02], [bHW * 0.95, wsB - 0.01, cab.ws0 - 0.02], [rHW * 0.96, cab.y1 - 0.045, cab.ws1 + 0.01], [-rHW * 0.96, cab.y1 - 0.045, cab.ws1 + 0.01]], 0.05)
    : [[-bHW,wsB-.056,cab.ws0],[bHW,wsB-.056,cab.ws0],[rHW,cab.y1-.021,cab.ws1],[-rHW,cab.y1-.021,cab.ws1]];
  // Glass has no paint mix. Its spare alpha marks the near windscreen for the cabin shading.
  mb.add(quadG(...ws), glassColor, ZONE.GLASS, mb.lod === 0 ? 1 : 0);
  if (!cab.noRear) {
    const bk: [V3, V3, V3, V3] = mb.detailed ? inset([[bHW * 0.95, deckAt, cab.bl + 0.02], [-bHW * 0.95, deckAt, cab.bl + 0.02], [-rHW * 0.96, cab.y2 - 0.045, cab.rf1 - 0.01], [rHW * 0.96, cab.y2 - 0.045, cab.rf1 - 0.01]], 0.05)
      : [[bHW,deckAt-.056,cab.bl],[-bHW,deckAt-.056,cab.bl],[-rHW,cab.y2-.021,cab.rf1],[rHW,cab.y2-.021,cab.rf1]];
    mb.add(quadG(...bk), glassColor, ZONE.GLASS, 0);
  }
  // wipers and cowl vent
  if (close) {
    for (const k of [-1, 1]) mb.add(beamG([k * 0.05, wsB + 0.005, cab.ws0 - 0.05], [k * 0.5 - 0.02 * k, wsB + 0.1, cab.ws0 - 0.16], 0.014, 0.012), 0x0d0e0f, ZONE.PLASTIC, 0);
    mb.add(boxG(bHW * 1.55, 0.02, 0.09, 0, wsB + 0.006, cab.ws0 + 0.02), 0x0c0d0e, ZONE.PLASTIC, 0);
  }
}

export function buildCar(mb: ModelBuilder, plan: CarPlan): CarBuild {
  const { L, W, H } = mb;
  const close = mb.close, near = mb.lod <= 1;
  const touring = mb.detailed && plan.touringCab === true;
  const w = plan.wheels, r = w.r;
  const gap = plan.archGap ?? 0.055, R = r + gap;
  const crown = plan.crown ?? 0.045;
  const topAt = curve(plan.top);
  const nz = plan.zNose ?? L / 2, tz = plan.zTail ?? -L / 2;
  const hwBase = plan.hwAt ? curve(plan.hwAt) : () => plan.hw;
  const axleZs = plan.axles ?? [plan.zR, plan.zF];
  const frontAxle = Math.max(...axleZs);
  // plan view: full width along the body, the corners rounded off over the last `rc` metres (a quarter-ellipse, not a ramp)
  const widthAt = (z: number): number => {
    const nt = plan.noseTaper ?? 0.16, tt = plan.tailTaper ?? 0.14, rc = plan.cornerR ?? 0.42;
    const front = z > (nz + tz) / 2;
    const u = front ? Math.max(0, (z - (nz - rc)) / rc) : Math.max(0, ((tz + rc) - z) / rc);
    const k = front ? nt : tt;
    return hwBase(z) * (1 - k * (1 - Math.sqrt(Math.max(0, 1 - u * u))));
  };
  const arches = axleZs.filter((z) => z > tz - R && z < nz + R).map((z) => ({ z, yc: r }));
  const under = (z: number): number => {
    let yb = plan.ride;
    for (const a of arches) { const dz = z - a.z; if (Math.abs(dz) < R) yb = Math.max(yb, a.yc + Math.sqrt(R * R - dz * dz)); }
    return yb;
  };
  // stations along the body: arch samples, the top-line control points, and a few near each end to round the plan view
  const zs = new Set<number>();
  const put = (z: number) => zs.add(Math.round(clamp(z, tz, nz) * 1000) / 1000);
  const archSteps = touring ? 10 : mb.detailed ? 14 : mb.lod === 0 ? 6 : mb.lod === 1 ? 4 : 0;
  for (const a of arches) { if (archSteps) for (let k = 0; k <= archSteps; k++) put(a.z + R * Math.cos((k / archSteps) * Math.PI)); else { put(a.z - R); put(a.z + R); } }
  if (mb.lod < 2) for (const [z] of plan.top) put(z);
  else for (const z of [plan.top[0][0], plan.top[plan.top.length - 1][0]]) put(z);
  const endSteps = mb.lod === 0 ? [0, 0.06, 0.16, 0.34] : mb.lod === 1 ? [0, 0.1, 0.34] : [0];
  for (const e of endSteps) { put(nz - e); put(tz + e); }
  const cab = plan.cab;
  for (const z of [cab.ws0, cab.bl]) put(z);
  if (plan.split) put(plan.split.z);
  let list = [...zs].sort((a, b) => a - b);
  const minGap = mb.detailed ? 0.007 : mb.lod === 0 ? 0.05 : mb.lod === 1 ? 0.09 : 0.5;
  const splitZ = plan.split ? Math.round(clamp(plan.split.z, tz, nz) * 1000) / 1000 : NaN;
  list = list.filter((z, i) => i === 0 || i === list.length - 1 || z === splitZ || z - list[i - 1] >= minGap);

  const claddingDark = plan.claddingColor ?? 0x18191b;
  const cl = [((claddingDark >> 16) & 255) / 255, ((claddingDark >> 8) & 255) / 255, (claddingDark & 255) / 255];
  const trimH = plan.trim ?? 0.07;
  // half-ring tint: chassis, rocker, then paint
  // nine half-ring points, bottom to top centre: chassis, rocker, the crisp top edge of the dark trim, then paint
  const halfTint: Array<[number, number, number, number]> = [
    [DARK[0], DARK[1], DARK[2], 0], [cl[0], cl[1], cl[2], 0.15], [cl[0], cl[1], cl[2], 0.15], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1], [1, 1, 1, 1],
  ];
  // which of the eight half-ring points each level of detail keeps
  const keep = mb.detailed ? [0, 2, 3, 4, 5, 6, 7, 8] : mb.lod === 0 ? [0, 2, 3, 4, 6, 7, 8] : mb.lod === 1 ? [0, 2, 3, 6, 8] : [0, 3, 6, 8];
  const tintHalf = keep.map((k) => halfTint[k]);
  const ringTint = [...tintHalf, ...tintHalf.slice(0, -1).reverse()];
  // a dark bumper valance: the lower edge of the nose and tail is shaded plastic, so the bumper belongs to the body
  const valance = (z: number): number => plan.bumperF === 'chrome' && z > 0 || plan.bumperR === 'chrome' && z < 0 ? 0 : 0.11 * (1 - smooth(0.02, 0.4, Math.min(nz - z, z - tz)));
  const rings: V3[][] = [];
  const bodyWidth = (z: number, y: number): number => {
    const h = clamp((y-plan.ride) / Math.max(.1,topAt(z)-crown-plan.ride),0,1);
    let fender = 0;
    for (const axle of axleZs) fender = Math.max(fender,1-smooth(.22,.94,Math.abs(axle-z)));
    const hollow = smooth(.03,.38,h)*(1-smooth(.39,.75,h));
    const shoulder = smooth(.80,1,h);
    return widthAt(z)*(1-.077*shoulder) - .033*hollow + .016*fender*smooth(.30,.70,h)*(1-shoulder);
  };
  for (const z of list) {
    const hwz = widthAt(z), yTop = topAt(z), yb = under(z);
    const ys = yTop - crown;
    const dh = Math.max(mb.detailed ? 0.03 : 0.25, ys - yb);
    const hb = hwz - 0.1;
    const yMid = yb + dh * 0.5;
    const trimTop = yb + (mb.detailed ? Math.min(trimH + valance(z), dh * .34) : trimH + valance(z));
    const all: V3[] = [
      [hb, yb, z], [hwz - 0.02, yb + 0.02, z], [hwz, trimTop - 0.012, z], [hwz, trimTop, z], [hwz, yMid, z], [hwz * 0.985, Math.max(yMid + 0.05, ys - dh * 0.14), z],
      [hwz * 0.94, ys, z], [hwz * 0.6, yTop - crown * 0.25, z], [0, yTop, z],
    ];
    if (touring) {
      const hood = smooth(cab.ws0 - .08, cab.ws0 + .16, z) * (1 - smooth(nz - .16, nz, z));
      const fender = Math.max(...axleZs.map(axle => 1 - smooth(.24, .91, Math.abs(axle - z))));
      // The wheel opening clips a continuous stamped skin. Its cut does not lift
      // the door's pressed shoulder or introduce a crease at either end of an arch.
      const doorMid = Math.max(trimTop+.007,lerp(plan.ride,ys,.42));
      const doorShoulder = Math.max(doorMid+.012,ys-.105);
      all[3] = [bodyWidth(z,trimTop),trimTop,z];
      all[4] = [bodyWidth(z,doorMid),doorMid,z];
      all[5] = [bodyWidth(z,doorShoulder),doorShoulder,z];
      all[6] = [hwz * .923, ys + .019*fender, z];
      all[7] = [hwz * lerp(.62,.73,hood), yTop - crown*.21 + .036*hood, z];
    }
    const half = keep.map((k) => all[k]);
    const ring = [...half, ...half.slice(0, -1).reverse().map(([x, y, zz]) => [-x, y, zz] as V3)];
    rings.push(ring);
  }
  if (plan.split) {
    // two lofts sharing the ring at the split: the cab (front) in the car's paint, the body (rear) in its own colour
    const k = list.findIndex((z) => z === splitZ);
    const front = loftG(rings.slice(k), { tint: ringTint, closeLast: true, crease: 0.42 });
    const rear = loftG(rings.slice(0, k + 1), { tint: ringTint, closeFirst: true, crease: 0.42 });
    mb.add(front, [1, 1, 1], ZONE.PAINT, 1);
    if (plan.split.color !== undefined) mb.add(rear, plan.split.color, plan.split.zone ?? ZONE.PANEL, 0); else mb.add(rear, [1, 1, 1], ZONE.PAINT, 1);
  } else if (touring) addFormedHull(mb, rings, ringTint, cab.ws0, bodyWidth);
  else mb.add(loftG(rings, { tint: ringTint, closeFirst: true, closeLast: true, crease: .42 }), [1, 1, 1], ZONE.PAINT, 1);

  // wheel-arch flares: a dark plastic ribbon round the arch edge (close range, or any range for a flared truck)
  const archTrim = (side: number, zc: number) => {
    if (mb.detailed) {
      // Continuous stamped lip and an inner wheelhouse, including the shallow face over the tyre.
      const rings: V3[][] = [];
      const segments = touring ? 14 : archSteps;
      for (let i=0; i<=segments; i++) {
        const a=i*Math.PI/segments, dy=Math.sin(a), dz=Math.cos(a), y=r+dy*R, z=zc+dz*R;
        const hw=widthAt(z), lip=plan.flare ? .049 : .024;
        rings.push([[hw-.33,y,z],[hw+.006,y,z],[hw+.012,y+.011*dy,z+.011*dz],
          [hw+.003,y+lip*dy,z+lip*dz]]);
      }
      // The first edge faces down into the wheel well and the last rolls back into the fender.
      const liner = loftG(rings.reverse(), {closed:false, crease:.62});
      mb.add(side < 0 ? mirrorX(liner) : liner, 0x373b3d, ZONE.PLASTIC);
      return;
    }
    const n = mb.lod === 0 ? 10 : 6, pos: number[] = [];
    const wd = plan.flare ? 0.075 : 0.03, x = side * (widthAt(zc) + 0.008);
    const pts: number[][] = [];
    for (let k = 0; k <= n; k++) {
      const a = (k / n) * Math.PI, cz = Math.cos(a), cy = Math.sin(a);
      pts.push([zc + cz * (R + 0.003), r + cy * (R + 0.003), zc + cz * (R + wd), r + cy * (R + wd)]);
    }
    for (let k = 0; k < n; k++) {
      const a = pts[k], b = pts[k + 1];
      const p = (z: number, y: number): V3 => [x + (plan.flare ? side * 0.028 * (0.5 + 0.5 * Math.sin(((k + 0.5) / n) * Math.PI)) : 0), y, z];
      pos.push(...(side > 0 ? [...p(a[0], a[1]), ...p(b[0], b[1]), ...p(b[2], b[3]), ...p(a[0], a[1]), ...p(b[2], b[3]), ...p(a[2], a[3])]
        : [...p(a[0], a[1]), ...p(b[2], b[3]), ...p(b[0], b[1]), ...p(a[0], a[1]), ...p(a[2], a[3]), ...p(b[2], b[3])]));
    }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
    mb.add(g, 0x141516, ZONE.PLASTIC, 0);
  };
  if (plan.flare ? mb.lod <= 1 : close) for (const side of [1, -1]) for (const a of arches) archTrim(side, a.z);

  // wheels (an axle beyond the hull, under a bed or a body, sits at the full body width)
  for (const az of axleZs) for (const side of [1, -1]) {
    const inside = az > tz + 0.3 && az < nz - 0.3;
    const x = side * ((inside ? widthAt(az) : hwBase(az)) - w.tw / 2 - 0.035);
    addWheel(mb, x, r, az, w, az === frontAxle);
    if (w.dual && mb.lod < 2 && az !== frontAxle) addWheel(mb, x - side * (w.tw + 0.03), r, az, { ...w, style: w.style === 'mud' ? 'steel' : w.style }, false, true);
  }

  const beltTop = topAt((cab.ws0 + cab.bl) / 2), bHW = cab.beltHW;
  if (touring) addTouringCab(mb, cab, topAt);
  else addRegularCab(mb, cab, beltTop, topAt(cab.ws0), topAt(cab.bl));

  // ------------------------------------------------------------------------------------------------ front and rear
  const noseTop = topAt(nz), tailTop = topAt(tz);
  const bumpF = plan.bumperF ?? 'body', bumpR = plan.bumperR ?? 'body';
  const yLow = under(nz) + 0.02;
  const lf = plan.lampF ?? { y: noseTop - 0.1, w: 0.36, h: 0.1, x: widthAt(nz) - 0.3 };
  const lr = plan.lampR ?? { y: tailTop - 0.14, w: 0.5, h: 0.12, x: widthAt(tz) - 0.36 };
  mb.lamps.head.push([lf.x, lf.y, nz], [-lf.x, lf.y, nz]);
  mb.lamps.tail.push([lr.x, lr.y, tz], [-lr.x, lr.y, tz]);
  mb.lamps.reverse.push([lr.x - lr.w * 0.3, lr.y - 0.03, tz], [-(lr.x - lr.w * 0.3), lr.y - 0.03, tz]);
  mb.lamps.turnLeft.push([lf.x + lf.w * 0.35, lf.y - lf.h * 0.7, nz], [lr.x - lr.w * 0.3, lr.y + 0.02, tz]);
  mb.lamps.turnRight.push([-(lf.x + lf.w * 0.35), lf.y - lf.h * 0.7, nz], [-(lr.x - lr.w * 0.3), lr.y + 0.02, tz]);
  mb.lamps.nose = [nz, widthAt(nz) * 0.82]; mb.lamps.tailZ = tz; mb.lamps.height = lf.y;
  if (mb.lod === 2) {
    // far: just the four lamps as glowing chips
    for (const s of [1, -1]) {
      mb.add(planeG(lf.w, lf.h, s * lf.x, lf.y, nz + 0.003, -s * 0.32), 0xf4f0e2, ZONE.HEAD, 0);
      mb.add(planeG(lr.w, lr.h, s * lr.x, lr.y, tz - 0.003, s * 0.32, true), 0xc0121a, ZONE.TAIL, 0);
    }
    return { hw: widthAt, top: topAt, under, plan, L, W, H };
  }
  // bumper strip / chrome / bull bar
  const bumperBar = (kind: string, sign: number) => {
    if (touring) {
      addTouringBumper(mb, widthAt(sign > 0 ? nz : tz), yLow, sign > 0 ? nz : tz, sign, kind === 'chrome');
      return;
    }
    const hwz = widthAt(nz) * 0.93;
    if (kind === 'chrome') mb.add(boxG(hwz * 2, 0.11, 0.09, 0, yLow + 0.16, sign * (nz - 0.005)), 0xb9bec2, ZONE.CHROME, 0);
    else if (kind === 'black' || (kind === 'bull' && sign > 0)) mb.add(boxG(hwz * 1.98, 0.14, 0.1, 0, yLow + 0.12, sign * (nz - 0.01)), 0x141516, ZONE.PLASTIC, 0);
  };
  bumperBar(bumpF === 'bull' ? 'black' : bumpF, 1);
  bumperBar(bumpR, -1);
  if (bumpF === 'bull') {
    // push bar: two uprights and rails, in front of the grille
    const gx = widthAt(nz) * 0.5;
    for (const s of [-1, 1]) mb.add(boxG(0.06, 0.5, 0.06, s * gx, yLow + 0.4, nz + 0.1), 0x0e0f10, ZONE.STEEL, 0);
    mb.add(boxG(gx * 2 + 0.06, 0.06, 0.06, 0, yLow + 0.62, nz + 0.1), 0x0e0f10, ZONE.STEEL, 0);
    mb.add(boxG(gx * 2 + 0.06, 0.06, 0.06, 0, yLow + 0.22, nz + 0.1), 0x0e0f10, ZONE.STEEL, 0);
  }
  // grille
  const gh = plan.grille ?? 'slim';
  let grilleEdge = 0;
  if (gh !== 'none') {
    const gy0 = yLow + (bumpF === 'body' ? 0.14 : 0.27), gy1 = Math.max(gy0 + 0.12, noseTop - (gh === 'tall' ? 0.05 : 0.12));
    const gw = widthAt(nz) * (gh === 'wide' ? 0.86 : gh === 'tall' ? 0.62 : gh === 'vw' ? 0.34 : 0.56);
    grilleEdge = gw;
    const zz = nz + 0.004;
    if (touring) addTouringGrille(mb, gw, gy0, gy1, zz);
    else mb.add(quadG([-gw, gy0, zz], [gw, gy0, zz], [gw, gy1, zz], [-gw, gy1, zz], tileUv('grille')), 0x111213, ZONE.DECAL, 0);
    if (close && !touring) {
      mb.add(boxG(gw * 2 + 0.04, 0.03, 0.03, 0, gy1 + 0.015, zz), 0x9aa1a6, ZONE.CHROME, 0);
      mb.add(boxG(gw * 0.3, 0.05, 0.03, 0, (gy0 + gy1) / 2, zz + 0.005), 0xb9bec2, ZONE.CHROME, 0); // badge
    }
  }
  // lamps: boxes with a housing at close range, single lit quads farther out
  for (const s of [1, -1]) {
    const tilt = -s * 0.32;
    if (plan.roundLamps) {
      const rr = Math.max(0.09, lf.h * 0.6);
      mb.add(cylG(rr * 1.2, rr * 1.2, 0.05, mb.seg(12, 8), 'z', s * lf.x, lf.y, nz - 0.02), 0xb9bec2, ZONE.CHROME, 0);
      mb.add(cylG(rr, rr, 0.05, mb.seg(12, 8), 'z', s * lf.x, lf.y, nz - 0.005), 0xf4f0e2, ZONE.HEAD, 0);
      mb.add(planeG(lf.w * 0.4, lf.h * 0.45, s * (lf.x + lf.w * 0.7), lf.y - lf.h * 0.9, nz + 0.004), 0xffa317, ZONE.TURN, 0);
    } else if (mb.detailed) {
      // The face continues around the fender. Behind the light guide sit two reflector bowls
      // and separate projector lenses, so turning the lamps on leaves the black bezel readable.
      const inner=Math.max(lf.x-lf.w*.5, Math.min(grilleEdge+.012, widthAt(nz)-lf.w*.63));
      const outer=widthAt(nz)*.995, h=Math.min(lf.h+.018,.19), y=Math.min(lf.y, noseTop-.07);
      const lampPoint = (u:number, v:number, offset:number): V3 => {
        const wrap=Math.max(0,(u-.79)/.21), inset=.15*wrap;
        const x=u<.79 ? lerp(inner,outer,u/.79) : lerp(outer,widthAt(nz-inset)+.006,Math.sqrt(wrap));
        return [x+wrap*offset, y+(v-.5)*h*(1-.43*wrap)+.026*wrap, nz+.014-inset+offset*(1-wrap)];
      };
      const frontPanel = (u0:number,u1:number,v0:number,v1:number,offset:number,color:number,zone:number) => {
        const g=quadG(lampPoint(u0,v0,offset),lampPoint(u1,v0,offset),lampPoint(u1,v1,offset),lampPoint(u0,v1,offset));
        mb.add(s>0?g:mirrorX(g),color,zone);
      };
      for (const [u0,u1] of [[0,.79],[.79,.88],[.88,1]]) {
        frontPanel(u0,u1,0,1,0,0x30363c,ZONE.PANEL);
        frontPanel(u0,u1,.79,.92,.003,0xdfe9e8,ZONE.HEAD);
      }
      frontPanel(.79,.88,.30,.56,.005,0x985622,ZONE.TURN);
      frontPanel(.88,.96,.30,.56,.005,0xac6830,ZONE.TURN);
      for (const u of [.21,.54]) {
        const [x,py,z]=lampPoint(u,.43,.006), rr=Math.min(h*.32,(outer-inner)*.132);
        mb.add(cylG(rr,rr*.85,.009,12,'z',s*x,py,z),0x9ea5a8,ZONE.CAST_ALLOY);
        mb.add(sphereG(rr*.72,s*x,py,z+.006,1,.90,.32,12,6),0x97aab6,ZONE.HEAD);
      }
      // The rear lamp uses a dark red lens surrounding two lit blades. Signals keep
      // their own surface and the existing turn, reverse and brake controls.
      const rw=lr.w, rh=lr.h*.86, rx=s*Math.min(lr.x, widthAt(tz)*.96-rw*.5), rz=tz-.012;
      const ry=Math.min(lr.y,tailTop-.016-rh*.5);
      mb.add(planeG(rw+.018,rh+.018,rx,ry,rz,0,true),0x622330,ZONE.PANEL);
      for (const lift of [-.19,.26]) mb.add(planeG(rw*.89,rh*.20,rx,ry+rh*lift,rz-.004,0,true),0xbd2128,ZONE.TAIL);
      if (!lr.bar) {
        mb.add(planeG(rw*.41,rh*.13,rx+s*rw*.24,ry-rh*.02,rz-.005,0,true),0xca7e39,ZONE.TURN);
        mb.add(planeG(rw*.38,rh*.13,rx-s*rw*.25,ry-rh*.02,rz-.005,0,true),0xb6c1c3,ZONE.REVERSE);
      }
    } else if (close) {
      mb.add(boxG(lf.w + 0.03, lf.h + 0.03, 0.05, s * lf.x, lf.y, nz - 0.03, 0, tilt, 0), 0x0d0e0f, ZONE.PLASTIC, 0);
      mb.add(boxG(lf.w, lf.h, 0.03, s * lf.x, lf.y, nz - 0.005, 0, tilt, 0), 0xf4f0e2, ZONE.HEAD, 0);
      mb.add(boxG(lf.w * 0.46, lf.h * 0.5, 0.03, s * (lf.x + 0.03 * Math.sign(lf.x)), lf.y - lf.h * 0.15, nz + 0.001, 0, tilt, 0), 0xffffff, ZONE.HEAD, 0);
      mb.add(boxG(lf.w * 0.4, lf.h * 0.45, 0.03, s * (lf.x + lf.w * 0.35), lf.y - lf.h * 0.72, nz - 0.012, 0, tilt, 0), 0xffa317, ZONE.TURN, 0);
      mb.add(boxG(lr.w + 0.03, lr.h + 0.03, 0.05, s * lr.x, lr.y, tz + 0.03, 0, -tilt, 0), 0x0d0e0f, ZONE.PLASTIC, 0);
      mb.add(boxG(lr.w * (lr.bar ? 1.0 : 0.62), lr.h, 0.03, s * (lr.x + (lr.bar ? 0 : lr.w * 0.14)), lr.y, tz + 0.005, 0, -tilt, 0), 0xc0121a, ZONE.TAIL, 0);
      if (!lr.bar) {
        mb.add(boxG(lr.w * 0.22, lr.h * 0.5, 0.03, s * (lr.x - lr.w * 0.34), lr.y + lr.h * 0.2, tz + 0.008, 0, -tilt, 0), 0xffa317, ZONE.TURN, 0);
        mb.add(boxG(lr.w * 0.22, lr.h * 0.42, 0.03, s * (lr.x - lr.w * 0.34), lr.y - lr.h * 0.28, tz + 0.008, 0, -tilt, 0), 0xf3f3ef, ZONE.REVERSE, 0);
      }
    } else {
      mb.add(planeG(lf.w, lf.h, s * lf.x, lf.y, nz + 0.004, -s * 0.32), 0xf4f0e2, ZONE.HEAD, 0);
      mb.add(planeG(lf.w * 0.4, lf.h * 0.45, s * (lf.x + lf.w * 0.35), lf.y - lf.h * 0.72, nz + 0.006, -s * 0.32), 0xffa317, ZONE.TURN, 0);
      mb.add(planeG(lr.w * (lr.bar ? 1 : 0.62), lr.h, s * (lr.x + (lr.bar ? 0 : lr.w * 0.14)), lr.y, tz - 0.004, s * 0.32, true), 0xc0121a, ZONE.TAIL, 0);
      if (!lr.bar) {
        mb.add(planeG(lr.w * 0.22, lr.h * 0.5, s * (lr.x - lr.w * 0.34), lr.y + lr.h * 0.2, tz - 0.006, s * 0.32, true), 0xffa317, ZONE.TURN, 0);
        mb.add(planeG(lr.w * 0.22, lr.h * 0.42, s * (lr.x - lr.w * 0.34), lr.y - lr.h * 0.28, tz - 0.006, s * 0.32, true), 0xf3f3ef, ZONE.REVERSE, 0);
      }
    }
  }
  // plate (decal from the atlas) and rear detail (a cab-only hull has none: a bed or a body follows)
  const ph = plan.plateRear ?? Math.max(under(tz) + 0.3, tailTop - 0.33);
  if (!plan.noRear) mb.add(quadG([0.26, ph, tz - 0.004], [-0.26, ph, tz - 0.004], [-0.26, ph + 0.13, tz - 0.004], [0.26, ph + 0.13, tz - 0.004], tileUv('plate')), 0xffffff, ZONE.DECAL, 0);
  if (close) {
    if (!plan.noRear) mb.add(boxG(0.62, 0.02, 0.02, 0, ph + 0.15, tz - 0.005), 0x101112, ZONE.PLASTIC, 0);
    // front plate
    const plateY = touring ? yLow + .115 : ph;
    const plateZ = nz + (touring ? .055 : .014);
    mb.add(quadG([-0.26, plateY - 0.02, plateZ], [0.26, plateY - 0.02, plateZ], [0.26, plateY + 0.11, plateZ], [-0.26, plateY + 0.11, plateZ], tileUv('plate')), 0xffffff, ZONE.DECAL, 0);
  }
  // exhaust
  if ((plan.exhaust ?? 'single') !== 'none' && !plan.noRear) {
    const xs = plan.exhaust === 'dual' ? [-0.5, 0.5] : [widthAt(tz) * 0.62];
    for (const x of xs) mb.add(cylG(0.032, 0.032, 0.14, mb.seg(8, 5), 'z', x, under(tz) + 0.06, tz + 0.03), 0xa7adb2, ZONE.CHROME, 0);
  }
  // mirrors on stalks (one lump each at near range)
  const mir = plan.mirror ?? { y: beltTop + 0.13, z: cab.ws0 - 0.18 };
  if (touring) addTouringMirrors(mb, bHW, mir.y, mir.z);
  else for (const s of [1, -1]) {
    if (close) mb.add(boxG(0.14, 0.02, 0.05, s * (bHW + 0.06), mir.y - 0.05, mir.z), 0x121314, ZONE.PLASTIC, 0);
    mb.add(boxG(mir.big ? 0.05 : 0.075, mir.big ? 0.22 : 0.13, mir.big ? 0.17 : 0.15, s * (bHW + 0.13 + (mir.big ? 0.02 : 0)), mir.y, mir.z), 0xffffff, ZONE.PAINT, 0.9);
    if (close) {
      const mx = bHW + 0.13 + (mir.big ? 0.05 : 0.04) + 0.001;
      const face = quadG([mx, mir.y - 0.05, mir.z + 0.06], [mx, mir.y - 0.05, mir.z - 0.06], [mx, mir.y + 0.05, mir.z - 0.06], [mx, mir.y + 0.05, mir.z + 0.06]);
      mb.add(s > 0 ? face : mirrorX(face), 0x8fa0aa, ZONE.CHROME, 0);
    }
  }
  // doors: cut lines and handles
  if (mb.detailed) {
    const doors=plan.doors??[], yHi=beltTop-.029, yLo=under(0)+trimH+.038;
    // Intersect the two real loft triangles at a panel seam. The upper shoulder is
    // inset and the lower corner lifts above the rear wheel on many short bodies.
    const skin=(z:number,y:number) => {
      let j=0;
      while (j<list.length-2 && z>list[j+1]) j++;
      const t=clamp((z-list[j])/(list[j+1]-list[j]),0,1);
      const cross=(a:V3,b:V3) => [lerp(a[0],b[0],t),lerp(a[1],b[1],t)];
      let lo=cross(rings[j][0],rings[j+1][0]);
      for (let k=0;k<keep.length-1;k++) {
        const diag=cross(rings[j][k],rings[j+1][k+1]), hi=cross(rings[j][k+1],rings[j+1][k+1]);
        for (const end of [diag,hi]) {
          if (y<=end[1] && end[1]>lo[1]) return lerp(lo[0],end[0],clamp((y-lo[1])/(end[1]-lo[1]),0,1));
          lo=end;
        }
      }
      return widthAt(z)*.94;
    };
    for (const s of [1,-1]) {
      const reveals:number[]=[];
      const seam=(za:number,ya:number,zb:number,yb:number) => {
        const length=Math.hypot(zb-za,yb-ya);
        if(length<.001) return;
        const dz=(ya-yb)*.004/length, dy=(zb-za)*.004/length, n=Math.ceil(length/(touring ? .15 : .10));
        const p=(t:number,sign:number):V3 => {
          const z=lerp(za,zb,t)+sign*dz, y=lerp(ya,yb,t)+sign*dy;
          return [skin(z,y)+.0035,y,z];
        };
        for(let k=0;k<n;k++){
          const a=p(k/n,1), b=p((k+1)/n,1), c=p((k+1)/n,-1), d=p(k/n,-1);
          reveals.push(...a,...b,...c,...a,...c,...d);
        }
      };
      for (let i=0;i<doors.length;i++) {
        const z=doors[i], bottom=Math.max(yLo,under(z)+.05);
        seam(z,yHi,z,(yHi+bottom)*.5); seam(z,(yHi+bottom)*.5,z+.014,bottom);
        if (i===doors.length-1) break;
        const next=doors[i+1], yEnd=Math.max(yLo,under(next)+.05);
        if (bottom<yLo+.01 && yEnd<yLo+.01) seam(z+.014,bottom,next+.014,yEnd);
        if (plan.handles===false) continue;
        const hz=lerp(z,next,.80), hy=Math.min(yHi-.068,topAt(hz)-.09), hx=skin(hz,hy);
        mb.add(sphereG(1,s*(hx+.002),hy,hz,.013,.020,.093,8,3),0x45494b,ZONE.PLASTIC);
        mb.body(sphereG(1,s*(hx+.012),hy+.006,hz-.002,.018,.013,.077,8,3));
      }
      if (reveals.length) {
        const g=new THREE.BufferGeometry();
        g.setAttribute('position', new THREE.Float32BufferAttribute(reveals,3)); g.computeVertexNormals();
        mb.add(s>0?g:mirrorX(g),0x43474b,ZONE.DARK);
      }
    }
  } else if (close) {
    const doors = plan.doors ?? [];
    const yLo = under(0) + trimH + 0.05, yHi = beltTop - 0.03;
    for (const s of [1, -1]) {
      const x = s * (widthAt(0) + 0.003);
      for (const z of doors) mb.add(boxG(0.008, yHi - yLo, 0.014, x, (yLo + yHi) / 2, z), 0x0c0d0e, ZONE.PLASTIC, 0);
      if (doors.length > 1) mb.add(boxG(0.008, 0.012, doors[0] - doors[doors.length - 1], x, yLo, (doors[0] + doors[doors.length - 1]) / 2), 0x0c0d0e, ZONE.PLASTIC, 0);
      if (plan.handles !== false) for (let i = 0; i < doors.length - 1; i++) mb.add(boxG(0.014, 0.024, 0.13, x + s * 0.005, beltTop - 0.1, doors[i] - (doors[i] - doors[i + 1]) * 0.15), 0x1a1b1c, ZONE.CHROME, 0);
    }
  }
  if (plan.spoiler && plan.spoiler > 0 && !plan.noRear) {
    const y = tailTop + plan.spoiler;
    mb.add(boxG(widthAt(tz) * 1.6, 0.03, 0.22, 0, y, tz + 0.3), 0x1a1b1c, ZONE.PLASTIC, 0.6);
    for (const s of [1, -1]) mb.add(boxG(0.03, plan.spoiler, 0.14, s * widthAt(tz) * 0.6, y - plan.spoiler / 2, tz + 0.3), 0x1a1b1c, ZONE.PLASTIC, 0.6);
  }
  return { hw: widthAt, top: topAt, under, plan, L, W, H };
}

void extrudeG; void sphereG; void triG; void cylG;
