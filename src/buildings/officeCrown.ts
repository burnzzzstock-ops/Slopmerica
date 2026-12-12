import { M, S, type MB, type V3 } from './mesh';
import type { Plate } from './towerForm';

// Cross sections of folded zinc, a stepped service screen, a barrel vault,
// a pitched clerestory, a terraced lantern, and a shed with an exhaust monitor.
// Repeated horizontal coordinates form vertical risers. A level landing at
// the summit carries the building's existing elevator plant or antenna.
const sections: [number, number][][] = [
  [[0,.15],[.32,1],[.59,1],[1,.22]],
  [[0,.19],[.20,.19],[.20,.48],[.36,.48],[.36,1],[.64,1],[.64,.74],[1,.36]],
  [[0,.22],[.07,.54],[.21,.81],[.37,.97],[.44,1],[.60,1],[.72,.94],[.87,.77],[.96,.51],[1,.27]],
  [[0,.16],[.16,.20],[.38,1],[.62,1],[.81,.52],[1,.52]],
  [], // The terraced lantern uses concentric rings in both axes.
  [[0,.22],[.18,.34],[.57,1],[.79,1],[.79,.32],[1,.32]],
];

/** An octagonal lift lantern steps back in both axes. Each setback has a
 * real level ledge, so it keeps its silhouette when viewed along the street. */
function steppedLantern(mb: MB, p: Plate, base: number, top: number, cut: number): Plate {
  const cx = (p.x0 + p.x1) / 2, cz = (p.z0 + p.z1) / 2;
  const width = p.x1 - p.x0, depth = p.z1 - p.z0;
  const ring = (fraction: number, scale: number): V3[] => {
    const x = width * scale / 2, z = depth * scale / 2, y = base + (top - base) * fraction;
    const bevel = Math.max(cut * scale, Math.min(x, z) * .36);
    return [[cx-x+bevel,y,cz+z],[cx+x-bevel,y,cz+z],[cx+x,y,cz+z-bevel],[cx+x,y,cz-z+bevel],
      [cx+x-bevel,y,cz-z],[cx-x+bevel,y,cz-z],[cx-x,y,cz-z+bevel],[cx-x,y,cz+z-bevel]];
  };
  const stone = S('plain',0xcbbda7), coping = S('metal',0xd9c9ab);
  const bronze = S('metalPanel',0xb39e7e), glazing = S('glassPlain',0xc5ccca);
  const window = S('winModernLit'), strip = S('lampWhite');
  const link = (a: V3[], b: V3[], mat: (i: number) => typeof stone) => {
    for (let i=0; i<8; i++) {
      const j = (i+1)%8;
      mb.poly([a[i],a[j],b[j],b[i]],mat(i));
    }
  };
  const plinth = ring(.17,1), low = ring(.17,.79), wall = ring(.52,.76);
  const shoulder = ring(.52,.62), light = ring(.81,.62), cap = ring(.84,.63), roof = ring(1,.47);
  link(ring(0,1),plinth,() => stone);
  link(plinth,low,() => coping);
  link(low,wall,i => i%2 ? bronze : glazing);
  link(wall,shoulder,() => coping);
  link(shoulder,light,i => i===0 || i===2 || i===5 ? window : glazing);
  link(light,cap,i => i%2 ? strip : coping);
  link(cap,roof,() => bronze);
  mb.poly(roof,coping);
  return { x0:cx-width*.18, x1:cx+width*.18, z0:cz-depth*.18, z1:cz+depth*.18 };
}

/** One continuous roof shell. The end walls meet the slopes and the metal cap
 * shares their actual edge. The returned rectangle lies on its level summit. */
export function officeCrown(mb: MB, p: Plate, base: number, top: number, kind: number, turn: boolean, cut: number): Plate {
  if (kind === 4) return steppedLantern(mb,p,base,top,cut);
  const section = sections[kind], high = section.filter(([,h]) => h === 1);
  const highLeft = high[0][0], highRight = high[high.length-1][0];
  const w = p.x1-p.x0, d = p.z1-p.z0, across = turn ? d : w, along = turn ? w : d;
  // A cramped infill lot still needs a continuous level equipment footing.
  const ridgeWidth = Math.max(highRight-highLeft, Math.min(.56,2.6/across));
  const ridgeLeft = Math.min(1-ridgeWidth-.03, Math.max(.03,(highLeft+highRight-ridgeWidth)*.5));
  const ridgeRight = ridgeLeft + ridgeWidth;
  const remap = (u: number) => u <= highLeft ? u/highLeft*ridgeLeft
    : u >= highRight ? ridgeRight+(u-highRight)/(1-highRight)*(1-ridgeRight)
    : ridgeLeft+(u-highLeft)/(highRight-highLeft)*ridgeWidth;
  const point = (u: number,h: number,v: number, offset = 0): V3 => {
    const side = turn ? 1-u : u;
    const rear = Math.max(0,cut-side*across)/along + h * .10;
    const front = 1-Math.max(0,cut-(1-side)*across)/along - h * (kind === 1 ? .20 : .10);
    const depth = rear+(front-rear)*v+offset/along;
    return [p.x0 + w*(turn ? 1-depth : u),base+(top-base)*h,p.z0 + d*(turn ? u : depth)];
  };
  const zinc = S('metal',kind === 3 ? 0xddc8a2 : 0xccd6da);
  const glazing = M('glassA',12,30.4,0xb2c7c7);
  const intake = S('grille',0xc3cbca), seam = S('metal',0xc4caca), lamp = S('lampWhite');
  const clerestory = S('winModernLit'), louverEnd = S('metalPanel',0xd4d7cd);
  const rows = section.map(([u,h]) => [remap(u),h]);
  for (let i=1;i<rows.length;i++) {
    const [a,ha] = rows[i-1], [b,hb] = rows[i];
    const topA = (v: number) => point(a,ha,v), topB = (v: number) => point(b,hb,v);
    if (b > a) {
      mb.poly([point(a,0,1),point(b,0,1),topB(1),topA(1)],glazing);
      mb.poly([point(b,0,0),point(a,0,0),topA(0),topB(0)],glazing);
    }
    mb.poly([topA(1),topB(1),topB(0),topA(0)],a === b ? louverEnd : zinc);
    if (b > a && ha !== hb && (kind === 0 || kind === 2 || kind === 3)) {
      // Raised standing seams catch the sky along a barrel or folded slope.
      for (const v of [.25,.74]) {
        const q = [topA(v+.013),topB(v+.013),topB(v),topA(v)];
        for (const pt of q) pt[1] += .035;
        mb.poly(q,seam);
      }
    }
    if (kind % 2 === 0 && b>a && (a+b)*.5>.25 && (a+b)*.5<.75) {
      // A concealed linear luminaire grazes the two clerestory caps after dark.
      const lip = Math.min(.14/(top-base),.04);
      for (const v of [0,1]) {
        const o = v ? .018 : -.018;
        const q = [point(a,ha-lip,v,o),point(b,hb-lip,v,o),point(b,hb,v,o),point(a,ha,v,o)];
        mb.poly(v ? q : q.reverse(),lamp);
      }
    }
  }
  const first = rows[0][1], last = rows[rows.length-1][1];
  for (const end of [0,1]) {
    const height = end ? last : first;
    const panel = (v0: number,v1: number,h0: number,h1: number,mat: typeof zinc, proud=0) => {
      const points = [point(end,h0,v0),point(end,h0,v1),point(end,h1,v1),point(end,h1,v0)];
      for (const p of points) p[turn ? 2 : 0] += (end ? 1 : -1) * proud;
      mb.poly(end ? points.reverse() : points,mat);
    };
    panel(0,1,0,height,louverEnd);
    panel(.13,.47,height*.18,height*.74,intake,.015);
    panel(.56,.82,height*.24,height*.74,clerestory,.018);
  }
  // Three narrow bays sit behind the glazed end of the plant floor. Their
  // lights remain visible at street level even when the zinc roof is in shade.
  const crest = (ridgeLeft+ridgeRight)/2;
  for (const v of [0,1]) {
    const o = v ? .025 : -.025;
    for (const center of [crest-.085,crest+.025]) {
      const q = [point(center,.29,v,o),point(center+.077,.29,v,o),point(center+.077,.54,v,o),point(center,.54,v,o)];
      mb.poly(v ? q : q.reverse(),clerestory);
    }
  }
  const a = point(ridgeLeft,1,.10), b = point(ridgeRight,1,.90);
  return { x0:Math.min(a[0],b[0]), x1:Math.max(a[0],b[0]),
    z0:Math.min(a[2],b[2]), z1:Math.max(a[2],b[2]) };
}
