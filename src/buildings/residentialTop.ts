import { FAC } from './blocks';
import { S, type MB, type Mat } from './mesh';
import type { Plate } from './towerForm';

// Apartment rooflines follow the occupied floors below. Keep at least a lift
// and stair core on the narrow side of an infill building.
export function penthousePlate(p: Plate, kind: number): Plate {
  const w = p.x1 - p.x0, d = p.z1 - p.z0;
  const dx = Math.min(w - 3.2, w * [.29, .32, .21, .16, .34, .24][kind]);
  const dz = Math.min(d - 3.2, d * [.24, .15, .32, .36, .26, .16][kind]);
  const x = [.5, .94, .12, .5, .08, .5][kind], z = [.5, .15, .92, .83, .06, .5][kind];
  // Leave room for the steel edge return even on the narrow side.
  const left = Math.max(.23, Math.min(dx - .23, dx * x));
  const rear = Math.max(.23, Math.min(dz - .23, dz * z));
  return { x0: p.x0 + left, x1: p.x1 - (dx - left), z0: p.z0 + rear, z1: p.z1 - (dz - rear) };
}

// Inset the guard a little from the edge of the slab. Its inner return
// leans out to meet the top of the steel face with no open or buried ends.
export function roofRim(mb: MB, p: Plate, y: number, wall: Mat) {
  const a = p.x0 + .12, b = p.x1 - .12, c = p.z0 + .12, f = p.z1 - .12;
  const h = y + 1.05, t = .06, inside = S('metalPanel', 0xbcb7a9);
  mb.box(a, b, y, h, c, f, { side: wall, top: null });
  mb.poly([[a,h,f], [b,h,f], [b-t,y,f-t], [a+t,y,f-t]], inside);
  mb.poly([[b,h,f], [b,h,c], [b-t,y,c+t], [b-t,y,f-t]], inside);
  mb.poly([[b,h,c], [a,h,c], [a+t,y,c+t], [b-t,y,c+t]], inside);
  mb.poly([[a,h,c], [a,h,f], [a+t,y,f-t], [a+t,y,c+t]], inside);
}

/** Tapered metal roofs over old masonry lift houses, glazed access halls and
 * louvred rear walls on modern towers. Existing obstruction lights stay above. */
export function residentialTop(mb: MB, p: Plate, y: number, kind: number, phase: number, screened: boolean) {
  const brick = kind === 0 || kind === 4;
  const w = p.x1 - p.x0, d = p.z1 - p.z0;
  const width = w * [.61, .52, .72, .55, .68, .47][kind];
  const depth = d * [.56, .76, .51, .68, .59, .76][kind];
  const x = (p.x0 + p.x1) / 2 + (kind === 1 ? .12 : kind === 4 ? -.08 : 0) * w;
  const z = (p.z0 + p.z1) / 2;
  const a = x - width / 2, b = x + width / 2, c = z - depth / 2, f = z + depth / 2;
  const wall = S('metalPanel', brick ? 0xc7b797 : 0xbfc7cb);
  const vent = S('grille', 0xacaeac), lid = S('metalRoof', brick ? 0x90aca4 : 0x94a3af);
  const hall = { ...FAC.towerResi(undefined, 0xaec2ca), ph: phase % 4, floorPhase: phase % 4 };
  const pitched = brick || kind === 3;
  const h = y + (pitched ? 2.35 : 4);
  // The service roof is a continuous weatherproof deck under the plant.
  mb.box(p.x0 - .06, p.x1 + .06, y - .18, y, p.z0 - .06, p.z1 + .06,
    { side: wall, top: S('flatRoof', 0xb7b6b1), bottom: S('metal', 0x575851) });
  mb.box(a, b, y, h, c, f, { f: hall, b: vent, l: kind % 2 ? hall : wall,
    r: screened ? vent : wall, top: pitched ? null : lid });
  if (pitched) {
    const u = width * .21, v = depth * .24;
    mb.poly([[a,h,f], [b,h,f], [b-u,y+4,f-v], [a+u,y+4,f-v]], lid);
    mb.poly([[b,h,f], [b,h,c], [b-u,y+4,c+v], [b-u,y+4,f-v]], lid);
    mb.poly([[b,h,c], [a,h,c], [a+u,y+4,c+v], [b-u,y+4,c+v]], lid);
    mb.poly([[a,h,c], [a,h,f], [a+u,y+4,f-v], [a+u,y+4,c+v]], lid);
    mb.flat(a+u, b-u, c+v, f-v, y+4, wall);
  }
}

/** The top suite turns one glazed corner above the terraced roof. */
export function penthouseWalls(mb: MB, p: Plate, y0: number, y1: number, phase: number, kind: number) {
  const hall = { ...FAC.towerResi(undefined, kind === 4 ? 0xe0c4b0 : 0xc1cec9),
    floorPhase: phase % 4, ph: phase };
  const side = kind === 0 || kind === 4 ? FAC.brickLoft(phase) : FAC.loggia(phase);
  mb.box(p.x0, p.x1, y0, y1, p.z0, p.z1, { f: hall, b: side, l: side, r: hall, top: null });
}
