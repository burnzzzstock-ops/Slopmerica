import type { BufferGeometry } from 'three';
import { CELL } from '../config';
import { T } from './atlas';
import { col, Kit } from './kit';

const concrete = col(0xa7a399), timber = col(0xb79972), steel = col(0x66706d);
const ochre = col(0xd9a34f), green = col(0x638b83), red = col(0xb95b45), dark = col(0x3c4544);

/** Ground fittings stay within the cleared lot, including the public-side end of the scaffold. */
export function generateConstruction(widthCells: number, depthCells: number, height: number, seed: number, coarse = false) {
  const k = new Kit(), width = widthCells * CELL, depth = depthCells * CELL;
  const x0 = -width / 2 + .55, x1 = width / 2 - .55, z = depth / 2 - 1.35;
  const front = Math.min(x1 - x0 - .65, 12.6), bays = Math.max(2, Math.round(front / 2.25));
  const scaffoldH = height >= 14 ? 4.5 : 2.3;
  const safe = Math.round(seed) % 2 ? ochre : red;
  const halfW = width / 2 - .5, halfD = depth / 2 - .5;
  k.slab(-halfW, -halfD, halfW, halfD, .06, T.CONCRETE, col(0x988a76));
  if (coarse) {
    for (const x of [x0, x0+front/2, x0+front]) k.box(x, z+.4, .16, .59, .06, scaffoldH, T.METAL, steel);
    k.box(x0+front/2, z+.4, front+.15, .97, scaffoldH-.20, scaffoldH+.12, T.WOOD, timber);
    if (depthCells >= 2) k.box(x0+.94, -depth/2+2, 1.78, 3.22, .06, 2.16, T.METAL, col(0x898d80));
    return k.build();
  }
  // The upper walk is supported every bay. Toe boards, guardrails and cross-braces share
  // those posts, so the structure still makes sense when the final walls rise behind it.
  for (let i = 0; i <= bays; i++) {
    const x = x0 + front * i / bays;
    for (const dz of [0,.79]) {
      k.box(x,z + dz,.29,.29,0,.10,T.WOOD,timber);
      k.box(x,z + dz,.08,.08,.08,scaffoldH + .92,T.METAL,steel);
    }
    if (i < bays && i % 2 === 0) {
      const next = x0 + front * (i+1) / bays;
      k.tube([x,.17,z+.78],[next,scaffoldH,z+.78],.045,3,steel);
      k.tube([next,.17,z+.78],[x,scaffoldH,z+.78],.045,3,steel);
    }
  }
  for (let y = 2.3; y < scaffoldH + .04; y += 2.2) {
    const cx = x0 + front/2;
    k.box(cx,z+.4,front+.15,.97,y-.13,y,T.WOOD,timber);
    k.box(cx,z+.8,front+.11,.065,y,y+.20,T.SOLID,safe);
    for (const rail of [.47,.89]) k.box(cx,z+.79,front,.065,y+rail,y+rail+.065,T.METAL,steel);
  }
  // Keep the delivery gate clear of the street and the narrow scaffold walk.
  const stockX = x1 - 1.34, stockZ = -depth/2 + 1.23;
  k.box(stockX,stockZ,2.1,.92,0,.17,T.WOOD,timber);
  k.box(stockX,stockZ,1.92,.77,.17,.66,T.WOOD,timber);
  for (const s of [-.63,.63]) k.box(stockX+s,stockZ,.055,.80,.17,.68,T.METAL,dark);
  const barrierZ = Math.min(z - 1.6, stockZ + 3.9);
  for (const dz of [-.7, .7]) {
    k.box(x1-.22, barrierZ+dz, .44, .30, .05, .20, T.CONCRETE, concrete);
    k.box(x1-.22, barrierZ+dz, .09, .10, .19, 1.1, T.METAL, dark);
  }
  k.box(x1-.22, barrierZ, .12, 1.72, .60, .93, T.SOLID, safe);
  for (const dz of [-.49, .20]) k.box(x1-.22, barrierZ+dz, .13, .23, .60, .93, T.SOLID, col(0xdcd5bd));
  if (depthCells >= 2) {
    const side = x0+.94, rear = -depth/2+2;
    k.box(side,rear,1.74,3.2,0,.2,T.CONCRETE,concrete);
    k.box(side,rear,1.62,3.05,.2,2.01,T.METAL,col(0x898d80));
    k.box(side,rear,1.78,3.22,2.01,2.16,T.METAL,steel);
    k.box(side,rear+1.54,.77,.05,.32,1.87,T.SOLID,dark);
    k.box(side+.84,rear-.3,.055,1.3,.99,1.65,T.CAR_GLASS,col(0x758b90));
    k.box(side+.84,rear-.3,.058,1.38,1.65,1.72,T.SOLID,timber);
  }
  return k.build();
}

/** The lifting deck moves as one rigid unit. The far model has an unbroken mast and jib. */
export function liftingDeck(reach: number, luffing: boolean, coarse: boolean) {
  const k = new Kit(), paint = luffing ? ochre : green;
  const mastH = luffing ? 5.9 : 7.8, px = -.55, pz = -.30;
  const tail = -Math.min(reach*.33,3.3), tip = reach, rise = luffing ? reach*.67 : .15;
  const hinge = mastH+.20, tipY = hinge+rise, side = .43;
  const deckWidth = Math.max(3.1, reach * .43);
  const deckDepth = deckWidth * .83;
  k.box(0, 0, deckWidth, deckDepth, -.19, .22, T.CONCRETE, concrete, T.CONCRETE);
  k.box(px,pz,1.23,1.23,.18,.65,T.METAL,dark);
  if (coarse) {
    k.box(px,pz,.72,.72,.65,mastH,T.SOLID,paint);
    k.tube([px+tail,hinge,pz],[px,hinge,pz],.30,4,paint);
    k.tube([px,hinge,pz],[px+tip,tipY,pz],.29,4,paint);
  } else {
    // Three joined chords support the slewing platform; the compact mast climbs on the core.
    const feet = [[-side,-side],[side,-side],[0,side]] as const;
    for (let i=0;i<feet.length;i++) {
      const [ax,az]=feet[i],[bx,bz]=feet[(i+1)%feet.length];
      k.box(px+ax,pz+az,.14,.14,.62,mastH,T.METAL,paint);
      for (let j=0;j<4;j++) {
        const a=.64+(mastH-.64)*j/4,b=.64+(mastH-.64)*(j+1)/4;
        k.tube([px+(j%2?bx:ax),a,pz+(j%2?bz:az)],[px+(j%2?ax:bx),b,pz+(j%2?az:bz)],.066,3,paint);
      }
    }
    // A triangular jib with a tapering top chord, diagonals and an attached trolley.
    const boom = (x:number) => hinge+rise*x/reach;
    for(const dz of [-.32,.32]) k.tube([px,hinge,pz+dz],[px+tip,tipY,pz+dz],.115,4,paint);
    k.tube([px,hinge+.84,pz],[px+tip,tipY+.19,pz],.115,4,paint);
    const panels = Math.max(3,Math.ceil(reach/2.2));
    for(let j=0;j<panels;j++){
      const a=reach*j/panels,b=reach*(j+1)/panels;
      const top=boom(a)+.84-.65*a/reach;
      for(const dz of [-.32,.32]) k.tube([px+a,top,pz],[px+b,boom(b),pz+dz],.055,3,paint);
    }
    k.box(px+tail/2,pz,-tail,.63,hinge-.11,hinge+.22,T.METAL,paint);
    k.tube([px+tail,hinge+.08,pz],[px,mastH+1.54,pz],.10,4,paint);
    k.tube([px,mastH+1.54,pz],[px+tip*.62,boom(tip*.62)+.44,pz],.055,3,steel);
    const trolley = tip*.58, cable = boom(trolley);
    k.box(px+trolley,pz,.55,.73,cable-.23,cable+.07,T.METAL,dark);
    k.tube([px+trolley,cable-.19,pz],[px+trolley,2.7,pz],.043,4,steel);
    k.box(px+trolley,pz,.36,.26,2.39,2.73,T.METAL,ochre);
    // Formwork, starter bars and a temporary edge rail share a single working deck.
    for (const x of [-deckWidth*.34, deckWidth*.34]) {
      const z = deckDepth*.32;
      k.box(x, z, .39, .46, .22, 1.45, T.WOOD, timber, T.CONCRETE);
      for (const dx of [-.12, .12]) k.box(x+dx, z, .055, .055, 1.42, 2.04, T.METAL, red);
    }
    const railZ = -deckDepth*.45;
    for (const x of [-deckWidth*.45, 0, deckWidth*.45]) k.box(x, railZ, .07, .07, .22, 1.26, T.METAL, steel);
    for (const y of [.72,1.14]) k.box(0, railZ, deckWidth*.92, .08, y, y+.1, T.WOOD, timber, T.WOOD);
  }
  k.box(px,pz,1.43,1.48,mastH-.22,hinge+.10,T.METAL,steel);
  k.box(px+tail+.52,pz,1.16,1.1,hinge-.76,hinge+.22,T.CONCRETE,concrete);
  k.box(px+.35,pz+.73,.99,.72,mastH-.84,hinge+.01,T.CAR_GLASS,col(0x82989e));
  return k.build();
}

/** Local X/Z scale to the walls at the cut. All vertical dimensions stay in metres. */
export function formingFloor(coarse: boolean) {
  const k = new Kit();
  k.box(0, 0, 1, 1, -.28, -.08, T.CONCRETE, concrete, T.CONCRETE);
  // On opposite corners, gang forms and starter columns show the next pour.
  for (const sign of [-1, 1]) {
    const x = sign * .32, z = sign * .31;
    k.box(x, z, .052, .055, -.08, 1.5, T.CONCRETE, concrete, T.CONCRETE);
    if (coarse) continue;
    k.box(x, z + .025, .11, .015, -.06, 1.65, T.WOOD, timber, T.WOOD);
    for (const dx of [-.016, .016]) k.box(x + dx, z, .005, .006, 1.47, 2.26, T.METAL, red);
  }
  if (!coarse) {
    // Plywood and toe boards sit on the outer fascia. The linked rails have their own posts.
    for (const z of [-.49, .49]) {
      k.box(0, z, .76, .014, -.27, .17, T.WOOD, timber, T.WOOD);
      for (const x of [-.37, 0, .37]) k.box(x, z, .009, .012, .12, 1.08, T.METAL, steel);
      for (const y of [.54, 1]) k.box(0, z, .75, .012, y, y + .07, T.METAL, steel);
    }
  }
  return k.build();
}

type Wall = { x0: number; x1: number; z0: number; z1: number; y0: number; y1: number };
const towerWalls = new WeakMap<BufferGeometry, Wall[][]>();
/** Find the actual structural walls near each working floor. Antennas and thin props
 * cannot become crane foundations. The source geometry is shared by all equal lots. */
export function workingFloor(geometry: BufferGeometry, cut: number) {
  let bands = towerWalls.get(geometry);
  if (!bands) {
    bands = [];
    const p = geometry.getAttribute('position'), index = geometry.index;
    const count = index?.count ?? p.count;
    for (let i = 0; i < count; i += 3) {
      const a = index?.getX(i) ?? i, b = index?.getX(i+1) ?? i+1, c = index?.getX(i+2) ?? i+2;
      const x0 = Math.min(p.getX(a), p.getX(b), p.getX(c)), x1 = Math.max(p.getX(a), p.getX(b), p.getX(c));
      const z0 = Math.min(p.getZ(a), p.getZ(b), p.getZ(c)), z1 = Math.max(p.getZ(a), p.getZ(b), p.getZ(c));
      const y0 = Math.min(p.getY(a), p.getY(b), p.getY(c)), y1 = Math.max(p.getY(a), p.getY(b), p.getY(c));
      if (y1-y0 < .7 || Math.max(x1-x0, z1-z0) < 1.8) continue;
      const wall = { x0, x1, z0, z1, y0, y1 };
      for (let band = Math.max(0, Math.floor(y0/3.4)); band <= Math.floor(y1/3.4); band++) {
        (bands[band] ??= []).push(wall);
      }
    }
    towerWalls.set(geometry, bands);
  }
  for (let i = Math.min(bands.length-1, Math.floor(cut/3.4)); i >= 0; i--) {
    const walls = bands[i];
    if (!walls?.length) continue;
    // Land on a real roof if a narrow parapet or antenna is still growing above it.
    let top = -Infinity;
    for (const w of walls) if (w.y0 <= cut) top = Math.max(top, Math.min(w.y1, cut));
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (const w of walls) {
      if (w.y0 > top || w.y1 < top-.01) continue;
      x0 = Math.min(x0, w.x0); x1 = Math.max(x1, w.x1);
      z0 = Math.min(z0, w.z0); z1 = Math.max(z1, w.z1);
    }
    if (x1-x0 >= 2.7 && z1-z0 >= 2.3) return { x: (x0+x1)/2, z: (z0+z1)/2, y: top, width: x1-x0, depth: z1-z0 };
  }
  return { x: 0, z: 0, y: 0, width: 3, depth: 3 };
}
