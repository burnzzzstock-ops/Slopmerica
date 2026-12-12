// The single shared material for every building, landmark and billboard:
// albedo atlas x vertex tint, plus an emissive atlas (lit windows, signs,
// screens, lamps) faded in by setBuildingNight().
import * as THREE from 'three';
import { atlasTextures } from '../art';
import { finishClasses, T } from '../art/atlas';
import { FINISH_PARS, FINISH_VERTEX, finishTexture, shadeFinish } from '../art/surfaceDetail';
import { GLOW } from '../config';
import { bindLamps, LAMP_PARS, lampAdd } from '../world/nightLights';
import { atmo } from '../world/seasons';
import { BLOCKS, BLOCK_PARS } from '../render/blockHeights';

let material: THREE.MeshStandardMaterial | null = null;
let night = 0;

// Eight floors and eight panes on each curtain wall and the precast ribbon facade.
// Read their packed bounds once, including the sheet offset on U. This also
// handles smaller atlas layouts and partial bays at chamfered corners.
function paneGrid(name: string) {
  const t = T(name);
  return new THREE.Vector4(t.u0, t.v0, 8 / (t.u1 - t.u0), 8 / (t.v1 - t.v0));
}

/**
 * Glass towers (art tiles flagged `glass`, see GLASS_U in art/atlas.ts) mirror the sky. Dark tinted glass under a diffuse
 * light and a low ambient is a black slab (Low has no environment map to reflect, and High's rough lobe shows almost
 * nothing), so the shader adds a fresnel-weighted sky term to every glass texel.
 * Close PC office glass also tests that reflection against the neighbouring blocks.
 * x: reflectance looking straight on (coated architectural glass, 0.14), y: how much of the reflected ray's height is used
 * (a camera above the wall would mirror the ground; the ray is folded up into the sky), z: height bias toward the horizon
 * band, w: extra sky height gained up the tower (per 90 m); the zenith's share is capped at 85% so the crowns don't go cobalt. Live-tunable from the console for the look pass.
 */
export const GLASS = {
  uGlass: { value: new THREE.Vector4(0.14, 0.8, 0.12, 0.15) },
  uGlassNight: { value: 0 },
  /**
   * Wall fill for presets that have no environment map (Low, Medium): a share of the hemisphere light added to vertical faces
   * only. The sky dome lights a wall from half its height and the ground bounce is weak, so on Low every wall in shade was a
   * dark slab next to a bright roof (High has the environment map for that). 0 switches it off.
   */
  uFillK: { value: 0.35 },
};

function glow(n: number) {
  // windows come on through dusk, full at night
  const t = THREE.MathUtils.smoothstep(n, 0.12, 0.85);
  // bright enough that a street of lit homes reads from neighbourhood zoom;
  // scripts/nightglow.mjs keeps it short of blowing out to white
  return t * 1.8;
}

export function buildingMaterial(): THREE.MeshStandardMaterial {
  if (!material) {
    const { map, emissive } = atlasTextures();
    material = new THREE.MeshStandardMaterial({
      map,
      emissiveMap: emissive,
      emissive: 0xffffff,
      emissiveIntensity: glow(night),
      vertexColors: true,
      roughness: 0.84,
      metalness: 0.04,
    });
    material.name = 'slopmerica-buildings';
    Object.assign(material, { defaultAttributeValues: { color: [1, 1, 1], uv: [0, 0], ambientVisibility: [1] } });
    // two sheets: the main atlas (u 0..1) and the satire sheet (u 2..3).
    // Both are sampled (no branch, so mip derivatives stay valid) and u picks.
    const { satMap, satEmissive } = atlasTextures();
    material.onBeforeCompile = (sh) => {
      sh.uniforms.satMap = { value: satMap };
      sh.uniforms.satEmi = { value: satEmissive };
      sh.uniforms.tFinishClasses = { value: finishClasses() };
      sh.uniforms.tFinish = { value: finishTexture() };
      bindLamps(sh);
      Object.assign(sh.uniforms, BLOCKS);
      Object.assign(sh.uniforms, GLASS, { uGlassTop: atmo.uGlassTop, uGlassHor: atmo.uGlassHor, uGlassSun: atmo.uGlassSun, uFill: atmo.uFill });
      sh.uniforms.uOfficePanes = { value: ['glassA', 'glassB', 'glassC', 'officeBand'].map(paneGrid) };
      // the pools of light at night (world/nightLights.ts): lot paving and the foot of the walls
      sh.vertexShader = sh.vertexShader
        .replace('#include <common>', '#include <common>\nattribute float ambientVisibility;\nvarying float vAmbientVisibility;\nvarying vec3 vLampW;\nvarying float vLampH, vFinishWear;')
        .replace('#include <color_vertex>', '#include <color_vertex>\n' + FINISH_VERTEX)
        .replace('#include <project_vertex>', `#include <project_vertex>
{
  vec4 lw = vec4(transformed, 1.0);
#ifdef USE_BATCHING
  lw = batchingMatrix * lw;
#endif
  vLampW = (modelMatrix * lw).xyz;
  vLampH = transformed.y;
}`);
      sh.fragmentShader = sh.fragmentShader
        .replace('#include <lights_physical_fragment>', `${lampAdd('vLampW', 'clamp(1.0 - vLampH / 3.5, 0.0, 1.0)')}\n#include <lights_physical_fragment>`)
        .replace('#include <common>', `#include <common>\nvarying vec3 vLampW;\nvarying float vLampH;\n${LAMP_PARS}\n${BLOCK_PARS}`)
        .replace('#include <common>', `#include <common>\nuniform sampler2D satMap, satEmi, tFinishClasses;\n${FINISH_PARS}`)
        .replace('#include <common>', '#include <common>\nuniform vec4 uGlass, uOfficePanes[4];\nuniform float uFillK, uGlassNight;\nuniform vec3 uGlassTop, uGlassHor, uGlassSun, uFill;')
        .replace(
          '#include <map_fragment>',
          `float glassK = 0.0, surfaceClass = 0.0;
#ifdef USE_MAP
  // u picks the sheet and the glass strength: 0..1 main, 2..3 satire, 4..8 main + glass step (art/atlas.ts GLASS_U)
  float uBand = floor(vMapUv.x);
  vec2 tUv = vec2(vMapUv.x - uBand, vMapUv.y);
  float satK = step(1.5, uBand) * step(uBand, 2.5);
  surfaceClass = floor(texture2D(tFinishClasses, tUv).r * 255.0 + 0.5) * (1.0 - satK);
  glassK = step(3.5, uBand) * (uBand - 3.0) * 0.25;
  vec4 sampledDiffuseColor = mix(texture2D(map, tUv), texture2D(satMap, tUv), satK);
  diffuseColor *= sampledDiffuseColor;
#endif`,
        )
        .replace('#include <normal_fragment_maps>', '#include <normal_fragment_maps>\n' + shadeFinish('vLampW', 'vLampH', 'surfaceClass') + `
  float officeMirror = 1.;
  float blockedGlass = 0.;
  vec3 glints = vec3(0.);
  vec3 roomDaylight = vec3(0.);
  #if defined(USE_ENVMAP) && defined(USE_MAP)
    vec2 bay = vec2(-1.);
    float ribbon = 0.;
    if (glassK >= .5 && abs(finishWN.y) < .2) {
      for (int i = 0; i < 4; ++i) {
        vec2 q = (vMapUv - uOfficePanes[i].xy) * uOfficePanes[i].zw;
        if (min(q.x, q.y) >= 0. && max(q.x, q.y) <= 8.) {
          bay = q;
          ribbon = i == 3 ? 1. : 0.;
        }
      }
      if (bay.x >= 0.) {
        vec2 tile = fract(bay);
        // The insulated vision glass is bounded by pressure plates and an opaque floor edge.
        float edge = min(tile.x, 1. - tile.x);
        float glazing = smoothstep(.015,.05,edge) * smoothstep(.20,.24,tile.y)
                      * (1. - smoothstep(mix(.97,.80,ribbon),mix(1.,.84,ribbon),tile.y));
        roughnessFactor = mix(.57, .22, glazing);
        metalnessFactor = mix(.12, .015, glazing);
        officeMirror = mix(.12,.94,glazing);
        if (uBlockRect.w > 0. && glazing > .01) {
          vec2 origin = (vLampW.xz - uBlockRect.xy) * uBlockRect.z;
          vec3 incident = vLampW - cameraPosition;
          float visible = blockWeight(origin) * (1. - smoothstep(200., 450., length(incident)));
          // Insulating panes bow a little between the fixed mullions. Trace a
          // cone to 113 m. The footprint widens as the reflection gets softer.
          if (visible > .001) {
            vec3 ray = reflect(normalize(incident), finishWN);
            vec2 pane = floor(bay);
            float tint = fract(dot(pane, vec2(.247,.539)) * (pane.x + 1.42));
            officeMirror *= mix(.77,1.07,tint);
            ray.y += (tile.y - .5) * .024;
            ray.xz += vec2(finishWN.z, -finishWN.x) * ((tile.x - .5) * .017);
            float distanceM = 9.;
            float storeys = 0.;
            for (int j = 0; j < 9; ++j) {
              vec4 footprint = textureLod(uBlockMap, origin + ray.xz * distanceM * uBlockRect.z, .5 + float(j)*.24);
              float scale = 255. / max(.002, footprint.g);
              float top = dot(footprint.rb, vec2(64.,.25)) * scale - 32.;
              float diff = top - vLampW.y - ray.y * distanceM;
              float blocked = smoothstep(.08,.74,footprint.g) * smoothstep(-2., 2. + .04 * distanceM, diff);
              blocked *= 1. - smoothstep(-2., 3., diff - footprint.a * scale);
              float weight = blocked * (1. - .004 * distanceM);
              if (weight > blockedGlass) {
                storeys = diff / 3.4;
                blockedGlass = weight;
              }
              distanceM = distanceM * 1.25 + 3.;
            }
            blockedGlass *= visible * glazing;
            diffuseColor.rgb *= mix(vec3(1.), vec3(.32,.43,.53), blockedGlass);
            // Suggest the horizontal bands of a facing tower in its own
            // reflection. Keep them soft and retire them before they alias.
            float floorLight = smoothstep(.09,.34,fract(storeys)) * (1. - smoothstep(.7,.95,fract(storeys)));
            float lit = smoothstep(.56,.93,fract(floor(storeys) * .38197));
            float nearPane = 1. - smoothstep(80.,210.,length(incident));
            glints = vec3(.048,.033,.021) * uGlassNight * blockedGlass * floorLight * lit * nearPane;
            float alignment = max(dot(normalize(ray),uGlassSun), 0.);
            glints += uGlassHor * (1. - uGlassNight) * visible * glazing * (1. - blockedGlass)
                    * (.47 * pow(alignment, 45.) + 3.5 * pow(alignment, 480.));
          }
        }
      }
    }
  #endif`)
        .replace('#include <aomap_fragment>', '#include <aomap_fragment>\nreflectedLight.indirectDiffuse *= vAmbientVisibility * finishAO;')
        .replace(
          '#include <emissivemap_fragment>',
          `#ifdef USE_EMISSIVEMAP
  float eBand = floor(vEmissiveMapUv.x);
  vec2 eUv = vec2(vEmissiveMapUv.x - eBand, vEmissiveMapUv.y);
  vec4 emissiveColor = mix(texture2D(emissiveMap, eUv), texture2D(satEmi, eUv), step(1.5, eBand) * step(eBand, 2.5));
  #if defined(USE_ENVMAP) && defined(USE_MAP)
    // Keep the original atlas occupancy. Rays through a lit bay now hit
    // either the back wall, the ceiling, or a shaded partition. A window
    // and its neighbour share a 3 m suite. Fade before panes go subpixel.
    if (bay.x >= 0.) {
        vec3 sight = vLampW - cameraPosition;
        float front = max(.2, -dot(sight, finishWN));
        vec2 slope = vec2(dot(sight.xz, vec2(finishWN.z, -finishWN.x)), sight.y) / front;
        vec2 room = vec2(fract(bay.x * .5), (fract(bay.y) - .22) / mix(.77,.60,ribbon));
        vec2 wall = mix(room, 1. - room, step(vec2(0.), slope)) / max(abs(slope), vec2(.00001));
        float depth = clamp(min(wall.x, wall.y), 0., 1.);
        vec2 hit = room + depth * slope;
        float detail = 1. - smoothstep(100., 340., length(sight));
        float ceiling = smoothstep(.96, 1., hit.y);
        float shade = mix(.36, .78, smoothstep(.9, 1., depth)) + .43 * ceiling;
        // Bare fluorescent strips and the occasional dark office partition
        // slide behind the stationary mullions as the camera moves past.
        float strip = (1. - smoothstep(.02, .065, abs(hit.x - .53))) * ceiling;
        float frame = smoothstep(.015, .09, min(fract(bay.x), 1. - fract(bay.x)));
        float solidAngle = front / max(length(sight), .2);
        float roomLight = mix(.61, (shade + strip) * (.37 + .63 * frame), detail);
        // Unoccupied rooms also catch exterior light. A narrow side return and
        // the soffit above it face different parts of the real sky; a back wall
        // receives less. Their apparent widths change as the viewer moves.
        float sideReturn = 1. - smoothstep(.015,.085,min(hit.x, 1. - hit.x));
        float deck = 1. - smoothstep(.02,.10,hit.y);
        float bayOpen = smoothstep(.025,.075,room.y) * (1. - smoothstep(.94,.995,room.y));
        float bounce = mix(.07, .032 + .15 * sideReturn + .075 * ceiling + .048 * deck, detail);
        roomDaylight = mix(uGlassHor,uGlassTop,.28) * bounce * bayOpen * frame
                     * (.38 + .62 * solidAngle);
        emissiveColor.rgb *= vec3(1.16,.92,.66) * roomLight * (.58 + .42 * solidAngle);
        // Cool spandrels between floors, moderate the baked white reflection
        // below eye level where a real facade mirrors the street.
        diffuseColor.rgb *= mix(.62, .88, smoothstep(-.38, .2, slope.y));
    }
  #endif
  totalEmissiveRadiance *= emissiveColor.rgb;
#endif`,
        )
        // glass: a sky reflection, weighted by fresnel and by how dark the texel is (light mullions and slab edges don't mirror)
        .replace(
          '#include <opaque_fragment>',
          `vec3 gN = transformDirectionByInverseViewMatrix(normal, viewMatrix);
#ifndef USE_ENVMAP
  outgoingLight += diffuseColor.rgb * uFill * (uFillK * RECIPROCAL_PI * (1.0 - gN.y * gN.y)) * vAmbientVisibility * finishAO;
#endif
outgoingLight += roomDaylight * (1. - .48 * blockedGlass) + glints;
if (glassK > 0.0) {
  vec3 gV = normalize(cameraPosition - vLampW);
  float gNV = clamp(dot(gN, gV), 0.0, 1.0);
  float gF = uGlass.x + (1.0 - uGlass.x) * pow(1.0 - gNV, 4.0);
  vec3 gR = reflect(-gV, gN);
  float gY = abs(gR.y) * uGlass.y + uGlass.z + uGlass.w * clamp(vLampH / 90.0, 0.0, 1.0);
  vec3 gSky = mix(uGlassHor, uGlassTop, 0.85 * smoothstep(0.05, 0.95, gY));
  // the faces toward the light mirror a brighter sky
  float gSun = 0.75 + 0.45 * max(dot(gN, vec3(uGlassSun.x, 0.0, uGlassSun.z)) / max(length(uGlassSun.xz), 0.2), 0.0);
  float gDark = 1.0 - smoothstep(0.06, 0.32, dot(diffuseColor.rgb, vec3(0.2126, 0.7152, 0.0722)));
  // Downward reflection rays see buildings and street rather than the upper sky.
  float skyVisibility = mix(1., .35 + .65 * smoothstep(-.26,.15,gR.y), 1. - officeMirror);
  outgoingLight += gSky * (gF * glassK * gDark * gSun * officeMirror * skyVisibility * (1. - .85 * blockedGlass));
}
#include <opaque_fragment>`,
        );
    };
    material.customProgramCacheKey = () => 'slop-buildings-2sheet-lamps-glass-fill';
  }
  return material;
}

export function setBuildingNight(n: number) {
  night = THREE.MathUtils.clamp(n, 0, 1);
  GLASS.uGlassNight.value = night;
  if (material) material.emissiveIntensity = glow(night) * GLOW.value;
}

export function buildingNight() {
  return night;
}
