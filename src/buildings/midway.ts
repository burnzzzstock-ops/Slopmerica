// The roadside admissions court shares the landmark's atlas and building batch.
import { M, S, type Mat, type MB, type V3 } from './mesh';
import type { GenCtx } from './props';

/** Rolled sign casing with clipped corners; the face remains one continuous atlas tile. */
function cabinet(mb: MB, x: number, y: number, z: number, width: number, height: number,
  depth: number, bevel: number, caseMat: Mat, face: Mat) {
  const w = width / 2, h = height / 2;
  const outline = [[-w + bevel, -h], [w - bevel, -h], [w, -h + bevel], [w, h - bevel],
  [w - bevel, h], [-w + bevel, h], [-w, h - bevel], [-w, -h + bevel]];
  const front: V3[] = outline.map(([u, v]) => [x + u, y + v, z]);
  const rear: V3[] = outline.map(([u, v]) => [x + u, y + v, z - depth]);
  mb.poly(front, face);
  mb.poly([...rear].reverse(), caseMat);
  front.forEach((a, i) => {
    const j = (i + 1) % front.length;
    mb.quad(a, rear[i], rear[j], front[j], caseMat);
  });
}

function countyStar(mb: MB, x: number, y: number, z: number, radius: number) {
  const brass = S('plain', 0xe3aa5d), enamel = S('plain', 0xe9d49a);
  const points: V3[] = [];
  for (let i = 0; i < 16; i++) {
    const a = i * Math.PI / 8, r = i % 2 ? .19 : i % 4 ? .58 : 1;
    points.push([x + Math.cos(a) * radius * r, y + Math.sin(a) * radius * r, z]);
  }
  for (let i = 0; i < points.length; i++)
    mb.poly([[x, y, z + .12], points[i], points[(i + 1) % points.length]], i % 2 ? brass : enamel);
}

function fairBench(mb: MB, x: number, z: number) {
  const iron = S('plain', 0x405349), timber = S('wood', 0xb98956);
  for (const dx of [-.78, .78]) {
    mb.boxC(x + dx, z, .110, .49, .09, .37, iron);
    mb.boxC(x + dx, z - .18, .09, .09, .42, .50, iron);
  }
  for (const dz of [-.14, .02, .18]) mb.boxC(x, z + dz, 2.03, .14, .44, .067, timber);
  for (const y of [.66, .82]) mb.boxC(x, z - .18, 2.03, .063, y, .135, timber);
}

function pennants(mb: MB, from: V3, to: V3, count: number) {
  const fabric = [0xb35f48, 0xdcc99c, 0x547c72, 0xc69a51].map(tint => S('plain', tint));
  const point = (t: number): V3 => [from[0] + (to[0] - from[0]) * t,
  from[1] + (to[1] - from[1]) * t - .95 * 4 * t * (1 - t), from[2] + (to[2] - from[2]) * t];
  const cord = S('plain', 0x766d54);
  for (let i = 0; i < count; i++) {
    const a = point(i / count), b = point((i + 1) / count);
    mb.quad(a, b, [b[0], b[1] + .035, b[2]], [a[0], a[1] + .035, a[2]], cord);
    const l = point((i + .08) / count), r = point((i + .78) / count);
    const tip: V3 = [(l[0] + r[0]) * .5 + .05, (l[1] + r[1]) * .5 - .48, (l[2] + r[2]) * .5 + .13 * Math.sin(i * 2)];
    mb.poly([l, tip, r], fabric[i % 4]); mb.poly([r, tip, l], fabric[i % 4]);
  }
}

/** Folded canvas has a separate lit and shaded face, and a real scalloped edge. */
function awning(mb: MB, left: number, right: number, front: number) {
  const tomato = S('plain', 0xa7503e), canvas = S('plain', 0xdfcfaa);
  const back = front + .70, tip = front + 1.57, strips = 13;
  for (let i = 0; i < strips; i++) {
    const x0 = left + (right - left) * i / strips, x1 = left + (right - left) * (i + 1) / strips;
    const material = i % 2 ? canvas : tomato;
    mb.quad([x0, 2.85, tip], [x1, 2.85, tip], [x1, 3.18, back], [x0, 3.18, back], material);
    mb.poly([[x0, 2.85, tip], [x0, 2.72, tip], [x0 + .07, 2.66, tip], [x1 - .07, 2.66, tip], [x1, 2.72, tip], [x1, 2.85, tip]], material);
  }
}

export function midwayCourt(g: GenCtx, left: number, right: number, split: number, front: number) {
  const { mb } = g;
  const cream = S('plain', 0xddc9a9), dark = S('metal', 0x416861), tin = S('metal', 0xa4ada0);
  const red = S('plain', 0xa84e3f), stone = M('concrete', 3, 1, 0xbcaa91);
  const brick = M('brickTan', 2.8, 1.3, 0xc7a687), decking = M('concretePad', 3.2, 2.7, 0xcdbda1);
  // Stamped county seal fixed to the roadside face of the exhibition float.
  const seal: V3[] = [];
  for (let i = 0; i < 32; i++) {
    const a = i * Math.PI / 16;
    seal.push([-1.92 + Math.cos(a) * 3.15, 5.56 + Math.sin(a) * 3.15, .596]);
  }
  mb.poly(seal, S('lm:countySeal'));
  // Permanent eye hooks tie the bunting to the ticket blade and the fair tower.
  pennants(mb, [-14.15, 6.43, 11.82], [6.3, 8.65, 1.72], 19);
  // The raised display is approached from the side of the roadside marquee.
  for (let i = 0; i < 8; i++) {
    const z = 6.72 - i * .34;
    mb.box(-7.84, -4.92, .055, .26 + i * .19, z - .36, z, { side: stone, top: decking });
  }
  // Under the ticket window: enamel kickplate, ventilated panels, beaded reveals.
  mb.panelZ((left + split) / 2, front + .016, split - left - .16, .13, .85, dark);
  for (let x = left + .16; x < split - .09; x += .17)mb.boxC(x, front + .025, .018, .025, .14, .70, tin);
  mb.box(left - .10, right + .10, .055, .14, front - 3.10, front + .13, stone);
  mb.panelZ((left + split) / 2, front - .625, split - left - .06, 1.07, 2.75, S('lm:countyRoom'));
  for (const x of [left + .015, split, right - .015]) {
    mb.boxC(x, front + .012, .09, .10, .12, 2.65, cream);
    mb.boxC(x, front + .054, .031, .05, .22, 2.47, tin);
  }
  mb.box(left - .24, right + .24, 3.40, 3.54, front - 3.17, front + .84, { side: tin, top: dark });
  mb.box(left - .18, right + .18, 3.52, 3.60, front - 3.1, front + .79, { side: cream, top: dark });
  awning(mb, left - .18, right + .18, front);
  // A tall ticket blade stands independently above the booth's cornice.
  const fx = left + .75;
  for (const dx of [-.26, .26]) mb.boxC(fx + dx, front - .34, .09, .15, 3.5, 1.05, dark);
  cabinet(mb, fx, 5.65, front + .12, 1.08, 3.65, .30, .14, cream, red);
  cabinet(mb, fx, 5.67, front + .16, .94, 3.43, .08, .09, red, S('lm:ticketFin'));
  countyStar(mb, fx + .19, 7.53, front + .20, .74);

  // An open row of stone piers gives views through the sign to the fairground.
  const signX = 2.78, signZ = 10.35;
  for (const x of [-5.92, 1.1, 10.83]) {
    mb.boxC(x, 9.93, 1.22, 1.28, .06, .19, stone);
    mb.boxC(x, 9.93, .85, .88, .24, .80, brick);
    mb.boxC(x, 9.93, 1.01, 1.04, 1.03, .14, cream);
    // Flared saddles and collars tie the marquee to the masonry in silhouette.
    mb.boxC(x, 9.93, .65, .65, 1.16, .11, tin);
    mb.boxC(x, 9.93, .43, .50, 1.26, .47, dark);
    mb.boxC(x, 9.98, .89, .61, 1.54, .14, red);
  }
  mb.boxC(signX, 9.99, 19.96, .52, 1.60, .13, tin);
  cabinet(mb, signX, 3.09, signZ, 20.9, 2.89, .66, .37, dark, cream);
  cabinet(mb, signX, 3.09, signZ + .055, 20.64, 2.65, .10, .30, red, red);
  cabinet(mb, signX, 3.09, signZ + .095, 20.41, 2.47, .11, .23, tin, S('lm:cannonSign'));
  // Separate raised nameplate gives the site an identity across the road.
  cabinet(mb, signX + .38, 4.74, signZ - .04, 6.85, 1.13, .34, .39, cream, cream);
  cabinet(mb, signX + .38, 4.74, signZ + .005, 6.65, .99, .10, .34, red, S('lm:countyMidway'));
  for (const side of [-1, 1]) {
    const x = signX + .38 + side * 4.00;
    mb.boxC(x, signZ - .12, 1.63, .14, 4.55, .13, tin);
    mb.boxC(x - side * .16, signZ - .12, 1.30, .14, 4.77, .10, cream);
  }
  // Pavement insets define a pedestrian approach at the sides and seating court.
  for (const x of [-8.30, -5.25, 9.70, 12.75])
    mb.flat(x - .075, x + .075, 4.85, 15.78, .070, S('plain', 0xa88f76));
  for (const z of [13.78, 14.04])
    mb.flat(-8.32, 14.42, z, z + .085, .072, S('plain', 0x968573));
  for (const x of [-2.15, 6.65]) fairBench(mb, x, 11.65);
  // Two terminating street planters: masonry coping, exposed mulch and planted blades.
  for (const x of [-6.40, 12.28]) {
    const z = 11.97;
    mb.boxC(x, z, 1.90, .91, .06, .33, brick);
    mb.boxC(x, z, 1.99, .99, .38, .085, cream);
    mb.flat(x - .88, x + .88, z - .37, z + .37, .47, S('dirt', 0x776b51));
    for (let i = 0; i < 11; i++) {
      const cx = x - .70 + (i % 6) * .27, cz = z + (i < 6 ? .13 : -.12);
      for (let j = 0; j < 3; j++) {
        const a = i * 2.46 + j * 2.1, lx = Math.cos(a) * .13, lz = Math.sin(a) * .13;
        const blade = S('plain', [0x70844b, 0x87935a, 0x9c9e64][(i + j) % 3]);
        const a0: V3 = [cx - lz * .38, .475, cz + lx * .38], b0: V3 = [cx + lz * .38, .475, cz - lx * .38];
        const tip: V3 = [cx + lx, .61 + .14 * ((i + j) % 3), cz + lz];
        mb.poly([a0, b0, tip], blade); mb.poly([tip, b0, a0], blade);
      }
    }
  }
}

/** An ornamental county-fair canopy and faded valance above the existing display. */
export function midwayCanopy(mb: MB, x: number, z: number, top: number) {
  const edge = S('plain', 0xd5c19c), red = S('metal', 0xb85742), green = S('metal', 0x477c73);
  // County lift. The full-height enclosure meets the observation room and
  // its paired vertical fins pick up the sunlight even from the street.
  const shaft = M('metalPanel', 2.3, 3.45, 0x738078);
  mb.boxC(x, z, 2.21, 2.2, 0, top - 2.62, { side: shaft, top: null });
  for (const dx of [-1, 1]) {
    mb.boxC(x + dx * .91, z + 1.24, .14, .41, 1.52, top - 4.18, edge);
    mb.boxC(x + dx * .70, z + 1.28, .12, .46, 2.62, top - 5.29, green);
  }
  cabinet(mb, x, top - 5.63, z + 1.57, 1.49, 5.37, .43, .17, green, S('lm:oneWay'));
  mb.boxC(x, z, 3.01, 3.01, top - 2.88, .20, { side: red, bottom: green });
  // A glazed belvedere with an opaque waist, real reveal and mullions.
  mb.boxC(x, z, 2.90, 2.90, top - 2.70, .63, { side: green, top: edge });
  mb.boxC(x, z, 2.98, 2.98, top - 2.15, .15, { side: edge, top: green });
  for (let side = 0; side < 4; side++) {
    mb.push().translate(x, 0, z).rotY(side * Math.PI / 2);
    mb.panelZ(0, 1.31, 2.57, top - 2.00, top + .27, S('glassA', 0xb8cfc3));
    for (const dx of [-1.32, -.45, .45, 1.32]) mb.boxC(dx, 1.34, .073, .09, top - 2.01, 2.30, edge);
    mb.boxC(0, 1.34, 2.69, .10, top - .35, .074, edge);
    // The scallops cast a short shadow below the cornice.
    for (let i = 0; i < 7; i++) {
      const left = -1.61 + i * .46;
      mb.poly([[left, top + .29, 1.66], [left + .045, top + .10, 1.66], [left + .23, top + .025, 1.66],
      [left + .415, top + .10, 1.66], [left + .46, top + .29, 1.66]], i % 2 ? red : edge);
    }
    mb.pop();
  }
  mb.boxC(x, z, 3.48, 3.48, top + .26, .32, { side: green, top: edge, bottom: edge });
  const e = 1.85, y = top + .56, peak: V3 = [x, y + 1.37, z];
  const rim: V3[] = [[x - e, y, z + e], [x + e, y, z + e], [x + e, y, z - e], [x - e, y, z - e]];
  for (let i = 0; i < 4; i++) {
    const a = rim[i], b = rim[(i + 1) % 4], mid: V3 = [(a[0] + b[0]) / 2, y, (a[2] + b[2]) / 2];
    mb.poly([a, mid, peak], i % 2 ? red : green); mb.poly([mid, b, peak], edge);
  }
}
