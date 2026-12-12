import { S, type MB } from './mesh';
import type { Plate } from './towerForm';
import { neonBlade } from './blocks';
import type { GenCtx } from './props';

/** Roof screen and return walls around the plant. A single continuous face
 * per side makes room in the mesh budget for fins on the floors below. */
export function marketTop(mb: MB, p: Plate, y: number, top: number, kind: number) {
  const {x0,x1,z0,z1} = p;
  const screen = S('grille', 0x879497), lining = S('plain',0x434649);
  const stone = S('plain', [0xc9c0b0,0x867162,0x55686e,0xb9b1a6,0x936348,0x464443][kind]);
  const h = top + 1, t = .22;
  mb.flat(x0,x1,z0,z1,top+.02,S('gravelRoof',0xadb1ac));
  for (const front of [true,false]) {
    mb.box(x0,x1,top,h,front ? z1-t : z0,front ? z1 : z0+t,
      { f: front ? screen : lining, b: front ? lining : screen, l: stone, r: stone, top: stone });
    mb.box(front ? x1-t : x0,front ? x1 : x0+t,top,h,z0+t,z1-t,
      { l: front ? lining : screen, r: front ? screen : lining, top: stone });
  }
  // Alternating projecting piers, a dark metal return, or a pair of deep
  // ribs. Stay clear of the roof sign and terminate at the terrace slab.
  const fin = Math.min(.26,(x1-x0)*.045);
  const count = kind%3 === 0 ? 3 : 2;
  for (let i=0;i<count;i++) {
    const p = kind%3 === 1 ? .12 + i*.15 : .11 + .78*i/(count-1);
    const x = x0+(x1-x0)*(kind===4 ? 1-p : p);
    mb.box(x-fin,x+fin,y,top,z1,z1+.32, { f:stone,l:lining,r:lining,top:stone });
  }
  if (kind%3 === 2) {
    const d = (z1-z0)*.21;
    for (const east of [true,false]) {
      mb.box(east ? x1 : x0-.24,east ? x1+.24 : x0,y,top,z0,z0+d,
        { f:lining,b:lining,l:east ? null : stone,r:east ? stone : null,top:stone });
    }
  }
}

const tubes = ['neonPink','neonCyan','neonLime','neonRed'];

/** Keep blade signs on the wall, out of the big screen and one another's
 * way. Each still uses four model draws so rooftop equipment stays put. */
export function tenantSigns(g: GenCtx, shaft: Plate, bottom: number, top: number, screen: number) {
  const available = tubes.slice(), free = shaft.x1 - shaft.x0 - screen;
  const n = screen > 0 ? 4 : 2;
  const columns = n === 4 && (free < 9 || top-bottom > 32) ? 2 : n;
  const col = free/columns, row = (top-bottom)*columns/n;
  for (let k=0;k<n;k++) {
    const x = shaft.x0 + col * (k%columns + .26 + .48*g.rng.float());
    const offset = g.rng.float();
    const height = Math.min(row-.8,8+6*g.rng.float());
    const y = bottom + Math.floor(k/columns)*row + .4 + (row-height-.8)*offset;
    const tile = available.splice(g.rng.int(0,available.length-1),1)[0];
    neonBlade(g,x,y,shaft.z1,height,tile);
  }
}
