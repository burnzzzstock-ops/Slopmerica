import { WATER } from '../config';

// Local coordinates are measured from the centre of the fence. The skip
// sits crosswise in the lot, with two skids on the actual drawn terrain.
export const SETBACK = 2.85;
interface Bed { y: number; sx: number; sz: number }
type Box = (u: number, y: number, v: number, w: number, h: number, d: number, color: number,
  rise: number, pitch: number) => void;

export function fitContainer(sample: (u: number, v: number) => number): Bed | undefined {
  const y = sample(0, -SETBACK);
  const sx = (sample(2, -SETBACK) - sample(-2, -SETBACK)) / 4;
  const sz = (sample(0, 1-SETBACK) - sample(0, -1-SETBACK)) / 2;
  if (Math.hypot(sx, sz) > .16) return;
  // A ridge or a cutting can pass through the middle between level ends.
  for (let i = -2; i <= 2; i++) for (const z of [-1, -.68, .68, 1]) {
    const h = sample(i, z - SETBACK);
    if (h < WATER + .2 || Math.abs(h - y - i*sx - z*sz) > .105) return;
  }
  return { y, sx, sz };
}

export function loadContainer({ y, sx, sz }: Bed, baggage: boolean, box: Box) {
  const steel = baggage ? 0x315e67 : 0x904622, rim = baggage ? 0x4a777a : 0xb46738;
  const add = (u: number, h: number, v: number, w: number, height: number, d: number, color: number) =>
    box(u, y + sx*u + sz*v + h, v - SETBACK, w, height, d, color, sx*w, sz*d);
  for (const side of [-1, 1]) {
    add(0, .023, side*.68, 4, .31, .16, 0x383533);
    add(0, .86, side*.918, 4.2, 1.32, .064, 0x39302b);
    add(0, 1.53, side*.942, 4.32, .113, .14, rim);
    add(0, .213, side*.938, 4.28, .122, .146, steel);
    for (const u of [-1.88, -1.08, 1.08, 1.88]) {
      add(u, .866, side*.986, .095, 1.236, .088, steel);
    }
    add(side*2.07, .86, 0, .077, 1.33, 1.8, steel);
    add(side*2.09, 1.53, 0, .14, .113, 1.82, rim);
    for (const v of [-.75, .75]) {
      add(side*2.131, .86, v, .074, 1.31, .095, rim);
      for (const h of [.42, 1.28]) add(side*2.16, h, v, .095, .14, .175, 0x58473a);
    }
  }
  add(0, .216, 0, 4.18, .135, 1.87, 0x453c33);
  // The load is sunk into a dark mass. Keep protruding pieces inside the
  // end plates, and keep each carry handle seated on its case.
  add(0, .775, 0, 4.08, 1.02, 1.79, 0x413730);
  if (baggage) {
    const bags = [0x6a728a, 0xc46846, 0x507182, 0xd2ad63, 0x943539];
    for (let i = 0; i < bags.length; i++) {
      const u = (i - 2) * .74, v = [.1, .46, -.215, .35, -.14][i], top = [1.63, 1.85, 1.65, 1.76, 1.54][i];
      add(u, top - .31, v, .63, .62, .35, bags[i]);
      for (const dx of [-.2, .2]) add(u + dx, top - .31, v, .039, .63, .36, 0x272424);
      for (const dx of [-.085, .085]) add(u + dx, top + .034, v, .023, .07, .034, 0x25211f);
      add(u, top + .073, v, .185, .028, .034, 0x38322e);
      if (i % 2) {
        add(u, top - .055, v + .178, .084, .1, .018, 0xb49c69);
        add(u + .2, top - .094, v + .191, .082, .16, .008, 0xeee1ca);
        add(u + .2, top - .135, v + .197, .081, .025, .007, 0xa93926);
      }
    }
  } else {
    for (let i = 0; i < 8; i++) {
      const len = 3.84 - (i % 3) * .42;
      const u = (i%3)*.14, v = i*.216 - .765;
      box(u, y + sx*u + sz*v + 1.35 + (i%3)*.055, v - SETBACK,
        len, .21, .192, i%2 ? 0xb68052 : 0x8a6849, sx*len + (i%2 ? -.49 : .29), sz*.192);
    }
  }
}
