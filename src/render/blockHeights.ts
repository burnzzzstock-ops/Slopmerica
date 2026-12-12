import * as THREE from 'three';
import type { Bld, Buildings } from '../sim/buildings';
import { constructionHeight } from './buildingClip';
import { withVisualRandom } from './visualRandom';

// Each texel covers two metres. A 64 m origin shift moves by
// whole texels even at the coarsest mip used for indirect shading.
const N = 512, STEP = 2, SPAN = N * STEP;
export const BLOCKS = {
  uBlockMap: { value: null as THREE.DataTexture | null },
  uBlockRect: { value: new THREE.Vector4() },
};
export const BLOCK_PARS = /* glsl */ `
uniform sampler2D uBlockMap;
// Lower corner, inverse extent and distance fade.
uniform vec4 uBlockRect;
float blockWeight(vec2 uv) {
  vec2 edge = abs(uv - .5);
  return uBlockRect.w * (1. - smoothstep(.24, .38, max(edge.x,edge.y)));
}
`;

function roof(b: Bld) {
  const h = b.state === 'building'
    ? constructionHeight(b.model.height, 1 - (1 - b.progress) ** 2) : b.model.height;
  return h < 6 || b.kind === 'park' ? 0 : Math.max(0, Math.min(65535, Math.round((b.y + h + 32) * 4)));
}

/** Red and blue hold the high and low bytes of roof elevation in quarter
 * metres, including mountain sites. Green carries footprint coverage so
 * filtered samples can recover a roof even when they only graze the edge. */
export class BlockHeights {
  private pixels = new Uint8Array(N * N * 4);
  readonly texture = withVisualRandom(() => new THREE.DataTexture(this.pixels, N, N));
  private nearby: Bld[] = [];
  private roofs = new Uint16Array(0);
  private centers = new Float64Array(0);
  private cx = NaN;
  private cz = NaN;
  private count = -1;
  private revision = -1;
  constructor() {
    this.texture.generateMipmaps = true;
    this.texture.minFilter = THREE.LinearMipmapLinearFilter;
    this.texture.magFilter = THREE.LinearFilter;
  }

  update(buildings: Buildings, x: number, z: number, range: number, revision: number) {
    const cx = Math.round(x / 64) * 64, cz = Math.round(z / 64) * 64;
    const ox = cx - SPAN / 2, oz = cz - SPAN / 2;
    BLOCKS.uBlockMap.value = this.texture;
    BLOCKS.uBlockRect.value.set(ox, oz, 1 / SPAN, 1 - THREE.MathUtils.smoothstep(range, 480, 760));
    let dirty = cx !== this.cx || cz !== this.cz || this.count !== buildings.list.size || this.revision !== revision;
    if (!dirty) {
      for (let i = 0; i < this.nearby.length; i++) {
        const b = this.nearby[i];
        // A road edit may slide a building on the same plot without changing
        // its id, roof or the number of occupied lots.
        if (this.centers[i*2] !== b.x || this.centers[i*2+1] !== b.z ||
          this.roofs[i] !== roof(b) || buildings.list.get(b.id) !== b) { dirty = true; break; }
      }
    }
    if (!dirty) return;
    this.cx = cx; this.cz = cz; this.revision = revision;
    this.count = buildings.list.size;
    this.nearby = buildings.near(cx, cz, SPAN * .75);
    if (this.roofs.length < this.nearby.length) {
      this.roofs = new Uint16Array(this.nearby.length + 64);
      this.centers = new Float64Array(this.roofs.length * 2);
    }
    this.pixels.fill(0);
    for (let i = 0; i < this.nearby.length; i++) {
      const b = this.nearby[i], top = this.roofs[i] = roof(b);
      this.centers[i*2] = b.x; this.centers[i*2+1] = b.z;
      if (!top) continue;
      const co = Math.cos(b.yaw), si = Math.sin(b.yaw);
      const hw = b.hw * .79, hd = b.hd * .76;
      const r = hw + hd, u = b.x - ox, v = b.z - oz;
      const x0 = Math.max(0, Math.floor((u - r) / STEP)), x1 = Math.min(N, Math.ceil((u + r) / STEP));
      const z0 = Math.max(0, Math.floor((v - r) / STEP)), z1 = Math.min(N, Math.ceil((v + r) / STEP));
      for (let j = z0; j < z1; j++) for (let k = x0; k < x1; k++) {
        const dx = (k + .5) * STEP - u, dz = (j + .5) * STEP - v;
        if (Math.abs(co * dx - si * dz) > hw || Math.abs(si * dx + co * dz) > hd) continue;
        const p = 4 * (j * N + k);
        if ((this.pixels[p] << 8 | this.pixels[p + 2]) >= top) continue;
        this.pixels[p] = top >> 8;
        this.pixels[p + 1] = 255;
        this.pixels[p + 2] = top & 255;
        this.pixels[p + 3] = Math.min(255, Math.round(top / 4 - 32 - b.y));
      }
    }
    this.texture.needsUpdate = true;
  }

  hide() {
    if (BLOCKS.uBlockMap.value === this.texture) BLOCKS.uBlockRect.value.w = 0;
  }
  dispose() {
    this.hide();
    if (BLOCKS.uBlockMap.value === this.texture) BLOCKS.uBlockMap.value = null;
    this.texture.dispose();
  }
}
