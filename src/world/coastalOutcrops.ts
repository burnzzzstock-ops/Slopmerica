import { clamp, lerp, smoothstep } from '../core/math';
import { hash2, Rng } from '../core/rng';

interface Outcrop {
  x: number; z: number;
  sin: number; cos: number;
  length: number; width: number; rise: number;
  lean: number; notch: number; dip: number;
}

/** Wave-cut platforms, broken bedding and tilted crowns along the Pacific coast.
 * Each stretch of headland has its own orientation and a short offshore reef. */
export function coastalOutcrops(seed: number, coastX: (z: number) => number) {
  const spacing = 375;
  const reaches = new Map<number, Outcrop[]>();
  function reach(index: number): Outcrop[] {
    let rocks = reaches.get(index);
    if (rocks) return rocks;
    rocks = [];
    reaches.set(index, rocks);
    const r = new Rng(Math.floor(hash2(index, 31, seed) * 0xffffffff));
    if (r.chance(.20)) return rocks;
    const z = (index + r.range(.27, .73)) * spacing;
    const offset = r.range(75, 160), bearing = r.range(-.66, .66), direction = r.chance(.5) ? 1 : -1;
    const count = r.int(2, 4), mainRise = r.chance(.24) ? r.range(23, 37) : r.range(8, 22);
    let along = 0;
    for (let i = 0; i < count; i++) {
      const rz = z + along * direction, angle = bearing + r.range(-.31,.31);
      const length = i ? r.range(12,32) : r.range(27,55);
      rocks.push({
        x: coastX(rz) - offset - i * r.range(13,31), z: rz, sin: Math.sin(angle), cos: Math.cos(angle),
        length, width: length * r.range(.37,.70), rise: mainRise * (i ? r.range(.12,.72) : 1),
        lean: r.range(-.30,.30), notch: r.range(-.4,.42), dip: r.range(.12,.35) * (r.chance(.5) ? 1 : -1),
      });
      along += length + r.range(18,39);
    }
    return rocks;
  }
  return (x: number, z: number, bed: number) => {
    const index = Math.floor(z / spacing);
    let h = bed;
    for (let j = index - 1; j <= index + 1; j++) for (const r of reach(j)) {
      const dx = x-r.x, dz = z-r.z;
      if (Math.abs(dx) > r.length*1.6 || Math.abs(dz) > r.length*1.6) continue;
      const u = (dz*r.cos+dx*r.sin)/r.length, v = (dx*r.cos-dz*r.sin)/r.width;
      // Faceted faces with battered corners and one eroded cross-joint.
      const across = v + r.lean*u, a = Math.abs(u), b = Math.abs(across);
      const edge = Math.max(a, b*.89, a*.68+b*.59, a*.28+b*.82);
      const shelf = 1-smoothstep(.75,1.40,edge);
      const wall = 1-smoothstep(.56,1.08,edge);
      const fracture = 1-smoothstep(.035,.27,Math.abs(u-r.notch-.29*across));
      const crown = clamp(.91 + u*r.dip + across*r.lean*.4 - fracture*.40*smoothstep(-.65,.55,across),.35,1.12);
      const bench = lerp(bed, 1.0 + .095*r.rise, shelf);
      h = Math.max(h,lerp(bench, r.rise*crown, wall));
    }
    return h;
  };
}

