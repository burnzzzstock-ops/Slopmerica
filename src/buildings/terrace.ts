import { Matrix4 } from 'three';
import { HM_STEP } from '../config';
import type { RoadNetwork } from '../roads/network';
import { ROAD_TYPES } from '../roads/roadTypes';
import type { Bld } from '../sim/buildings';
import { M, MB, S } from './mesh';
import { sidewalkAt } from './shopFrontage';

const TREAD = .305, RISE = .17, REST = .95, LANDING = 1.32;
const topX = (half: number) => Math.min(half - LANDING - .6, half * .25);
const run = (n: number) => (n - 1) * TREAD + (n > 12 ? REST : 0);

type Site = Pick<Bld, 'x'|'y'|'z'|'yaw'|'hw'|'hd'|'seg'>;
/** A later uphill neighbor can refill the lower shop during grading.
 * Stop that fill at the shop floor. The street cuts, if any, are deeper. */
export function clearShopFloor(net: RoadNetwork, b: Site, cuts = new Map<number, number>()) {
  const sn = Math.sin(b.yaw), cs = Math.cos(b.yaw);
  const r = Math.hypot(b.hw,b.hd)+.6;
  net.terrain.forEachIn(b.x-r,b.z-r,b.x+r,b.z+r,(_i,_j,x,z,id) => {
    const dx = x-b.x, dz = z-b.z;
    if (Math.abs(cs*dx-sn*dz) <= b.hw+.25 && Math.abs(sn*dx+cs*dz) <= b.hd+.25) {
      if (!cuts.has(id)) cuts.set(id,b.y-.025);
    }
  });
  return cuts;
}

export interface TerracePanel {
  part: 'skirt' | 'steps' | 'paving';
  size: number;
  matrix: Matrix4;
}

/** The stairs rise parallel to the street, leaving a continuous through walk.
 * Only fit a full-width apron where every bay fronts the same sidewalk. */
export function terrace(net: RoadNetwork, b: Site, deck: number) {
  const seg = net.segs.get(b.seg);
  if (!seg || seg.over) return;
  const walk = ROAD_TYPES[seg.type].sidewalk;
  if (walk < 1.5) return;
  const sn = Math.sin(b.yaw), cs = Math.cos(b.yaw);
  const world = (x: number, z: number) => ({ x: b.x+cs*x+sn*(b.hd+z), z: b.z-sn*x+cs*(b.hd+z) });
  const front = sidewalkAt(net, seg, sn, cs, world);
  const H = b.hw, end = topX(H);
  const stations = [];
  let width = 1.35;
  for (let x = -H; x <= H; x += 4) {
    const section = front(x);
    if (!section || section.gap < .22 || section.gap > .82 || deck-section.y < .25 || deck-section.y > 5.6) return;
    width = Math.min(width, section.gap + walk - .98);
    stations.push({ x, ...section });
  }
  if (width < 1) return;
  // Changing the riser count also moves the foot along the longitudinal
  // grade. Solve for the smallest comfortable flight that actually fits.
  let n = 3;
  for (; n <= 24; n++) {
    const x = end-run(n);
    if (x < -H+1.1) return;
    const toe = front(x);
    if (!toe) return;
    const rise = (deck-toe.y-.026)/n;
    if (rise > .182) continue;
    if (rise < .133) return;
    break;
  }
  if (n > 24) return;

  const panels: TerracePanel[] = [];
  function place(part: TerracePanel['part'], size: number, x: number, y: number, dx: number, dy: number, dz: number, slope = 0) {
    const p = world(x,0);
    const matrix = new Matrix4().set(cs*dx,0,sn*dz,p.x, slope,dy,0,y, -sn*dx,0,cs*dz,p.z, 0,0,0,1);
    panels.push({ part, size, matrix });
  }
  place('skirt', H, 0, deck, 1,1,1);
  const start = end-run(n);
  let bottom = 0;
  for (let i=1; i<stations.length; i++) {
    const a = stations[i-1], b = stations[i];
    const dy = b.y-a.y;
    if (start >= a.x && start <= b.x) bottom = a.y + dy*(start-a.x)/4 + .026;
    place('paving', 0, a.x, a.y+.016, 4,1, Math.max(a.gap,b.gap)+.07, dy);
  }
  place('steps',n,start,bottom,1,(deck-bottom)/(RISE*n),width);

  const cuts = new Map<number, number>();
  const o = world(0,0), radius = H+HM_STEP*2;
  net.terrain.forEachIn(o.x-radius,o.z-radius,o.x+radius,o.z+radius,(_i,_j,x,z,id) => {
    const along = cs*(x-o.x)-sn*(z-o.z), out = sn*(x-o.x)+cs*(z-o.z);
    // Include the next sample beyond either end. Otherwise the last
    // triangle runs diagonally up onto the walk at the corner.
    if (Math.abs(along) > H+HM_STEP || Math.abs(out) > HM_STEP) return;
    const s = front(Math.min(H, Math.max(-H, along)));
    if (s) cuts.set(id,s.y-.22);
  });
  return { panels, cuts };
}

function fence(mb: MB, a: number, b: number, ya: number, yb: number, z: number) {
  const iron = S('metal',0x41494a), rim = S('metal',0xa8aaa6);
  const count = Math.ceil((b-a)/1.64);
  for (let i=0; i<=count; i++) {
    const x = a+(b-a)*i/count, y = ya+(yb-ya)*i/count;
    // Sink inclined posts through the discrete tread below the rail.
    const foot = ya === yb ? .025 : RISE;
    mb.boxC(x,z,.05,.05,y-foot,foot+.965,{side:iron,top:null});
  }
  const length = Math.hypot(b-a,yb-ya);
  for (const offset of [.25,.49,.73,.965]) {
    // Rotate around each rail's own end so every bar reaches both posts.
    mb.push().translate(a,ya+offset,z).rotZ(Math.atan2(yb-ya,b-a));
    mb.box(-.02,length+.02,-.018,.018,-.022,.022,{side:iron,top:offset>.9?rim:iron,bottom:iron});
    mb.pop();
  }
}

/** Back the existing shallow lot skirt with cast stone, a drip course and
 * ventilated basement bays. Fold both ends back into the hill. */
function skirt(mb: MB, h: number, far: boolean) {
  const stone = M('concrete',4,2.8,0xc2b6a4,{ao:false});
  const cap = S('concretePad',0xddd5c8), iron = S('metal',0x504b43);
  mb.box(-h,h,-6.4,0,-.03,.075,{f:stone,l:stone,r:stone,top:cap});
  for (const x of [-h+.02,h-.08]) mb.box(x,x+.06,-6.4,-5.2,-7,-.03,{l:stone,r:stone});
  if (far) return;
  mb.box(-h,h,-.24,-.06,.075,.136,{f:cap,top:cap,l:cap,r:cap,bottom:iron});
  mb.panelZ(0,.077,h*2,-.31,-.24,iron);
  for (let x=-h; x<h; x+=4) {
    mb.box(x,x+.16,-6.4,-.24,.075,.12,{f:stone,l:stone,r:stone});
    // Leave the stairwell wall solid behind the landing.
    if (Math.abs(x+2.08-topX(h)) < 4) continue;
    mb.box(x+1.18,x+2.98,-1.35,-.79,.074,.104,{f:iron,top:cap,l:iron,r:iron});
    mb.panelZ(x+2.08,.106,1.67,-1.29,-.85,S('grille',0x6f7a7e));
  }
  const end = topX(h);
  fence(mb,-h+.04,end,0,0,.022);
  fence(mb,end+LANDING,h-.04,0,0,.022);
  for (const x of [-h+.04,h-.04]) {
    mb.push().translate(x,0,0).rotY(Math.PI/2);
    fence(mb,0,1.02,0,0,0);
    mb.pop();
  }
}

function flight(mb: MB, n: number, far: boolean) {
  const tread = S('concretePad',0xd9d3c8), stone = M('brickDark',2.4,2,0xb7ac9c,{ao:false});
  const edge = S('metal',0xcac0a6);
  const end = run(n), h = n*RISE, split = n>12 ? Math.floor(n/2) : 0;
  if (far) {
    mb.quad([0,0,1],[end,h,1],[end,h,0],[0,0,0],tread);
    mb.quad([0,-2,1],[end,-2,1],[end,h,1],[0,0,1],stone);
    mb.box(end,end+LANDING,-2,h,0,1,{f:stone,r:stone,top:tread});
    return;
  }
  let x = 0;
  for (let i=1; i<=n; i++) {
    const next = i===n ? end+LANDING : x+TREAD+(i===split ? REST : 0);
    const y = i*RISE;
    mb.flat(x,next,.075,1,y,tread);
    mb.panelX(x,.5375,.925,y-RISE,y,stone,true);
    mb.panelX(x-.004,.5375,.925,y-.035,y,edge,true);
    mb.panelZ((x+next)/2,1,next-x,y-RISE,y,S('plain',0xbeb7ac));
    x = next;
  }
  // The concrete grain on the stringer runs continuously below the nosings.
  // Each joint follows the real change of pitch at a landing.
  const cheek = (a: number, b: number, ya: number, yb: number) => {
    const z = 1.006;
    mb.quad([a,-1.9,z],[b,-1.9,z],[b,yb,z],[a,ya,z],stone);
    mb.quad([a,ya-.12,z+.003],[b,yb-.12,z+.003],[b,yb,z+.003],[a,ya,z+.003],edge);
  };
  if (split) {
    const rest = (split-1)*TREAD;
    cheek(0,rest,0,RISE*(split-1));
    cheek(rest,rest+TREAD+REST,RISE*(split-1),RISE*split);
    cheek(rest+TREAD+REST,end,RISE*split,h-RISE);
  } else cheek(0,end,0,h-RISE);
  cheek(end,x,h-RISE,h-RISE);
  mb.panelX(x,.5375,.925,-1.9,h,stone);
  mb.panelX(0,.5375,.925,-1.9,0,stone,true);
  const railZ = .948;
  if (split) {
    const rest = (split-1)*TREAD;
    fence(mb,.035,rest,RISE,split*RISE,railZ);
    fence(mb,rest,rest+TREAD+REST,split*RISE,split*RISE,railZ);
    fence(mb,rest+TREAD+REST,end,split*RISE,h,railZ);
  } else fence(mb,.035,end,RISE,h,railZ);
  fence(mb,end,end+LANDING-.03,h,h,railZ);
  mb.push().translate(end+LANDING-.03,h,railZ).rotY(Math.PI/2);
  fence(mb,0,railZ-.03,0,0,0);
  mb.pop();
}

export function terraceGeometry(part: 'steps'|'skirt', size: number, far: boolean) {
  const mb = new MB();
  if (part === 'steps') flight(mb,size,far);
  else skirt(mb,size,far);
  return mb.build();
}
