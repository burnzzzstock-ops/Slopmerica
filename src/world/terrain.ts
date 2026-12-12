// Heightmap terrain for 6 km maps: sampling, grading for roads and lots,
// ground paint, a chunked LOD mesh (4 levels, skirts hide the seams) with a
// textured detail shader, a horizon ring beyond the county line, and a height
// texture for the water shader.
import * as THREE from 'three';
import { bindLamps, LAMP_PARS, lampAdd } from './nightLights';
import { HALF, HM_N, HM_STEP, Quality, WATER, WORLD } from '../config';
import { clamp, lerp, smoothstep, V2 } from '../core/math';
import { bindAtmos, CLOUD_GLSL, cloudShadowChunk } from './atmos';
import { hash2 } from '../core/rng';
import type { MapData } from './maps';
import { createGroundTextures } from './groundTextures';
import { groveAlbedo, DISTANT_FOREST_LIGHT, ForestFloor } from './forestFloor';
import { withVisualRandom } from '../render/visualRandom';
import { batchGroundSurface } from '../render/groundSurfaceBatch';
import { BLOCKS, BLOCK_PARS } from '../render/blockHeights';

export const enum Paint {
  None = 0,
  Dirt = 1,
  Lawn = 2,
  Paved = 3,
  Scorched = 4,
}

const CQ = 128; // quads per chunk side at LOD 0 (512 m)
const CN = (HM_N - 1) / CQ; // chunks per side (12)
const LOD_STEPS = [1, 2, 4, 8];
const VERTEX_SPECKLE = [1, 0.7, 0.4, 0.2]; // per-vertex colour noise, by level (shade())

// Topology depends only on the grid step. Each mesh owns its GPU attribute;
// the immutable CPU indices and skirt-edge lists can serve every chunk.
function chunkTopology(step: number) {
  const n = CQ / step + 1;
  const edges: number[][] = [[], [], [], []];
  for (let t = 0; t < n; t++) {
    edges[0].push(t);
    edges[1].push((n - 1) * n + t);
    edges[2].push(t * n);
    edges[3].push(t * n + n - 1);
  }
  const index: number[] = [];
  for (let jj = 0; jj < n - 1; jj++)
    for (let ii = 0; ii < n - 1; ii++) {
      const a = jj * n + ii, b = a + 1, c = a + n, d = c + 1;
      index.push(a, c, b, b, c, d);
    }
  edges.forEach((e, ei) => {
    const skirt = n * n + ei * n;
    for (let t = 0; t < n - 1; t++) {
      const a = e[t], b = e[t + 1], c = skirt + t, d = c + 1;
      index.push(a, b, c, b, d, c, a, c, b, b, c, d);
    }
  });
  return { edges, index: new Uint16Array(index) };
}
const CHUNK_TOPOLOGY = LOD_STEPS.map(chunkTopology);

interface Chunk {
  cx: number;
  cz: number;
  mesh: THREE.Mesh;
  lod: number;
  coarseGeometry?: number;
  coarseInstance?: number;
  geos: (THREE.BufferGeometry | null)[];
  minY: number;
  maxY: number;
  /** number of road-bed samples inside the chunk (coarse LODs must not bridge over them) */
  roads: number;
}

const tmpA = new THREE.Color();
/** a mown, watered lawn (blended with the map's own grass) */
const LAWN = new THREE.Color(0x587c3a);

/** Cheap smooth value noise from the hash, for far-away scenery. */
function vnoise(x: number, z: number, scale: number, seed: number) {
  const fx = x / scale, fz = z / scale;
  const ix = Math.floor(fx), iz = Math.floor(fz);
  let tx = fx - ix, tz = fz - iz;
  tx = tx * tx * (3 - 2 * tx);
  tz = tz * tz * (3 - 2 * tz);
  const a = hash2(ix, iz, seed), b = hash2(ix + 1, iz, seed), c = hash2(ix, iz + 1, seed), d = hash2(ix + 1, iz + 1, seed);
  return (a + (b - a) * tx) * (1 - tz) + (c + (d - c) * tx) * tz;
}

/**
 * Info-view ground overlay: an RGBA texture covering the whole map (alpha =
 * strength). While on, the ground desaturates and the overlay color shows
 * through (Cities: Skylines-style info views). Written by gameplay systems.
 */
export const INFO_OVERLAY = {
  tex: { value: null as THREE.Texture | null },
  on: { value: 0 },
};

/** Land ownership mask (R = owned, nearest-filtered tiles). Unowned ground is dimmed. */
export const LAND_MASK = {
  tex: { value: null as THREE.Texture | null },
  on: { value: 0 },
};

/** smooth value noise in [0, 1], for the width of the shore band */
function bankNoise(x: number, z: number, cell: number, salt: number): number {
  const fx = x / cell, fz = z / cell, ix = Math.floor(fx), iz = Math.floor(fz);
  const tx = fx - ix, tz = fz - iz, sx = tx * tx * (3 - 2 * tx), sz = tz * tz * (3 - 2 * tz);
  const a = hash2(ix, iz, salt), b = hash2(ix + 1, iz, salt), c = hash2(ix, iz + 1, salt), d = hash2(ix + 1, iz + 1, salt);
  return a + (b - a) * sx + (c - a) * sz + (a - b - c + d) * sx * sz;
}

export class Terrain {
  readonly heights: Float32Array;
  readonly cover: Float32Array;
  readonly paint: Uint8Array;
  /** 1 where a road bed was graded (road surface + shoulders). */
  readonly roadMask: Uint8Array;
  /** under a road: the height its bed needs (NaN = none); another road's cut stops there */
  readonly roadBed: Float32Array;
  readonly group = new THREE.Group();
  readonly heightTex: THREE.DataTexture;
  readonly material: THREE.MeshStandardMaterial;
  readonly detail: THREE.DataArrayTexture;
  readonly forestFloor = new ForestFloor();
  /** Increments when grading or ground paint changes near-surface scenery. */
  surfaceVersion = 0;
  private chunks: Chunk[] = [];
  private coarseChunks: THREE.BatchedMesh;
  private dirty = new Set<number>();
  private texRows: [number, number] | null = null;
  private pal: Record<string, THREE.Color> = {};
  private lodDist: [number, number, number];
  private builtThisFrame = 0;

  /** Called with the box of every height edit (roads, lots, terraforming), so
   * things standing on the ground (trees) can follow it. */
  onReshape?: (minX: number, minZ: number, maxX: number, maxZ: number) => void;
  /** Render attachments can follow a chunk when its displayed triangles change. */
  readonly drawnChunkListeners = new Set<(minX: number, minZ: number, size: number) => void>();

  constructor(public map: MapData, renderer: THREE.WebGLRenderer, q: Quality) {
    this.heights = map.heights;
    this.cover = map.cover;
    this.paint = new Uint8Array(HM_N * HM_N);
    this.roadMask = new Uint8Array(HM_N * HM_N);
    this.roadBed = new Float32Array(HM_N * HM_N).fill(NaN);
    this.lodDist = q.lod;
    for (const [k, v] of Object.entries(map.def.palette)) this.pal[k] = new THREE.Color(v);

    const half = new Uint16Array(HM_N * HM_N);
    for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(this.heights[i]);
    this.heightTex = new THREE.DataTexture(half, HM_N, HM_N, THREE.RedFormat, THREE.HalfFloatType);
    this.heightTex.magFilter = THREE.LinearFilter;
    this.heightTex.minFilter = THREE.LinearFilter;
    this.heightTex.needsUpdate = true;

    this.detail = createGroundTextures(renderer);
    this.material = this.makeMaterial();

    // Coarse chunks share a material, vertex layout and index count. Submit
    // them together while retaining the original bounds for per-chunk culling.
    const side = CQ / LOD_STEPS[3] + 1, count = CN * CN;
    this.coarseChunks = withVisualRandom(() => new THREE.BatchedMesh(count, count * (side * side + 4 * side),
      count * (6 * (side - 1) ** 2 + 48 * (side - 1)), this.material));
    this.coarseChunks.frustumCulled = false;
    this.coarseChunks.sortObjects = false;
    this.coarseChunks.receiveShadow = true;
    this.group.add(this.coarseChunks);
    for (let cz = 0; cz < CN; cz++)
      for (let cx = 0; cx < CN; cx++) {
        const mesh = new THREE.Mesh(new THREE.BufferGeometry(), this.material);
        const worldBounds = new THREE.Box3();
        mesh.intersectsFrustum = frustum => frustum.intersectsBox(worldBounds.copy(mesh.geometry.boundingBox!).applyMatrix4(mesh.matrixWorld));
        mesh.receiveShadow = true;
        const ch: Chunk = { cx, cz, mesh, lod: -1, geos: [null, null, null, null], minY: 0, maxY: 0, roads: 0 };
        this.chunks.push(ch);
        this.setLod(ch, 3);
        this.group.add(mesh);
      }
    this.group.add(this.buildHorizon());
  }

  private makeMaterial() {
    const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
    const detail = this.detail;
    mat.onBeforeCompile = (sh) => {
      sh.uniforms.tDetail = { value: detail };
      sh.uniforms.uGroveAlbedo = { value: groveAlbedo(this.map.def.palette.grass2) };
      sh.uniforms.tForestFloor = { value: this.forestFloor.texture };
      Object.assign(sh.uniforms, BLOCKS);
      sh.uniforms.tClearedForest = { value: this.forestFloor.clearedTexture };
      sh.uniforms.tInfo = INFO_OVERLAY.tex;
      sh.uniforms.uInfoOn = INFO_OVERLAY.on;
      sh.uniforms.tLand = LAND_MASK.tex;
      sh.uniforms.uLandOn = LAND_MASK.on;
      bindAtmos(sh);
      bindLamps(sh);
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute vec4 mats;\nattribute vec4 paintDelta;\nvarying vec4 vMats;\nvarying vec4 vPaintDelta;\nvarying vec3 vWPos;')
        .replace('#include <worldpos_vertex>', '#include <worldpos_vertex>\nvMats = mats;\nvPaintDelta = paintDelta;\nvWPos = (modelMatrix * vec4(transformed, 1.0)).xyz;');
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <lights_physical_fragment>', `${lampAdd('vWPos')}\n#include <lights_physical_fragment>`)
        .replace('#include <common>', `#include <common>\n${LAMP_PARS}`);
      sh.fragmentShader = sh.fragmentShader
        .replace(
          '#include <common>',
          `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray tDetail;
uniform sampler2D tForestFloor;
${BLOCK_PARS}
uniform sampler2D tClearedForest;
float gCanopy;
float gGrove;
varying vec4 vMats;
varying vec4 vPaintDelta;
varying vec3 vWPos;
float th(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float tn(vec2 p){ vec2 i=floor(p), f=fract(p); f=f*f*(3.0-2.0*f);
  return mix(mix(th(i),th(i+vec2(1,0)),f.x), mix(th(i+vec2(0,1)),th(i+vec2(1,1)),f.x), f.y); }
// Anti-tiling: blend two copies of a layer, the second rotated and offset,
// with a low-frequency noise mask, so no grid of repeats shows up.
vec4 tileFree(vec2 uv, float layer) {
  float m = smoothstep(0.35, 0.65, tn(uv * 0.13 + layer * 3.1));
  const mat2 R = mat2(0.8, -0.6, 0.6, 0.8);
  vec4 a = texture(tDetail, vec3(uv, layer));
  vec4 b = texture(tDetail, vec3(R * uv + vec2(0.37, 0.71), layer));
  return mix(a, b, m);
}
// Rock on steep ground: project from the side (triplanar on x/z) instead of
// from above, so cliffs get real strata instead of vertical smears.
vec4 rockAt(vec3 p, vec3 n, float scale) {
  vec3 bw = pow(abs(n), vec3(4.0));
  bw /= max(1e-4, bw.x + bw.y + bw.z);
  vec4 d = vec4(0.0);
  if (bw.y > 0.02) d += bw.y * tileFree(p.xz * scale * 0.6, 2.0);
  if (bw.x > 0.02) d += bw.x * texture(tDetail, vec3(p.zy * scale * 0.6 * vec2(1.0, 1.6), 2.0));
  if (bw.z > 0.02) d += bw.z * texture(tDetail, vec3(p.xy * scale * 0.6 * vec2(1.0, 1.6), 2.0));
  return d;
}
vec3 gWN;
vec4 detailAt(vec2 uv, vec4 w, float scale) {
  vec4 d = vec4(0.0);
  if (w.x > 0.01) d += w.x * tileFree(uv, 0.0);
  if (w.y > 0.01) d += w.y * tileFree(uv, 1.0);
  if (w.z > 0.01) d += w.z * rockAt(vWPos, gWN, scale);
  if (w.w > 0.01) d += w.w * tileFree(uv, 3.0);
  return d;
}
float gDetailH;
${CLOUD_GLSL}
uniform float uSnow, uSnowLine, uWet;
uniform vec3 uGrassTint;
float gSnow;
// atmosphere extras (seasons.ts registers these into ATMOS)
uniform float uFlowers, uPuddle, uRainAmt, uAtmoTime, uFlowerMap;
uniform vec3 uSkyRefl;
float gPuddle, gShoreWet;
uniform sampler2D tInfo;
uniform float uInfoOn;
uniform sampler2D tLand;
uniform float uLandOn;`,
        )
        .replace(
          '#include <color_fragment>',
          `#include <color_fragment>
{
  // MSAA evaluates edge pixels at the pixel center, extrapolating varyings;
  // keep the weights sane so silhouettes cannot blow up to HDR sparkles
  vec4 mm = max(vMats, vec4(0.0));
  // A painted soil edge crosses the 4 m vertex grid. Move its interpolation
  // weight with world-space noise, correcting both albedo and detail weights.
  // Pure grass and soil retain their exact original colour and material.
  float painted = clamp(vPaintDelta.a, 0.0, 1.0);
  if (painted > 0.001 && painted < 0.999) {
    float footprint = length(fwidth(vWPos.xz));
    float fine = 1.0 - smoothstep(0.6, 1.6, footprint * 0.65);
    float noise = (tn(vWPos.xz * 0.18) - 0.5) * 0.68
                + (tn(vWPos.xz * 0.65 + vec2(19.7, 7.1)) - 0.5) * 0.32 * fine;
    float blended = clamp(painted + noise * 2.8 * painted * (1.0 - painted), 0.0, 1.0);
    vec3 colour = max(vec3(0.0), vColor.rgb + vPaintDelta.rgb * (blended / painted - 1.0));
    diffuseColor.rgb *= colour / max(vColor.rgb, vec3(0.0001));
    mm.y = max(0.0, mm.y + 2.0 * (blended - painted));
  }
  vec4 w = mm / max(0.5, dot(mm, vec4(1.0)));
  float dist = length(vWPos - cameraPosition);
  float fadeNear = 1.0 - smoothstep(140.0, 700.0, dist);
  float fadeMid = 1.0 - smoothstep(600.0, 2600.0, dist);
  // the fine (4 m tile) layer is full under the camera and gone by 170 m (a third left at 110 m): past that its blades and
  // clumps only compete with the buildings, and the 24 m layer carries the ground's variation
  float fadeFine = 1.0 - smoothstep(24.0, 170.0, dist);
  gWN = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
  // steep faces are rock regardless of the painted weights
  float cliff = smoothstep(0.78, 0.55, gWN.y);
  w = mix(w, vec4(0.0, 0.08, 0.92, 0.0), cliff);
  vec4 a = detailAt(vWPos.xz * 0.23, w, 0.23);
  vec4 b = detailAt(vWPos.xz * 0.041 + 0.37, w, 0.041);
  // cliff rock: darker, with moss/lichen streaks where it's less steep and damp
  float moss = smoothstep(0.35, 0.75, tn(vWPos.xz * 0.09 + vWPos.y * 0.05)) * smoothstep(0.3, 0.68, gWN.y);
  float band = tn(vec2(vWPos.y * 0.35, vWPos.x * 0.01 + vWPos.z * 0.01)); // sedimentary banding
  // (linear albedo: real rock is darker than it looks)
  vec3 rockCol = mix(vec3(0.075, 0.07, 0.062), vec3(0.15, 0.135, 0.115), band);
  rockCol = mix(rockCol, vec3(0.045, 0.075, 0.025), moss * 0.7);
  diffuseColor.rgb = mix(diffuseColor.rgb, rockCol, cliff * 0.9);
  vec3 det = mix(b.rgb, mix(vec3(0.5), a.rgb, fadeFine), 0.6) * 2.0;
  det = mix(det, pow(max(det, vec3(0.0)), vec3(1.6)) * 1.25, cliff);
  diffuseColor.rgb *= mix(mix(vec3(1.0), b.rgb * 2.0, 0.55 * fadeMid), det, fadeNear * 0.9);
  // the detail layers' bump goes with distance faster than their colour: from a street's distance it only makes the
  // normal wobble per pixel under the sun
  float fadeBump = 1.0 - smoothstep(50.0, 220.0, dist);
  gDetailH = mix(b.a, mix(0.5, a.a, fadeFine), 0.65) * fadeBump;
  float macro = tn(vWPos.xz * 0.004) * 0.6 + tn(vWPos.xz * 0.017) * 0.4;
  diffuseColor.rgb *= 0.88 + macro * 0.22;
  // seasons: grass browns in winter, NorCal hills green up in the rainy season
  diffuseColor.rgb *= mix(vec3(1.0), uGrassTint, w.x);
  // Live crowns shelter a darker, less saturated needle-and-moss floor.
  // Understory albedo is 35ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¾Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Â¦Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬ÃƒÂ¢Ã¢â‚¬Å¾Ã‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¡ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Â ÃƒÂ¢Ã¢â€šÂ¬Ã¢â€žÂ¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â€šÂ¬Ã…Â¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¦ÃƒÆ’Ã†â€™Ãƒâ€ Ã¢â‚¬â„¢ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã†â€™Ãƒâ€šÃ‚Â¢ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã‚Â¡ÃƒÆ’Ã¢â‚¬Å¡Ãƒâ€šÃ‚Â¬ÃƒÆ’Ã†â€™ÃƒÂ¢Ã¢â€šÂ¬Ã‚Â¦ÃƒÆ’Ã‚Â¢ÃƒÂ¢Ã¢â‚¬Å¡Ã‚Â¬Ãƒâ€¦Ã¢â‚¬Å“45% darker in linear light, before ambient AO.
  // Changing the terrain beneath trees preserves their rich crown shading.
  vec2 forestUv = vWPos.xz / ${WORLD.toFixed(1)} + 0.5;
  // Keep the actual crown footprint. Open ground receives no forest tint.
  vec2 floorMask = vec2(texture(tForestFloor, forestUv).r, texture(tClearedForest, forestUv).r);
  float county = 1.0 - smoothstep(${HALF.toFixed(1)} - 24.0, ${HALF.toFixed(1)}, max(abs(vWPos.x), abs(vWPos.z)));
  // Material weights are grass/dirt/rock/sand. Paved paint contributes rock;
  // only a predominantly vegetated or earthen surface receives understory.
  float soil = county * smoothstep(0.45, 0.75, w.x + w.y) * smoothstep(0.02, 0.3, vWPos.y);
  float grove = textureLod(tForestFloor, forestUv, 2.5).r;
  // Sand in coastal stands also receives light reflected by the canopy.
  // Leave painted paving, bare rock and underwater surfaces alone.
  float porous = county * (1. - smoothstep(.3, .7, w.z)) * smoothstep(.02, .3, vWPos.y);
  gGrove = porous * smoothstep(.006, .08, grove);
  float crownNoise = tn(vWPos.xz * 0.092);
  gCanopy = smoothstep(0.35, 0.70, floorMask.r) * soil;
  float groundLuma = dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722));
  // Disturbed ground at developed edges. The two footprint scales separate
  // a building's contact shadow from weathering across the block. Keep
  // vegetation, clear-cut scars, steep rock, paving and shore sand intact.
  vec2 uvBlock = (vWPos.xz - uBlockRect.xy) * uBlockRect.z;
  float strength = blockWeight(uvBlock) * soil * (1. - gCanopy) * (1. - floorMask.y);
  if (strength > .001 && uInfoOn < .5) {
    float contact = textureLod(uBlockMap, uvBlock, 2.4).g;
    float urban = smoothstep(.005, .165, textureLod(uBlockMap, uvBlock, 4.).g);
    float track = tn(vWPos.xz * .094 + 3.) * .56 + b.a * .44;
    float aggregate = smoothstep(.34, .63, track + .25 * contact);
    vec3 ballast = vec3(.13,.111,.088) * (.56 + .74 * b.a + .52 * (a.a - .5) * fadeFine);
    vec3 urbanSoil = mix(diffuseColor.rgb * vec3(.63,.76,.73), ballast, aggregate);
    diffuseColor.rgb = mix(diffuseColor.rgb, urbanSoil, urban * strength);
    diffuseColor.rgb *= 1. - .54 * strength * smoothstep(.03, .60, contact);
    groundLuma = dot(diffuseColor.rgb, vec3(.2126,.7152,.0722));
  }
  vec3 understory = mix(diffuseColor.rgb, vec3(groundLuma), 0.38);
  understory *= mix(vec3(0.91, 0.98, 1.02), vec3(1.03, 0.97, 0.83), crownNoise);
  understory *= groundLuma * mix(0.55, 0.65, crownNoise) / max(0.001, dot(understory, vec3(0.2126, 0.7152, 0.0722)));
  diffuseColor.rgb = mix(diffuseColor.rgb, understory, gCanopy);
  float cleared = smoothstep(0.04, 0.65, floorMask.g) * soil * (1.0 - 0.75 * gCanopy);
  if (cleared > 0.005) {
    vec3 litter = mix(vec3(0.072, 0.042, 0.020), vec3(0.16, 0.10, 0.048), tn(vWPos.xz * 0.32));
    // Faded slivers of logging slash in the exposed soil, resolved only
    // within street view to keep subpixel marks off distant hills.
    float slash = smoothstep(0.73, 0.88, tn(vec2(vWPos.x + 0.62*vWPos.z, vWPos.z - 0.62*vWPos.x) * vec2(0.8, 4.2)));
    litter += vec3(0.10, 0.065, 0.024) * slash * fadeFine;
    diffuseColor.rgb = mix(diffuseColor.rgb, litter, cleared * 0.85);
  }
  // wildflowers: a Golden Coast superbloom, phlox and daisies in the hollers,
  // tickseed in the Florida grass. Dots up close, a haze of color from afar.
  if (uFlowers > 0.003) {
    float dens = uFlowers * smoothstep(0.55, 0.9, w.x) * smoothstep(0.3, 1.2, vWPos.y)
               * smoothstep(0.32, 0.72, tn(vWPos.xz * 0.012 + 7.0) * 0.72 + tn(vWPos.xz * 0.061 + 2.0) * 0.28);
    // each drift is mostly one flower, so from afar a field reads poppy-orange or
    // lupine-purple instead of averaging out to brown
    float fdrift = mix(0.1, 0.9, smoothstep(0.36, 0.64, tn(vWPos.xz * 0.021 + 3.0) * 0.8 + tn(vWPos.xz * 0.083 + 1.0) * 0.2));
    vec3 fA, fB, fC;
    if (uFlowerMap < 0.5) { fA = vec3(0.49, 0.31, 0.52); fB = vec3(0.75, 0.63, 0.22); fC = vec3(0.78, 0.77, 0.7); } // phlox, buttercups, daisies
    else if (uFlowerMap < 1.5) { fA = vec3(0.8, 0.34, 0.17); fB = vec3(0.43, 0.34, 0.64); fC = vec3(0.77, 0.65, 0.23); } // poppies, lupine, goldfields
    else { fA = vec3(0.77, 0.64, 0.21); fB = vec3(0.48, 0.33, 0.59); fC = fA; } // tickseed, blazing star
    vec2 fp = vWPos.xz / 1.1;
    vec2 fcell = floor(fp);
    float fh = th(fcell), fk = th(fcell + 17.3);
    vec2 fo = fract(fp) - 0.5 - (vec2(th(fcell + 3.1), th(fcell + 5.7)) - 0.5) * 0.5;
    vec3 fcol = fk > 0.9 ? fC : th(fcell + 9.1) < fdrift ? fB : fA;
    vec3 ffarCol = mix(mix(fA, fB, fdrift), fC, 0.1);
    fcol *= fcol;
    ffarCol *= ffarCol;
    float fdot = step(1.0 - dens * 0.35, fh) * smoothstep(0.25, 0.12, length(fo));
    float ffar = smoothstep(0.25, 0.9, fwidth(vWPos.x));
    float fmott = clamp(0.3 + 0.95 * tn(vWPos.xz * 0.11 + 5.0), 0.0, 1.0); // clumps, so far fields aren't flat paint
    diffuseColor.rgb = mix(diffuseColor.rgb, mix(fcol, ffarCol, ffar), mix(fdot, dens * 0.24 * fmott, ffar));
  }
  // snow settles on flat-ish ground above the snow line, patchy at the edges
  vec3 wN = gWN;
  float patchy = tn(vWPos.xz * 0.05) * 0.5 + macro * 0.5;
  gSnow = uSnow * smoothstep(0.5, 0.82, wN.y) * smoothstep(uSnowLine - 30.0, uSnowLine + 60.0, vWPos.y)
        * smoothstep(0.15, 0.6, vWPos.y) * smoothstep(0.0, 0.35, uSnow * 1.2 - (1.0 - patchy) * 0.6);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.92, 0.97), gSnow);
  gDetailH *= 1.0 - gSnow * 0.8;
  diffuseColor.rgb *= 1.0 - uWet * 0.3 * (1.0 - gSnow);
  // puddles gather in the flats (and on dirt and paving) once the ground is soaked
  gPuddle = uPuddle * (1.0 - gSnow) * smoothstep(0.96, 0.995, wN.y)
          * smoothstep(0.62, 0.74, tn(vWPos.xz * 0.11) * 0.7 + tn(vWPos.xz * 0.47) * 0.3 + w.y * 0.1 + w.z * 0.08);
  diffuseColor.rgb *= 1.0 - gPuddle * 0.45;
  gDetailH *= 1.0 - gPuddle;
  // the bank at the waterline: dark, smooth wet ground whose upper edge is irregular (the height it reaches wanders with
  // noise, so the wet margin is a ragged strip and not a contour line), with a paler dry crust just above it
  gShoreWet = 0.0;
  if (vWPos.y < 1.2) {
    float wn = tn(vWPos.xz * 0.85) * 0.5 + tn(vWPos.xz * 0.19 + 3.7) * 0.35 + tn(vWPos.xz * 3.1 + 9.1) * 0.15;
    float wetTop = 0.03 + 0.5 * wn;
    // (fading out over the first 2.6 m of depth: a hard cut-off there showed through the shallows as angular patches)
    gShoreWet = (1.0 - smoothstep(wetTop * 0.5, wetTop + 0.1, vWPos.y)) * smoothstep(-2.6, -1.3, vWPos.y) * (1.0 - gSnow);
    float crust = smoothstep(wetTop + 0.05, wetTop + 0.3, vWPos.y) * (1.0 - smoothstep(wetTop + 0.3, wetTop + 0.9, vWPos.y)) * (1.0 - gSnow);
    diffuseColor.rgb *= 1.0 - 0.42 * gShoreWet;
    diffuseColor.rgb *= 1.0 + 0.1 * crust * w.y;
  }
}`,
        )
        .replace('#include <lights_pars_begin>', `#include <lights_pars_begin>
${DISTANT_FOREST_LIGHT}`)
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= mix(1.0, 0.52, gCanopy * (1.0 - gSnow));')
        .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor = mix(roughnessFactor, 0.45, uWet * 0.7 * (1.0 - gSnow));\nroughnessFactor = mix(roughnessFactor, 0.06, gPuddle);\nroughnessFactor = mix(roughnessFactor, 0.5, gShoreWet * 0.65);')
        .replace(
          '#include <opaque_fragment>',
          `{
  // puddles mirror the sky, with raindrop rings while it pours
  vec3 tv = normalize(cameraPosition - vWPos);
  float fres = 0.04 + 0.96 * pow(1.0 - clamp(tv.y, 0.0, 1.0), 5.0);
  float ring = 0.0;
  if (uRainAmt > 0.01 && gPuddle > 0.01) {
    vec2 rp = vWPos.xz * 1.4; vec2 rc = floor(rp);
    float rt = fract(uAtmoTime * 1.3 + th(rc));
    float rd = length(fract(rp) - 0.5 - (vec2(th(rc + 1.7), th(rc + 2.9)) - 0.5) * 0.4);
    ring = smoothstep(0.05, 0.0, abs(rd - rt * 0.45)) * (1.0 - rt) * min(uRainAmt, 1.0);
  }
  outgoingLight = mix(outgoingLight, uSkyRefl * (0.55 + ring), gPuddle * (0.2 + 0.4 * fres));
}
outgoingLight = distantForestLight(outgoingLight, .96 * gGrove * smoothstep(360., 690., length(vViewPosition)) * (1. - gSnow));
if (uLandOn > 0.0) {
  // land you don't own yet: dimmer and a bit washed out
  float own = texture(tLand, vWPos.xz / ${WORLD.toFixed(1)} + 0.5).r;
  float lumL = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
  outgoingLight = mix(mix(outgoingLight, vec3(lumL), 0.35) * 0.62, outgoingLight, mix(1.0, own, uLandOn));
}
if (uInfoOn > 0.0) {
  // info view: grey the world, then paint the data on top (lit, so hills still read)
  vec4 inf = texture(tInfo, vWPos.xz / ${WORLD.toFixed(1)} + 0.5);
  float lum = dot(outgoingLight, vec3(0.299, 0.587, 0.114));
  vec3 grey = vec3(lum) * 0.7 + 0.02;
  float lit = clamp(lum * 3.0, 0.35, 1.2);
  outgoingLight = mix(outgoingLight, mix(grey, inf.rgb * lit, inf.a), uInfoOn);
}
#include <opaque_fragment>`,
        )
        .replace('#include <lights_fragment_end>', cloudShadowChunk('vWPos'))
        .replace(
          '#include <normal_fragment_maps>',
          `#include <normal_fragment_maps>
{
  vec3 pos = -vViewPosition;
  vec3 dpdx = dFdx(pos), dpdy = dFdy(pos);
  float hdx = dFdx(gDetailH), hdy = dFdy(gDetailH);
  vec3 r1 = cross(dpdy, normal), r2 = cross(normal, dpdx);
  float det = dot(dpdx, r1);
  vec3 grad = sign(det) * (hdx * r1 + hdy * r2);
  normal = normalize(abs(det) * normal - grad * 0.9);
}`,
        );
    };
    return mat;
  }

  // ---------------------------------------------------------------- sampling
  h(x: number, z: number): number {
    const fx = clamp((x + HALF) / HM_STEP, 0, HM_N - 1.001);
    const fz = clamp((z + HALF) / HM_STEP, 0, HM_N - 1.001);
    const i = Math.floor(fx), j = Math.floor(fz);
    const tx = fx - i, tz = fz - j;
    const H = this.heights;
    const a = H[j * HM_N + i], b = H[j * HM_N + i + 1], c = H[(j + 1) * HM_N + i], d = H[(j + 1) * HM_N + i + 1];
    return lerp(lerp(a, b, tx), lerp(c, d, tx), tz);
  }

  slope(x: number, z: number): number {
    const e = HM_STEP;
    const dx = (this.h(x + e, z) - this.h(x - e, z)) / (2 * e);
    const dz = (this.h(x, z + e) - this.h(x, z - e)) / (2 * e);
    return Math.hypot(dx, dz);
  }

  coverAt(x: number, z: number): number {
    const i = clamp(Math.round((x + HALF) / HM_STEP), 0, HM_N - 1);
    const j = clamp(Math.round((z + HALF) / HM_STEP), 0, HM_N - 1);
    return this.cover[j * HM_N + i];
  }

  paintAt(x: number, z: number): Paint {
    const i = clamp(Math.round((x + HALF) / HM_STEP), 0, HM_N - 1);
    const j = clamp(Math.round((z + HALF) / HM_STEP), 0, HM_N - 1);
    return this.paint[j * HM_N + i] as Paint;
  }

  inBounds(x: number, z: number, margin = 0): boolean {
    return x > -HALF + margin && x < HALF - margin && z > -HALF + margin && z < HALF - margin;
  }

  // ---------------------------------------------------------------- editing
  // The heightfield has four metres between samples. A road and an elevated
  // shop can share a triangle, leaving a bank across the sidewalk. Keep the
  // excavation under the steps in the displayed mesh only. Adjacent sites
  // can share a vertex, so removing one must preserve the other's cut.
  private readonly footings = new Map<number, Map<number, number>>();
  private readonly footingSites = new Map<number, number[]>();

  setFooting(site: number, cuts?: ReadonlyMap<number, number>) {
    const previous = this.footingSites.get(site);
    if (previous) {
      for (const id of previous) {
        const levels = this.footings.get(id)!;
        if (levels.get(site) !== cuts?.get(id)) this.markDirty(id % HM_N, Math.floor(id / HM_N));
        levels.delete(site);
        if (!levels.size) this.footings.delete(id);
      }
      this.footingSites.delete(site);
    }
    if (!cuts?.size) return;
    for (const [id, y] of cuts) {
      let levels = this.footings.get(id);
      if (!levels) this.footings.set(id, levels = new Map());
      levels.set(site, y);
      if (!previous?.includes(id)) this.markDirty(id % HM_N, Math.floor(id / HM_N));
    }
    this.footingSites.set(site, [...cuts.keys()]);
  }

  private markDirty(i: number, j: number) {
    const cx = clamp(Math.floor(i / CQ), 0, CN - 1);
    const cz = clamp(Math.floor(j / CQ), 0, CN - 1);
    this.dirty.add(cz * CN + cx);
    if (i % CQ === 0 && i > 0) this.dirty.add(cz * CN + cx - 1);
    if (j % CQ === 0 && j > 0) this.dirty.add((cz - 1) * CN + cx);
    if (i % CQ === 0 && j % CQ === 0 && i > 0 && j > 0) this.dirty.add((cz - 1) * CN + cx - 1);
  }

  private markTex(j: number) {
    if (!this.texRows) this.texRows = [j, j];
    else {
      this.texRows[0] = Math.min(this.texRows[0], j);
      this.texRows[1] = Math.max(this.texRows[1], j);
    }
  }

  // codex:terraform begin
  /** Apply a bounded brush batch. Height changes are visible to h() immediately;
   * mesh rebuilding is spread across later flush() calls. */
  editHeights(edits: readonly { id: number; height: number; paint?: Paint }[]) {
    if (!edits.length) return;
    this.surfaceVersion++;
    let i0 = HM_N, i1 = -1, j0 = HM_N, j1 = -1;
    for (const e of edits) {
      const j = Math.floor(e.id / HM_N), i = e.id - j * HM_N;
      if (i < 0 || i >= HM_N || j < 0 || j >= HM_N) continue;
      i0 = Math.min(i0, i); i1 = Math.max(i1, i); j0 = Math.min(j0, j); j1 = Math.max(j1, j);
      const before = this.heights[e.id];
      if (Math.abs(before - e.height) < 0.001 && (e.paint === undefined || this.paint[e.id] === e.paint)) continue;
      this.heights[e.id] = e.height;
      if (e.paint !== undefined) this.paint[e.id] = e.paint;
      this.markDirty(i, j);
      this.markTex(j);
    }
    if (i1 >= 0) this.onReshape?.(i0 * HM_STEP - HALF - HM_STEP, j0 * HM_STEP - HALF - HM_STEP, i1 * HM_STEP - HALF + HM_STEP, j1 * HM_STEP - HALF + HM_STEP);
  }
  // codex:terraform end

  forEachIn(minX: number, minZ: number, maxX: number, maxZ: number, fn: (i: number, j: number, x: number, z: number, id: number) => void) {
    const i0 = clamp(Math.floor((minX + HALF) / HM_STEP), 0, HM_N - 1);
    const i1 = clamp(Math.ceil((maxX + HALF) / HM_STEP), 0, HM_N - 1);
    const j0 = clamp(Math.floor((minZ + HALF) / HM_STEP), 0, HM_N - 1);
    const j1 = clamp(Math.ceil((maxZ + HALF) / HM_STEP), 0, HM_N - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) fn(i, j, i * HM_STEP - HALF, j * HM_STEP - HALF, j * HM_N + i);
  }

  /** Cut high ground and fill low ground under a road; deep gaps stay open for bridges. */
  gradeRoad(pts: V2[], hs: number[], halfWidth: number, fillMax = 14) {
    this.surfaceVersion++;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    // a road over a deep dip gets an embankment wide enough to stand on
    // (fill used to stop at 4.5 m, leaving a slab hanging in the air)
    let fill = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = pts[k];
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
      const h = this.h(p.x, p.z);
      if (h > WATER - 0.5) fill = Math.max(fill, Math.min(fillMax, hs[k] - 0.35 - h));
    }
    const margin = 10 + clamp(fill * 1.2, 0, 16);
    const R = halfWidth + margin;
    this.forEachIn(minX - R, minZ - R, maxX + R, maxZ + R, (i, j, x, z, id) => {
      let bd = Infinity, bh = 0;
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1];
        const abx = b.x - a.x, abz = b.z - a.z;
        const l2 = abx * abx + abz * abz || 1;
        let t = ((x - a.x) * abx + (z - a.z) * abz) / l2;
        t = t < 0 ? 0 : t > 1 ? 1 : t;
        const px = a.x + abx * t - x, pz = a.z + abz * t - z;
        const d = px * px + pz * pz;
        if (d < bd) { bd = d; bh = lerp(hs[k], hs[k + 1], t); }
      }
      const d = Math.sqrt(bd);
      if (d > R) return;
      const target = bh - 0.35;
      const cur = this.heights[id];
      const w = 1 - smoothstep(halfWidth + 1, R, d);
      let next = cur;
      // cutting stops at another road's bed: a street cut into a slope beside a
      // junction dug out the ground under the neighbouring road's end
      if (cur > target) {
        next = lerp(cur, target, w);
        // (under this road's own pavement it always cuts: a road is never buried)
        if (d > halfWidth + 0.5 && this.roadMask[id] && this.roadBed[id] > next) next = Math.min(cur, this.roadBed[id]);
      }
      // never pile fill onto another road's bed (neighbouring segments at a
      // junction or a crossing on a slope): that's what buried roads in hillsides
      else if (!this.roadMask[id] && target - cur < fillMax && cur > WATER - 0.5) next = lerp(cur, target, w * 0.95);
      if (next !== cur) {
        this.heights[id] = next;
        this.markDirty(i, j);
        if (cur < 1.5 || next < 1.5) this.markTex(j);
      }
      if (d < halfWidth + 2.5 && Number.isNaN(this.roadBed[id])) {
        this.roadBed[id] = target;
        if (this.roadMask[id] && next > target) this.markDirty(i, j);
      }
      if (d < halfWidth + 2.5 && !this.roadMask[id]) {
        this.roadMask[id] = 1;
        const ch = this.chunks[clamp(Math.floor(j / CQ), 0, CN - 1) * CN + clamp(Math.floor(i / CQ), 0, CN - 1)];
        if (ch) ch.roads++;
        this.markDirty(i, j);
      }
      if (d < halfWidth + 3 && this.paint[id] === Paint.None) {
        this.paint[id] = Paint.Dirt;
        this.markDirty(i, j);
      }
    });
    this.onReshape?.(minX - R, minZ - R, maxX + R, maxZ + R);
  }

  /** a road is gone: its bed no longer stops another road's cut */
  forgetRoad(pts: V2[], halfWidth: number) {
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of pts) { minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x); minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z); }
    const R = halfWidth + 2.5;
    this.forEachIn(minX - R, minZ - R, maxX + R, maxZ + R, (i, j, x, z, id) => {
      for (let k = 0; k < pts.length - 1; k++) {
        const a = pts[k], b = pts[k + 1], abx = b.x - a.x, abz = b.z - a.z, l2 = abx * abx + abz * abz || 1;
        const t = clamp(((x - a.x) * abx + (z - a.z) * abz) / l2, 0, 1);
        if (Math.hypot(a.x + abx * t - x, a.z + abz * t - z) < R) {
          if (this.heights[id] > this.roadBed[id]) this.markDirty(i, j);
          this.roadBed[id] = NaN;
          return;
        }
      }
    });
  }

  /**
   * Level a building pad: the footprint goes exactly to `height`, and the
   * ground around it meets the natural slope in an embankment (cut into the
   * hill, fill below it) about twice as wide as the pad is deep, 6-24 m.
   * Road beds nearby are left alone. Returns the embankment width.
   */
  flattenLot(corners: V2[], height: number, paint: Paint): number {
    this.surfaceVersion++;
    let minX = Infinity, minZ = Infinity, maxX = -Infinity, maxZ = -Infinity;
    for (const p of corners) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minZ = Math.min(minZ, p.z); maxZ = Math.max(maxZ, p.z);
    }
    let dh = 0;
    this.forEachIn(minX - 2, minZ - 2, maxX + 2, maxZ + 2, (_i, _j, x, z, id) => {
      if (sdPoly({ x, z }, corners) <= 2) dh = Math.max(dh, Math.abs(this.heights[id] - height));
    });
    const feather = clamp(dh * 2, 6, 24);
    this.forEachIn(minX - feather, minZ - feather, maxX + feather, maxZ + feather, (i, j, x, z, id) => {
      const d = sdPoly({ x, z }, corners);
      if (d > feather) return;
      // outside the pad, never regrade a road bed (it would bury or undercut the road)
      if (d > 0.5 && this.roadMask[id]) return;
      const w = d <= 0.5 ? 1 : 1 - smoothstep(0.5, feather, d);
      const cur = this.heights[id];
      const next = lerp(cur, height, w);
      if (Math.abs(next - cur) > 0.01) {
        this.heights[id] = next;
        if (cur < 1.5 || next < 1.5) this.markTex(j);
      }
      if (d < 0.5 && paint !== Paint.None && this.paint[id] !== Paint.Paved) this.paint[id] = paint;
      this.markDirty(i, j);
    });
    this.onReshape?.(minX - feather, minZ - feather, maxX + feather, maxZ + feather);
    return feather;
  }

  paintCircle(x: number, z: number, r: number, p: Paint) {
    this.surfaceVersion++;
    this.forEachIn(x - r, z - r, x + r, z + r, (i, j, px, pz, id) => {
      if ((px - x) ** 2 + (pz - z) ** 2 < r * r) {
        this.paint[id] = p;
        this.markDirty(i, j);
      }
    });
  }

  /** Push pending edits to the GPU. Call once per frame. */
  flush() {
    if (this.dirty.size) {
      // codex:terraform begin - at most two edited chunks rebuild per frame.
      for (const k of Array.from(this.dirty).slice(0, 2)) {
        const ch = this.chunks[k];
        for (let l = 0; l < 4; l++) { ch.geos[l]?.dispose(); ch.geos[l] = null; }
        const lod = ch.lod;
        ch.lod = -1;
        this.setLod(ch, lod);
        this.dirty.delete(k);
      }
      // codex:terraform end
    }
    if (this.texRows) {
      const data = this.heightTex.image.data as Uint16Array;
      const [a, b] = this.texRows;
      for (let i = a * HM_N; i < (b + 1) * HM_N; i++) data[i] = THREE.DataUtils.toHalfFloat(this.heights[i]);
      this.heightTex.needsUpdate = true;
      this.texRows = null;
    }
  }

  /** Pick each chunk's detail level from the camera distance. */
  updateLOD(cam: THREE.Vector3) {
    this.builtThisFrame = 0;
    const [d0, d1, d2] = this.lodDist;
    const size = CQ * HM_STEP;
    // switch cached levels immediately; build missing ones nearest-first so the
    // ground under the camera sharpens first after a jump
    const pending: { ch: Chunk; want: number; d: number }[] = [];
    for (const ch of this.chunks) {
      const minX = ch.cx * size - HALF, minZ = ch.cz * size - HALF;
      const dx = Math.max(minX - cam.x, 0, cam.x - (minX + size));
      const dz = Math.max(minZ - cam.z, 0, cam.z - (minZ + size));
      const dy = Math.max(ch.minY - cam.y, 0, cam.y - ch.maxY);
      // chunks with roads keep full detail farther out (road cuts are narrow)
      // From street level keep fine road cuts. High above a chunk the
      // camera sees their footprint shrink along both screen axes.
      const overview = smoothstep(65, 275, dy);
      const d = Math.hypot(dx, dy * (0.7 + 6 * overview), dz)
        * (ch.roads ? 0.6 + 0.4 * overview : 1);
      const want = d < d0 ? 0 : d < d1 ? 1 : d < d2 ? 2 : 3;
      if (want === ch.lod) continue;
      if (ch.geos[want]) this.setLod(ch, want);
      else pending.push({ ch, want, d });
    }
    if (!pending.length) return;
    pending.sort((a, b) => a.d - b.d);
    const budget = pending.length > 12 ? 6 : 3;
    for (let k = 0; k < Math.min(budget, pending.length); k++) this.setLod(pending[k].ch, pending[k].want);
  }

  private setLod(ch: Chunk, lod: number) {
    if (ch.lod === lod && ch.geos[lod]) return;
    if (!ch.geos[lod]) {
      ch.geos[lod] = this.buildChunk(ch, lod);
      if (lod === 3) {
        if (ch.coarseGeometry === undefined) {
          ch.coarseGeometry = this.coarseChunks.addGeometry(ch.geos[lod]!);
          ch.coarseInstance = this.coarseChunks.addInstance(ch.coarseGeometry);
        } else {
          this.coarseChunks.setGeometryAt(ch.coarseGeometry, ch.geos[lod]!);
        }
      }
      this.builtThisFrame++;
    }
    this.coarseChunks.setVisibleAt(ch.coarseInstance!, lod === 3);
    ch.mesh.visible = lod !== 3;
    ch.mesh.geometry = ch.geos[lod]!;
    ch.lod = lod;
    for (const notify of this.drawnChunkListeners) notify(ch.cx * CQ * HM_STEP - HALF, ch.cz * CQ * HM_STEP - HALF, CQ * HM_STEP);
  }

  /** Height on the two triangles actually submitted at this location, including
   * smoothed ridge crests and road cuts in the distant mesh. */
  renderedHeight(x: number, z: number): number {
    const gx = clamp((x + HALF) / HM_STEP, 0, HM_N - 1.000001);
    const gz = clamp((z + HALF) / HM_STEP, 0, HM_N - 1.000001);
    const cx = Math.floor(gx / CQ), cz = Math.floor(gz / CQ), chunk = this.chunks[cz * CN + cx];
    const step = LOD_STEPS[chunk.lod], n = CQ / step + 1;
    const u = (gx - cx * CQ) / step, v = (gz - cz * CQ) / step;
    const i = Math.floor(u), j = Math.floor(v), dx = u - i, dz = v - j;
    const height = chunk.mesh.geometry.attributes.position.array, offset = 3 * (j * n + i) + 1;
    const b = height[offset + 3], c = height[offset + 3*n];
    if (dx + dz <= 1) {
      const a = height[offset];
      return a + (b-a)*dx + (c-a)*dz;
    }
    const d = height[offset + 3*n + 3];
    return d + (c-d)*(1-dx) + (b-d)*(1-dz);
  }

  // ---------------------------------------------------------------- meshes
  private shade(i: number, j: number, col: THREE.Color, mats: number[], lod = 0, paintDelta?: number[]) {
    if (paintDelta) paintDelta.fill(0);
    const id = j * HM_N + i;
    const h = this.heights[id];
    const P = this.pal;
    const x = i * HM_STEP - HALF;
    const c = this.cover[id];
    const r = hash2(i, j, 5);
    const mapId = this.map.def.id;
    const H = this.heights;
    const hl = H[j * HM_N + Math.max(0, i - 1)], hr = H[j * HM_N + Math.min(HM_N - 1, i + 1)];
    const hu = H[Math.max(0, j - 1) * HM_N + i], hd = H[Math.min(HM_N - 1, j + 1) * HM_N + i];
    const slope = Math.hypot(hr - hl, hd - hu) / (2 * HM_STEP);
    let grass = 1, dirt = 0, rock = 0, sand = 0;
    if (h < WATER - 0.05) {
      col.copy(P.seabed).lerp(P.deepSeabed, smoothstep(0.3, 12, -h));
      grass = 0;
      if (mapId === 'appalachia') dirt = 1;
      else sand = 1;
    } else {
      if (mapId === 'norcal') col.copy(P.grass2).lerp(P.grass, smoothstep(0.35, 0.8, c));
      else col.copy(P.grass).lerp(P.grass2, smoothstep(0.3, 0.9, c) * 0.4);
      let forest = 0;
      if (mapId === 'appalachia' && c > 0.36 && h > 1.3) forest = 0.6;
      if (mapId === 'norcal' && x > 1500 && h > 120) forest = 0.75;
      if (mapId === 'florida' && c > 0.62) forest = 0.4;
      if (forest) {
        col.lerp(P.forest, forest);
        dirt += forest * 0.8;
        grass -= forest * 0.5;
      }
      if (mapId === 'florida' && h < 0.95 && h > 0) col.lerp(P.marsh, smoothstep(0.95, 0.4, h));
      const shoreBand = mapId === 'appalachia' ? 1.5 : mapId === 'florida' ? 0.3 : 4.2;
      // an uneven bank of mud and wet sand (real beaches come from map.sand below), not a
      // uniform bright band along every river (playtest 5: "a less uniformly bright shoreline")
      // (and it varies along the bank, in patches of a few tens of metres: a bar here, a cut bank there, instead of one
      // width all the way along; GRAPHICS ONLY, colours, not heights)
      // Above the maximum possible bank height the shoreline noise has zero influence.
      if (h < shoreBand * 1.6 * (0.55 + 0.9 * c)) {
        const zw = j * HM_STEP - HALF;
        const irr = 0.4 + 1.2 * (bankNoise(x, zw, 46, 41) * 0.65 + bankNoise(x, zw, 15, 43) * 0.35);
        const band = shoreBand * (0.55 + 0.9 * c) * irr;
        if (h < band) {
          const t = smoothstep(band, band * 0.3, h);
          col.lerp(mapId === 'appalachia' ? P.mud : tmpA.copy(P.sand).lerp(P.mud, 0.3 + 0.45 * r), t);
          if (mapId === 'appalachia') dirt += t * 1.5;
          else sand += t * 2;
        }
      }
      if (this.map.sand && h < 9) {
        const beachy = this.map.sand(x, j * HM_STEP - HALF) * smoothstep(9, 3, h);
        if (beachy > 0.01) {
          col.lerp(P.sand, beachy);
          sand += beachy * 2;
          grass -= beachy;
        }
      }
      const rk = smoothstep(0.55, 1.1, slope) * 0.9;
      col.lerp(P.rock, rk);
      rock += rk * 2.5;
      if (this.map.stackShoreX && x < this.map.stackShoreX[j] - 16) {
        // Intertidal rock stays dark and wet. Bedding planes vary with world elevation and dip.
        const wet = 1 - smoothstep(.8, 4.8, h);
        const bed = .5 + .5 * Math.cos(h * 1.34 + x * .04 + j * HM_STEP * .09);
        col.copy(P.rock).multiplyScalar((.84 + .16 * bed) * (1 - .42 * wet));
        grass = 0; dirt = 0; sand = 0; rock = 1;
      }
      const p = this.paint[id];
      if (p === Paint.Dirt) {
        tmpA.setHex(0x86705a);
        if (paintDelta) {
          paintDelta[0] = (tmpA.r - col.r) * 0.7;
          paintDelta[1] = (tmpA.g - col.g) * 0.7;
          paintDelta[2] = (tmpA.b - col.b) * 0.7;
          paintDelta[3] = 1;
        }
        col.lerp(tmpA, 0.7);
        dirt += 2;
      }
      else if (p === Paint.Lawn) {
        // a watered lawn: greener than the land around it but from the same palette,
        // mottled, and blended over the lot's edge cells instead of a hard green slab
        let n = 0;
        for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) if (this.paint[Math.min(HM_N - 1, Math.max(0, j + dj)) * HM_N + Math.min(HM_N - 1, Math.max(0, i + di))] === Paint.Lawn) n++;
        tmpA.copy(P.grass).lerp(LAWN, 0.55).multiplyScalar(0.9 + r * 0.16);
        col.lerp(tmpA, 0.7 * (0.4 + 0.6 * ((n - 1) / 8)));
        grass += 1;
      }
      else if (p === Paint.Paved) { col.lerp(tmpA.setHex(0x5a5a5c), 0.9); rock += 2; }
      else if (p === Paint.Scorched) { col.lerp(tmpA.setHex(0x2a2622), 0.8); dirt += 2; }
    }
    // per-vertex speckle (+-5% at full detail; on the coarse levels each vertex covers a bigger square, so it eases off
    // with distance instead of turning into a chequerboard of 16 or 32 m tiles)
    const speckle = 0.99 + (r - 0.5) * 0.1 * VERTEX_SPECKLE[lod];
    col.multiplyScalar(speckle);
    if (paintDelta) for (let channel = 0; channel < 3; channel++) paintDelta[channel] *= speckle;
    mats[0] = Math.max(0, grass);
    mats[1] = dirt;
    mats[2] = rock;
    mats[3] = sand;
  }

  private buildChunk(ch: Chunk, lod: number): THREE.BufferGeometry {
    const s = LOD_STEPS[lod];
    const n = CQ / s + 1;
    const count = n * n + 4 * n;
    const pos = new Float32Array(count * 3);
    const nor = new Float32Array(count * 3);
    const colr = new Float32Array(count * 3);
    const mats = new Float32Array(count * 4);
    const paintDelta = new Float32Array(count * 4);
    const H = this.heights;
    const col = new THREE.Color();
    const m = [0, 0, 0, 0];
    const paint = [0, 0, 0, 0];
    let minY = Infinity, maxY = -Infinity;
    for (let jj = 0; jj < n; jj++)
      for (let ii = 0; ii < n; ii++) {
        const i = ch.cx * CQ + ii * s, j = ch.cz * CQ + jj * s;
        const k = jj * n + ii;
        // Exact saves restore the simulation heightfield after road grading.
        // Limit just the drawn vertex to its street bed so old fills cannot
        // come back through the asphalt. Missing and removed beds are NaN.
        const id = j * HM_N + i;
        let h = H[id];
        if (this.roadBed[id] < h) h = this.roadBed[id];
        if (this.footings.size) {
          const levels = this.footings.get(id);
          if (levels) for (const level of levels.values()) h = Math.min(h, level);
        }
        if (s > 1 && h > WATER - 0.3) {
          // coarse levels skip samples; keep narrow rivers and creeks from vanishing
          // by pulling a vertex down to the waterline if its block holds water
          const r = s >> 1;
          let lo = h;
          for (let bj = Math.max(0, j - r); bj <= Math.min(HM_N - 1, j + r); bj++)
            for (let bi = Math.max(0, i - r); bi <= Math.min(HM_N - 1, i + r); bi++) lo = Math.min(lo, H[bj * HM_N + bi]);
          if (lo < WATER - 0.2) h = Math.min(h, Math.max(lo, WATER - 1.2));
        }
        if (s > 1 && ch.roads) {
          // coarse triangles span s samples each way; if any road bed lies under
          // them, sink this vertex to the lowest bed height so the surface can't
          // bridge over the cut and bury the road on a hillside
          let lo = Infinity;
          for (let bj = Math.max(0, j - s); bj <= Math.min(HM_N - 1, j + s); bj++)
            for (let bi = Math.max(0, i - s); bi <= Math.min(HM_N - 1, i + s); bi++) {
              const bid = bj * HM_N + bi;
              if (this.roadMask[bid] && H[bid] < lo) lo = H[bid];
            }
          if (lo < h) h = lo - 0.05;
        }
        minY = Math.min(minY, h);
        maxY = Math.max(maxY, h);
        pos[k * 3] = i * HM_STEP - HALF;
        pos[k * 3 + 1] = h;
        pos[k * 3 + 2] = j * HM_STEP - HALF;
        const il = Math.max(0, i - s), ir = Math.min(HM_N - 1, i + s), ju = Math.max(0, j - s), jd = Math.min(HM_N - 1, j + s);
        const nx = (H[j * HM_N + il] - H[j * HM_N + ir]) / ((ir - il) * HM_STEP);
        const nz = (H[ju * HM_N + i] - H[jd * HM_N + i]) / ((jd - ju) * HM_STEP);
        const l = Math.hypot(nx, 1, nz);
        nor[k * 3] = nx / l;
        nor[k * 3 + 1] = 1 / l;
        nor[k * 3 + 2] = nz / l;
        this.shade(i, j, col, m, lod, paint);
        colr[k * 3] = col.r;
        colr[k * 3 + 1] = col.g;
        colr[k * 3 + 2] = col.b;
        mats.set(m, k * 4);
        paintDelta.set(paint, k * 4);
      }
    const { edges, index } = CHUNK_TOPOLOGY[lod];
    let o = n * n;
    const drop = 4 + s * 3;
    for (const e of edges) {
      for (const k of e) {
        pos[o * 3] = pos[k * 3];
        pos[o * 3 + 1] = pos[k * 3 + 1] - drop;
        pos[o * 3 + 2] = pos[k * 3 + 2];
        nor.copyWithin(o * 3, k * 3, k * 3 + 3);
        colr.copyWithin(o * 3, k * 3, k * 3 + 3);
        mats.copyWithin(o * 4, k * 4, k * 4 + 4);
        paintDelta.copyWithin(o * 4, k * 4, k * 4 + 4);
        o++;
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    geo.setAttribute('mats', new THREE.BufferAttribute(mats, 4));
    geo.setAttribute('paintDelta', new THREE.BufferAttribute(paintDelta, 4));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    ch.minY = minY;
    ch.maxY = maxY;
    const x0 = ch.cx * CQ * HM_STEP - HALF, z0 = ch.cz * CQ * HM_STEP - HALF;
    geo.boundingBox = new THREE.Box3(new THREE.Vector3(x0, minY - drop, z0), new THREE.Vector3(x0 + CQ * HM_STEP, maxY, z0 + CQ * HM_STEP));
    geo.boundingSphere = geo.boundingBox.getBoundingSphere(new THREE.Sphere());
    return geo;
  }

  /** Low-res landscape out to the horizon, blended into the map edges. The grid
   *  is fine along the rim (so it meets the terrain) and coarsens outward. */
  private buildHorizon(): THREE.Group {
    const R = HALF * 3.4;
    const side: number[] = [];
    for (let x = 0; x <= HALF; x += 32) side.push(x);
    let x = HALF, st = 32;
    while (x < R) { st = Math.min(st * 1.13, 420); x += st; side.push(Math.min(x, R)); }
    const xs = [...side.slice(1).reverse().map((v) => -v), ...side];
    const n = xs.length;
    const pos = new Float32Array(n * n * 3);
    const colr = new Float32Array(n * n * 3);
    const mats = new Float32Array(n * n * 4);
    const P = this.pal;
    const col = new THREE.Color(), edgeCol = new THREE.Color(), farLand = new THREE.Color(0, 0, 0);
    const m4 = [0, 0, 0, 0];
    // average land color of the map, so the far ring reads as more of the same
    let cnt = 0;
    for (let k = 0; k < 900; k++) {
      const i = Math.floor(hash2(k, 1, 77) * HM_N), j = Math.floor(hash2(k, 2, 77) * HM_N);
      if (this.heights[j * HM_N + i] < 1.5) continue;
      this.shade(i, j, col, m4);
      farLand.add(col);
      cnt++;
    }
    farLand.multiplyScalar(1 / Math.max(1, cnt));
    const gridOf = (v: number) => Math.round((clamp(v, -HALF, HALF) + HALF) / HM_STEP);
    for (let j = 0; j < n; j++)
      for (let i = 0; i < n; i++) {
        const x = xs[i], z = xs[j];
        const k = j * n + i;
        const out = Math.max(Math.abs(x), Math.abs(z)) - HALF;
        let h: number;
        if (out <= 0) h = this.h(x, z);
        else {
          const edge = this.h(clamp(x, -HALF, HALF), clamp(z, -HALF, HALF));
          h = lerp(edge, this.map.far(x, z), smoothstep(0, 700, out));
          // keep clear of the water plane: no land within a hair of y = 0
          if (h < WATER) h = Math.min(h, WATER - 2.5 * smoothstep(0, 300, out));
          else h = Math.max(h, WATER + 1.5 * smoothstep(0, 300, out));
        }
        pos[k * 3] = x;
        pos[k * 3 + 1] = h;
        pos[k * 3 + 2] = z;
        this.shade(Math.min(HM_N - 1, gridOf(x)), Math.min(HM_N - 1, gridOf(z)), edgeCol, m4);
        if (h < WATER) col.copy(P.seabed).lerp(P.deepSeabed, smoothstep(0, 20, -h));
        else {
          const nz = vnoise(x, z, 700, 3);
          col.copy(farLand).multiplyScalar(0.9 + nz * 0.16);
          // patchy forest cover so the far country doesn't read as a lawn
          const f = vnoise(x, z, 520, 11) * 0.65 + vnoise(x, z, 170, 12) * 0.35;
          const id = this.map.def.id;
          const lean = id === 'appalachia' ? 0.38 : id === 'florida' ? 0.5 : x > 1500 ? 0.3 : 0.62;
          col.lerp(P.forest, smoothstep(lean, lean + 0.2, f) * 0.75);
          col.lerp(P.rock, smoothstep(250, 600, h) * 0.5);
        }
        col.lerp(edgeCol, 1 - smoothstep(0, 900, out));
        colr[k * 3] = col.r;
        colr[k * 3 + 1] = col.g;
        colr[k * 3 + 2] = col.b;
        mats[k * 4] = 1;
        mats[k * 4 + 1] = 0.4;
      }
    const index: number[] = [];
    for (let j = 0; j < n - 1; j++)
      for (let i = 0; i < n - 1; i++) {
        if (xs[i] >= -HALF && xs[i + 1] <= HALF && xs[j] >= -HALF && xs[j + 1] <= HALF) continue;
        const a = j * n + i, b = a + 1, c = a + n, d = c + 1;
        index.push(a, c, b, b, c, d);
      }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(colr, 3));
    geo.setAttribute('mats', new THREE.BufferAttribute(mats, 4));
    geo.setAttribute('paintDelta', new THREE.BufferAttribute(new Float32Array(n * n * 4), 4));
    geo.setIndex(index);
    geo.computeVertexNormals();
    const group = new THREE.Group();
    const ring = batchGroundSurface(geo, this.material, 1024);
    ring.receiveShadow = true;
    group.add(ring);
    geo.dispose();
    return group;
  }

  /** March a ray against the heightfield. */
  raycast(origin: THREE.Vector3, dir: THREE.Vector3, maxDist = 30000): THREE.Vector3 | null {
    let t = 0;
    let prevAbove = true;
    const p = new THREE.Vector3();
    let lastT = 0;
    while (t < maxDist) {
      p.copy(origin).addScaledVector(dir, t);
      const inside = this.inBounds(p.x, p.z, -2);
      const ground = inside ? Math.max(this.h(p.x, p.z), WATER) : WATER;
      const above = p.y > ground;
      if (!above && prevAbove && t > 0) {
        let lo = lastT, hi = t;
        for (let k = 0; k < 22; k++) {
          const m = (lo + hi) / 2;
          p.copy(origin).addScaledVector(dir, m);
          const g = this.inBounds(p.x, p.z, -2) ? Math.max(this.h(p.x, p.z), WATER) : WATER;
          if (p.y > g) lo = m;
          else hi = m;
        }
        p.copy(origin).addScaledVector(dir, (lo + hi) / 2);
        return p;
      }
      prevAbove = above;
      lastT = t;
      t += Math.max(2, Math.min(60, (p.y - ground) * 0.5));
    }
    return null;
  }
}

/** Signed distance from point to convex polygon (negative inside). */
export function sdPoly(p: V2, poly: V2[]): number {
  let best = Infinity;
  let pos = true, neg = true;
  for (let k = 0; k < poly.length; k++) {
    const a = poly[k], b = poly[(k + 1) % poly.length];
    const abx = b.x - a.x, abz = b.z - a.z;
    const l2 = abx * abx + abz * abz || 1;
    const t = clamp(((p.x - a.x) * abx + (p.z - a.z) * abz) / l2, 0, 1);
    best = Math.min(best, Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z));
    const c = abx * (p.z - a.z) - abz * (p.x - a.x);
    if (c < 0) pos = false;
    if (c > 0) neg = false;
  }
  return pos || neg ? -best : best;
}

export const WORLD_SIZE = WORLD;
