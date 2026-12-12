import * as THREE from 'three';
import type { CabPlan } from './vehicleBody';
import { boxG, clamp, lerp, loftG, mirrorX, ModelBuilder, smooth, type V3, ZONE } from './vehicleKit';

type Surface = (u: number, v: number) => V3;

/** Smooth the metal along its own longitudinal and section tangents. The irregular
 * spacing needed by a wheel aperture must not leave triangle-sized highlights on the hood. */
export function addFormedHull(mb: ModelBuilder, rings: V3[][], colors: number[][], windshield: number,
    widthAtHeight: (z: number,y: number) => number): void {
  const positions: number[] = [], normals: number[] = [], tints: number[] = [], indices: number[] = [];
  const n = rings[0].length, section = new THREE.Vector3(), longitudinal = new THREE.Vector3();
  const tangent = new THREE.Vector3(), before = new THREE.Vector3(), after = new THREE.Vector3();
  const direction = (a: V3, b: V3, c: V3, out: THREE.Vector3) => {
    before.set(b[0]-a[0],b[1]-a[1],b[2]-a[2]).normalize();
    after.set(c[0]-b[0],c[1]-b[1],c[2]-b[2]).normalize();
    out.copy(before).add(after).normalize();
  };
  for (let k = 0; k < rings.length; k++) {
    const r = rings[k];
    for (let j = 0; j < n; j++) {
      const p = r[j], next = (j+1)%n;
      direction(r[(j+n-1)%n],p,r[next],section);
      direction(rings[Math.max(0,k-1)][j],p,rings[Math.min(k+1,rings.length-1)][j],longitudinal);
      tangent.crossVectors(section,longitudinal).normalize();
      const row = Math.min(j,n-1-j);
      if (row >= 2 && row <= 4) {
        const dz = .008, dy = .008;
        const slopeY = (widthAtHeight(p[2],p[1]+dy)-widthAtHeight(p[2],p[1]-dy))/(2*dy);
        const slopeZ = (widthAtHeight(p[2]+dz,p[1])-widthAtHeight(p[2]-dz,p[1]))/(2*dz);
        tangent.set(Math.sign(p[0]),-slopeY,-slopeZ).normalize();
      }
      positions.push(...p); normals.push(tangent.x,tangent.y,tangent.z); tints.push(...colors[j]);
      if (k+1 < rings.length) {
        const a = k*n+j, b = k*n+next;
        indices.push(a,b+n,a+n,a,b,b+n);
      }
    }
  }
  for (const k of [0,rings.length-1]) {
    const base = positions.length/3, back = k === 0;
    for (let j=0;j<n;j++) {
      positions.push(...rings[k][j]); normals.push(0,0,back ? -1 : 1); tints.push(...colors[j]);
    }
    for (let j=1;j<n-1;j++) indices.push(base,base+(back ? j+1 : j),base+(back ? j : j+1));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  g.setAttribute('normal',new THREE.Float32BufferAttribute(normals,3));
  g.setAttribute('tint',new THREE.Float32BufferAttribute(tints,4));
  g.setIndex(indices); mb.body(g);

  const hood = rings.filter(r => r[0][2] >= windshield-.08);
  const seam = sheet((u,v) => {
    const r = hood[Math.round(v*(hood.length-1))], a = r[5], b = r[6];
    const t = .39 + .19*v + u*.021;
    return [lerp(a[0],b[0],t),lerp(a[1],b[1],t)+.002, a[2]];
  },1,hood.length-1);
  mb.add(seam,0x62686a,ZONE.PANEL); mb.add(mirrorX(seam),0x62686a,ZONE.PANEL);
}

/** A formed sheet with shared normals and continuous UVs over its curved face. */
function sheet(surface: Surface, columns: number, rows: number, reverse = false): THREE.BufferGeometry {
  const positions: number[] = [], uv: number[] = [], indices: number[] = [];
  for (let j = 0; j <= rows; j++) for (let i = 0; i <= columns; i++) {
    const u = i / columns, v = j / rows;
    positions.push(...surface(u, v)); uv.push(u, v);
    if (i === columns || j === rows) continue;
    const a = j * (columns + 1) + i, b = a + 1, c = b + columns + 1, d = c - 1;
    indices.push(...(reverse ? [a, c, b, a, d, c] : [a, b, c, a, c, d]));
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices); g.computeVertexNormals();
  return g;
}

/** A clipped, radius-edged glazing opening. The two outer rows give the corners a small fillet. */
function opening(v: number): number {
  const end = Math.max(0, 1 - Math.min(v, 1-v) * 6);
  return 1 - Math.sqrt(1 - end * end);
}

export function addTouringGrille(mb: ModelBuilder, hw: number, low: number, high: number, z: number): void {
  const width = (v: number) => hw * (.80 + .20*smooth(0,.72,v) - .048*opening(v));
  const face = (u: number, v: number, depth: number): V3 => {
    const x = 2*u-1;
    return [x*width(v), lerp(low,high,v), z+depth+.023*(1-x*x)];
  };
  mb.add(sheet((u,v) => face(u,v,.010), 5, 4),0x242a2d,ZONE.PLASTIC);
  for (let i = 0; i < 5; i++) {
    const level = .14 + .165*i;
    mb.add(sheet((u,v) => face(lerp(.025,.975,u), level + v*.040, .037-v*.011), 4, 1),0xa7b2b6,ZONE.PANEL);
  }
  for (const v of [.025,.955]) {
    mb.add(sheet((u,h) => face(lerp(.018,.982,u), v+h*.024, .029), 4, 1),0x9aa1a6,ZONE.PANEL);
  }
}

export function addTouringBumper(mb: ModelBuilder, hw: number, y: number, z: number, sign: number, chrome: boolean): void {
  const face = (u:number, v:number, offset:number): V3 => {
    const x = 2*u-1, side = smooth(.71,1,Math.abs(x));
    return [x*hw, y + v*.23 + side*.045, z+sign*(offset + .042*(1-x*x) - .17*side)];
  };
  mb.add(sheet((u,v) => face(u,v,.005), 10, 1, sign<0), chrome ? 0x7d858a : 0x323638, chrome ? ZONE.CAST_ALLOY : ZONE.PLASTIC);
  mb.add(sheet((u,v) => face(lerp(.07,.93,u), lerp(.17,.30,v), .014), 8, 1, sign<0),0x788184,ZONE.CAST_ALLOY);
}

export function addTouringMirrors(mb: ModelBuilder, width: number, y: number, z: number): void {
  const x = width + .133;
  const ring = (depth: number, scale: number): V3[] =>
    [[.09,-.020],[.084,.035],[.050,.057],[-.072,.048],[-.095,.005],[-.077,-.041],[.045,-.045]]
      .map(([dx,dy]) => [x+dx*scale, y+dy*scale, z+depth] as V3);
  const shell = loftG([ring(-.083,1),ring(-.037,1.02),ring(.075,.47)],{closeLast:true});
  mb.pair(shell,0xffffff,ZONE.PAINT,1);
  mb.pair(boxG(.115,.028,.047,width+.028,y-.032,z-.015),0x34383b,ZONE.PLASTIC);
  const lens = loftG([ring(-.085,.91)],{closeFirst:true});
  mb.pair(lens,0x8fa6ac,ZONE.CAST_ALLOY);
}

export function addTouringCab(mb: ModelBuilder, cab: CabPlan, topAt: (z: number) => number): void {
  const front = cab.ws0, back = cab.bl + .065, frontHeader = cab.ws1 - .10, rearHeader = Math.max(cab.rf1 + .12, back + .41);
  const side: Surface = (u, v) => {
    const z = lerp(front, back, u), camber = Math.sin(Math.PI * u);
    const belt = topAt(z) - .015 + .095 * smooth(.52, 1, u);
    const roof = lerp(cab.y1 - .073, cab.y2 - .115, u) + .060 * camber;
    const beltWidth = cab.beltHW - .020 + .014 * camber;
    const roofWidth = cab.roofHW - .078 + .016 * camber - .046 * smooth(.66, 1, u);
    return [lerp(beltWidth, roofWidth, v) + .022 * Math.sin(Math.PI * v),
      lerp(belt, roof, v), lerp(z, lerp(frontHeader, rearHeader, u), v)];
  };
  const pair = (g: THREE.BufferGeometry, color: number, zone: number, paint = 0) => {
    mb.add(g, color, zone, paint); mb.add(mirrorX(g), color, zone, paint);
  };
  const stations = [0, ...cab.pillars.map(z => clamp((front-z)/(front-back), .13, .83)), 1];
  const sections = 6;
  // Shared skirt displacement closes both pillar corners. The lower rim ends inside
  // the body. Equal subdivisions keep curved neighboring borders coincident between vertices.
  const sill = (p: V3, lengthwise: number, v: number): V3 => {
    const [x,y,z] = p, dz = .078*(1-v)*lengthwise;
    return [x*(1-.015*(1-v)),lerp(topAt(z+dz)-.145,y,v),z+dz];
  };
  // The pressed steel side is continuous from the door shoulder to the roof. Wide rear
  // pillars and the side glass's rising lower edge give the tail its actual structure.
  pair(sheet(side, sections, 2), 0xffffff, ZONE.PAINT, 1);
  pair(sheet((u,v) => sill(side(u,0), (1-u)**4-u**4, v), sections, 1), 0xffffff, ZONE.PAINT, 1);

  for (let i = 0; i < stations.length-1; i++) {
    const last = i === stations.length-2;
    const windowSurface: Surface = (u, v) => {
      const fillet = opening(v);
      const left = stations[i] + (i === 0 ? .035 : .010) + .012*fillet;
      const right = stations[i+1] - (last ? lerp(.065,.145,v) : .012) - .016*fillet;
      const t = lerp(left, right, u);
      const h = lerp(.035 + .018*fillet, .935 - .020*fillet, v);
      const [x,y,z] = side(t, h);
      return [x+.012,y,z];
    };
    pair(sheet(windowSurface, 3, 4), 0x192927, ZONE.GLASS, i === 0 ? 0 : .36);
    if (!last) {
      pair(sheet((u,v) => {
        const [x,y,z] = side(stations[i+1] + (u-.5)*.029, lerp(.044,.94,v));
        return [x+.009,y,z];
      }, 1, 3), 0x272c30, ZONE.PANEL);
    }
  }

  const across = (end: number, u: number, v: number): V3 => {
    const a = u*2-1, bow = 1-a*a, [x,y,z] = side(end, v), sign = end === 0 ? 1 : -1;
    return [x*a, y + bow*lerp(.016,.041,v), z + sign*bow*lerp(.13,.072,v)];
  };
  for (const end of [0,1]) {
    const sign = end === 0 ? 1 : -1;
    mb.body(sheet((u,v) => across(end,u,v), sections, 2, end === 1));
    // The rear sill rises above the original hatch deck and wraps under the window.
    mb.body(sheet((u,v) => sill(across(end,u,0),sign,v), sections,1,end===1));
    const glazing: Surface = (u,v) => {
      const edge = .030 + .016*opening(v);
      const q = lerp(edge,1-edge,u), h = lerp(.022,.957,v);
      const [x,y,z] = across(end,q,h);
      return [x,y+.011,z+sign*.018];
    };
    mb.add(sheet(glazing, 6, 4, end === 1),0x152529,ZONE.GLASS,end === 0 ? 1 : .36);
    if (end === 0) for (const start of [.08,.51]) {
      mb.add(sheet((u,v) => {
        const [x,y,z] = across(0,start+u*.37,.056+u*.046+v*.012);
        return [x,y+.014,z+.029];
      },3,1),0x242729,ZONE.PLASTIC);
    }
  }
  const roof: Surface = (u,v) => {
    const a = 2*u - 1, bow = 1-a*a, [width,y,z] = side(v,1);
    return [a*width, y + .041*bow, z + .072*bow*(1-2*v)];
  };
  mb.body(sheet(roof, sections, sections));
  if (cab.rails) for (const s of [-1,1]) {
    const stations: V3[][] = [];
    for (const t of [.08,.21,.5,.81,.92]) {
      const [x,y,z] = roof(s > 0 ? .91 : .09,t);
      const lift = .037 * smooth(.08,.22,t) * (1-smooth(.79,.92,t));
      stations.push([[x+.022,y+.002,z],[x+.019,y+.019+lift,z],
        [x-.018,y+.022+lift,z],[x-.022,y+.003,z]]);
    }
    mb.add(loftG(stations.reverse(),{closeFirst:true,closeLast:true}),0x52595e,ZONE.CAST_ALLOY);
  }
}
