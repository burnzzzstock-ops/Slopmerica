import * as THREE from 'three';
import type { RSeg } from './network';
import { locate, lerp } from '../core/math';

type Apron = { d: number; side: number };
type Inlets = readonly [number, number];
type Span = { count: number; inlets?: Inlets };
const NO_INLET = -10000;

/** One grate per side near the low end of a block. Flat blocks alternate ends. */
export function inletStations(seg: RSeg, start: number, end: number, aprons: Apron[]): Inlets {
  function heightAt(d: number) {
    const { i, f } = locate(seg.samp, d);
    return lerp(seg.hs[i], seg.hs[i + 1], f);
  }
  if (end - start < 17) return [NO_INLET, NO_INLET];
  const fall = heightAt(end) - heightAt(start);
  function station(side: number) {
    const nearStart = Math.abs(fall) > .45 ? fall > 0 : side < 0;
    for (let attempt = 0; attempt < 4; attempt++) {
      const offset = 5.4 + ((seg.id + (side > 0 ? 3 : 0)) % 7) * .48 + attempt * 2;
      if (offset > end - start - 4) break;
      const d = nearStart ? start + offset : end - offset;
      if (aprons.some(drive => drive.side === side && Math.abs(drive.d - d) < 3.3)) continue;
      const { i, f } = locate(seg.samp, d);
      if (lerp(seg.hs[i] - seg.ground[i], seg.hs[i + 1] - seg.ground[i + 1], f) <= 2.6) return d;
    }
    return NO_INLET;
  }
  return [station(-1), station(1)];
}

/** Bends and corner fans share the road material but don't have block drainage stations. */
export function recordInlets(geometry: THREE.BufferGeometry, spans: Span[], fineDetail: boolean) {
  geometry.userData.inletSpans = spans.map(span => [span.count, ...(span.inlets ?? [-20000, -20000])]);
  if (fineDetail) enableInlets(geometry);
}

export function enableInlets(geometry: THREE.BufferGeometry) {
  if (!geometry.userData.inletSpans || geometry.hasAttribute('aInletStation')) return;
  const data = new Float32Array(geometry.getAttribute('position').count * 2);
  let offset = 0;
  for (const [count, left, right] of geometry.userData.inletSpans) {
    for (let i = 0; i < count; i++) { data[offset++] = left; data[offset++] = right; }
  }
  geometry.setAttribute('aInletStation', new THREE.BufferAttribute(data, 2));
}

/** Spun zinc mast, service hatch and inventory tag on the pavement side. */
export function finishStreetMast(material: THREE.MeshStandardMaterial, detailed: () => boolean) {
  const stockProgram = material.customProgramCacheKey();
  material.customProgramCacheKey = () => detailed() ? 'street-mast-zinc' : stockProgram;
  material.onBeforeCompile = shader => {
    if (!detailed()) return;
    shader.vertexShader = shader.vertexShader.replace('#include <common>', '#include <common>\nvarying vec3 vMast;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvMast = position;');
    shader.fragmentShader = shader.fragmentShader.replace('#include <common>', '#include <common>\nvarying vec3 vMast;')
      .replace('#include <color_fragment>', `#include <color_fragment>
        float mastLod = 1. - smoothstep(24., 68., length(vViewPosition));
        float angle = atan(vMast.x, vMast.z + .00001);
        vec2 face = vec2(angle * .12, vMast.y);
        float zinc = sin(vMast.y * 6. + sin(angle * 3.)) * sin(angle * 4. - vMast.y * 1.7);
        float collar = 1. - smoothstep(.17, .205, vMast.y);
        vec2 hatch = abs(face - vec2(0.,.48)) - vec2(.054,.143);
        float hatchEdge = length(max(hatch,0.)) + min(max(hatch.x,hatch.y),0.) - .007;
        float px = max(.001, fwidth(hatchEdge));
        float hatchRim = 1. - smoothstep(.003, .004 + px, abs(hatchEdge));
        float tag = max(abs(face.x)-.033, abs(vMast.y-1.58)-.023);
        float label = 1. - smoothstep(-px,px,tag);
        vec3 galvanized = vec3(.321,.339,.341) * (1. + .082 * zinc - .26 * collar);
        galvanized *= 1. - hatchRim * .52;
        galvanized = mix(galvanized,vec3(.228,.171,.073),label);
        diffuseColor.rgb = mix(diffuseColor.rgb, galvanized, mastLod);
      `).replace('#include <roughnessmap_fragment>', `#include <roughnessmap_fragment>
        roughnessFactor = mix(roughnessFactor, .47 + .04 * zinc + .1 * collar, mastLod);`);
  };
}

// Metre-space signed distance fields keep the plate flush with the road crown and prevent
// moiré in expansion joints and grate slots. The existing aggregate map supplies all noise.
export const curbFunctions = `
  varying vec2 vInletStation;
  float curbCover(float distance, float pixel) { return 1. - smoothstep(-pixel, pixel, distance); }
  float curbBox(vec2 p, vec2 halfSize, float roundness) {
    vec2 d = abs(p) - halfSize + roundness;
    return length(max(d, 0.)) + min(max(d.x, d.y), 0.) - roundness;
  }`;

export const curbColor = `
  float casting = 0., curbShine = 0.;
  float outside = (lateral - uAsphaltSpan.x) * uAsphaltSpan.z;
  float along = vMapUv.y * 12.;
  float aaAlong = max(.001, fwidth(along) * .55);
  float aaAcross = max(.001, fwidth(outside) * .55);
  float curbLod = (1. - smoothstep(36., 85., length(vViewPosition))) * step(-15000., vInletStation.x);
  // Painted outer lines collect verge dust and lose binder first at the edge.
  // Preserve the continuous stripe and its position, including when wet.
  float edgePaint = paint * (1. - smoothstep(.21, .46, abs(outside + .30))) * curbLod;
  float exposed = smoothstep(.32, .72, fines.a * .56 + chips.b * .44);
  diffuseColor.rgb = mix(diffuseColor.rgb, roadStone, edgePaint * (.09 + .24 * exposed + roadAge * .06));
  if (curbLod > 0. && outside > -.18) {
    float walk = smoothstep(.303 - aaAcross, .303 + aaAcross, outside);
    float pan = smoothstep(-.012 - aaAcross, .012 + aaAcross, outside) * (1. - walk);
    float lip = walk * (1. - smoothstep(.445 - aaAcross, .445 + aaAcross, outside));
    float land = pan + walk;
    // A tool joint across each roughly 1.8m-wide pour, plus a compressible
    // isolation strip at the back of the separately cast curb.
    float edge = .5 * uAsphaltSpan.z - lateral * uAsphaltSpan.z;
    float phase = along / 1.84;
    float groove = abs(fract(phase + .5) - .5) * 1.84;
    float joint = curbCover(groove - .010, aaAlong) * (1. - smoothstep(.012, .075, aaAlong));
    float bevel = curbCover(groove - .026, aaAlong) * (1. - joint);
    float pair = floor(phase);
    // Keep the aggregate colour stable even on very long streets.
    vec3 castSeed = fract(vec3(pair, floor(vInletStation.x + .5), pair) * vec3(.1031,.1030,.0973));
    castSeed += dot(castSeed, castSeed.yzx + 33.33);
    float batch = fract((castSeed.x + castSeed.y) * castSeed.z) - .5;
    float sand = fleck * .37 + (fines.a - .5) * .22 + mottling * .42;
    float edgeSoil = (1. - smoothstep(.015, .19, edge + .033 * fines.a)) * walk;
    vec3 concrete = vec3(.325,.303,.266) * (1. + sand + batch * .13);
    concrete *= 1. - joint * (.55 - .26 * lip) + bevel * .065 - edgeSoil * .17;
    float caulk = curbCover(abs(outside - .46) - .007, aaAcross);
    concrete *= 1. - caulk * .39;
    concrete = mix(concrete, vec3(.316,.30,.272) * (1. + sand - joint * .19), lip);
    vec3 bed = vec3(.193,.184,.165) * (1. + sand + batch * .10 - joint * .25);
    float runnel = smoothstep(.10, .295, outside) * (1. - walk);
    bed *= 1. - runnel * (.27 + .27 * uRoadWet);
    vec3 finish = mix(bed, concrete, walk) * (1. - uRoadWet * (.13 + .10 * pan));
    diffuseColor.rgb = mix(diffuseColor.rgb, finish, land * curbLod);
    curbShine = curbLod * runnel * pan;

    // Recessed frame, transverse slots, center spine and two lifting eyes.
    // The frame extends slightly into the asphalt, below the raised curb.
    float station = vMapUv.x < .5 ? vInletStation.x : vInletStation.y;
    vec2 gp = vec2(along - station, outside - .075);
    if (abs(gp.x) < .49 && abs(gp.y) < .225) {
      float aa = max(aaAlong, aaAcross);
      float outer = curbCover(curbBox(gp, vec2(.445,.191), .027), aa);
      float frame = curbCover(curbBox(gp, vec2(.427,.173), .021), aa);
      float interior = curbCover(curbBox(gp, vec2(.382,.135), .015), aa);
      float slot = curbCover(abs(fract(gp.x / .080 + .5) - .5) * .080 - .023, aaAlong);
      slot *= 1. - curbCover(abs(gp.y) - .013, aaAcross);
      float eyes = curbCover(length(vec2(abs(gp.x)-.406, gp.y)) - .011, aa);
      vec3 iron = mix(vec3(.073,.060,.048), vec3(.153,.14,.117), fines.b) * (1. + .32 * fleck);
      vec3 grate = mix(vec3(.065,.059,.05), iron, frame);
      grate *= 1. - interior * slot * .85 - .45 * eyes;
      float grateLod = curbLod * (1. - smoothstep(.025,.11,aa));
      casting = frame * grateLod;
      diffuseColor.rgb = mix(diffuseColor.rgb, grate, outer * grateLod);
    }
  }`;
