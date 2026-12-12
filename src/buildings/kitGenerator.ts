// Kit geometry support: the texture-array facade material used by communes,
// city service buildings and construction scaffolds, plus the scaffold model.
// (Zoned buildings, landmarks and billboards come from generator.ts, which has
// its own atlas material; the two geometry formats can't share a batch.)
import * as THREE from 'three';
import { GLOW } from '../config';
import { bindAtmos, CLOUD_GLSL, cloudShadowChunk } from '../world/atmos';
import { facadeTexture, loadSignFonts, SIGN_BASE, T } from './atlas';
import { FINISH_PARS, FINISH_VERTEX, finishTexture, shadeFinish, Finish } from '../art/surfaceDetail';
import { bindLamps, LAMP_PARS, lampAdd } from '../world/nightLights';

// ------------------------------------------------------------------ material
let material: THREE.MeshStandardMaterial | null = null;
const nightUniform = { value: 0 };

/** Material for Kit geometry (texture-array facades): communes, city service buildings, construction scaffolds. */
export function kitMaterial(): THREE.Material {
  if (material) return material;
  const m = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.82, metalness: 0.02 });
  Object.assign(m, { defaultAttributeValues: { color: [1, 1, 1], uv: [0, 0], ambientVisibility: [1] } });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.tFacade = { value: facadeTexture() };
    sh.uniforms.tFinish = { value: finishTexture() };
    sh.uniforms.uNightB = nightUniform;
    sh.uniforms.uGlow = GLOW;
    bindAtmos(sh);
    bindLamps(sh);
    sh.vertexShader = sh.vertexShader
      .replace('#include <common>', '#include <common>\nattribute float tile;\nvarying float vTile;\nvarying vec2 vUvT;\nvarying vec3 vBW;\nvarying float vKitH;')
      .replace('#include <common>', '#include <common>\nattribute float ambientVisibility;\nvarying float vAmbientVisibility, vFinishWear;')
      .replace('#include <color_vertex>', '#include <color_vertex>\n' + FINISH_VERTEX)
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvTile = tile;\nvUvT = uv;')
      .replace(
        '#include <project_vertex>',
        `#include <project_vertex>
{
  vec4 bw = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  bw = batchingMatrix * bw;
#endif
  vBW = (modelMatrix * bw).xyz;
  vKitH = transformed.y;
}`,
      );
    sh.fragmentShader = sh.fragmentShader
      .replace(
        '#include <common>',
        `#include <common>
precision highp sampler2DArray;
uniform sampler2DArray tFacade;
${FINISH_PARS}
uniform float uNightB, uSnow, uSnowLine, uWet, uGlow;
varying float vKitH;
${LAMP_PARS}
varying float vTile;
varying vec2 vUvT;
varying vec3 vBW;
${CLOUD_GLSL}
float gGlass, gGlow, gSign;
vec3 gTex;
float bh(vec3 p) { vec3 p3 = fract(p * 0.1031); p3 += dot(p3, p3.zyx + 31.32); return fract((p3.x + p3.y) * p3.z); }`,
      )
      .replace(
        '#include <color_fragment>',
        `#include <color_fragment>
{
  float tl = floor(vTile + 0.5);
  gSign = step(${SIGN_BASE}.0 - 0.5, tl);
  vec2 tuv = gSign > 0.5 ? clamp(vUvT, vec2(0.004), vec2(0.996)) : fract(vUvT);
  vec4 tx = textureGrad(tFacade, vec3(tuv, tl), dFdx(vUvT), dFdy(vUvT));
  gTex = tx.rgb;
  gGlass = gSign > 0.5 ? 0.0 : smoothstep(0.2, 0.5, tx.a);
  gGlow = gSign > 0.5 ? 0.0 : smoothstep(0.6, 0.9, tx.a);
  // glass and signs keep their own color; walls/roofs are tinted by vertex color
  diffuseColor.rgb = mix(diffuseColor.rgb * tx.rgb, tx.rgb, max(gGlass, gSign));
#ifdef FLAT_SHADED
  vec3 wN = vec3(0.0, 1.0, 0.0); // an empty BatchedMesh compiles without normals
#else
  vec3 wN = normalize((vec4(vNormal, 0.0) * viewMatrix).xyz);
#endif
  float sn = uSnow * smoothstep(0.55, 0.9, wN.y) * smoothstep(uSnowLine - 30.0, uSnowLine + 60.0, vBW.y) * (1.0 - gSign);
  diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.9, 0.92, 0.96), sn * 0.9);
  diffuseColor.rgb *= 1.0 - uWet * 0.2 * smoothstep(0.5, 0.9, wN.y) * (1.0 - sn);
}`,
      )
      .replace('#include <normal_fragment_maps>', `#include <normal_fragment_maps>
        const float kitFinishes[30] = float[30](
          ${[Finish.concrete,Finish.siding,Finish.brick,Finish.siding,Finish.concrete,Finish.glass,Finish.panel,Finish.shingles,Finish.roof,Finish.panel,
              Finish.plain,Finish.concrete,Finish.plain,Finish.panel,Finish.siding,Finish.concrete,Finish.plain,Finish.glass,Finish.panel,Finish.siding,
              Finish.plain,Finish.plain,Finish.plain,Finish.siding,Finish.plain,Finish.glass,Finish.plain,Finish.plain,Finish.brick,Finish.shingles].map(n => n.toFixed(1)).join(',')});
        ${shadeFinish('vBW', 'vKitH', 'gSign > 0.5 ? 0.0 : (gGlass > 0.5 ? 1.0 : kitFinishes[clamp(int(vTile + 0.5), 0, 29)])')}
        roughnessFactor = mix(roughnessFactor, 0.35, uWet * 0.6 * (1.0 - gGlass));
        metalnessFactor = mix(metalnessFactor, 0.35, gGlass);`)
      .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vAmbientVisibility * finishAO;')
      .replace(
        '#include <emissivemap_fragment>',
        `#include <emissivemap_fragment>
{
  // lit windows: each ~3 m cell decides on its own; warm rooms, and a few warm-white ones (linear
  // light: on screen amber 255,188,124 and 255,220,178; was a pale 1, 0.72, 0.42 and a cool
  // 0.78, 0.88, 1.0; owner, "cozy warm night lights")
  vec3 cell = floor(vBW / 3.1);
  float h = bh(cell);
  float lit = step(h, 0.42);
  vec3 wc = mix(vec3(1.0, 0.5, 0.2), vec3(1.0, 0.72, 0.46), step(0.7, bh(cell + 17.0)));
  totalEmissiveRadiance += wc * gGlow * lit * uNightB * 0.85;
  // lightbox signs: faintly self-lit by day, blazing at night
  float boost = 1.0;
#if defined( USE_COLOR ) || defined( USE_COLOR_ALPHA )
  boost = max(1.0, vColor.r);
#endif
  totalEmissiveRadiance += gTex * gSign * (0.1 + uNightB * 0.75 * boost) * (boost > 1.5 ? 1.8 : 1.0);
  totalEmissiveRadiance *= uGlow;
}`,
      )
      .replace('#include <lights_physical_fragment>', `${lampAdd('vBW', 'clamp(1.0 - vKitH / 3.5, 0.0, 1.0)')}\n#include <lights_physical_fragment>`)
      .replace('#include <lights_fragment_end>', cloudShadowChunk('vBW'));
  };
  m.customProgramCacheKey = () => 'slop-kit-lamps';
  material = m;
  return m;
}

/** 0 = day, 1 = night (window glow, sign glow). */
export function setKitNight(n: number) {
  nightUniform.value = n;
}

/** Load sign fonts and paint the Kit facade texture array. */
export async function loadKitArt(): Promise<void> {
  await loadSignFonts();
  facadeTexture();
}

export { generateConstruction } from './worksite';
