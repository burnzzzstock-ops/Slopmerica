// A drifting cloud deck. Uses the same density function as the cloud shadows
// on the ground, so the shadows sit exactly under the clouds. It fades away as
// the camera climbs toward it, so zoomed-out views stay clear.
import * as THREE from 'three';
import { ATMOS, bindAtmos, CLOUD_GLSL } from './atmos';

export class CloudLayer {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uSunCol: { value: new THREE.Color(1, 1, 1) }, uSkyCol: { value: new THREE.Color(0.6, 0.7, 0.85) }, uNight: { value: 0 }, uDark: { value: 0 }, uFlash: { value: 0 }, uTwilight: { value: 0 } },
      ]),
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
      vertexShader: /* glsl */ `
        varying vec3 vW;
        void main() {
          vec4 w = modelMatrix * vec4(position, 1.0);
          vW = w.xyz;
          gl_Position = projectionMatrix * viewMatrix * w;
        }`,
      fragmentShader: /* glsl */ `
        #include <common>
        #include <fog_pars_fragment>
        ${CLOUD_GLSL}
        uniform vec3 uSunCol, uSkyCol;
        uniform float uNight, uDark, uFlash, uTwilight;
        varying vec3 vW;
        void main() {
          float d = cloudDensity(vW.xz);
          // Broad, optically thin high clouds catch the last light after the
          // low deck loses it. Anchor their wisps to the world and shear the
          // second octave along the wind. Keep the midday shadow field intact.
          float veil = 0.;
          if (uTwilight > .01) {
            vec2 uv = vW.xz * vec2(.000019, .000033) + uCloudOffset * .53;
            vec2 mass = texture2D(uCloudTex, uv).rg;
            float curl = texture2D(uCloudTex, uv * vec2(2.5,5.) + .14 * mass).r;
            float threads = texture2D(uCloudTex, uv * vec2(6.,15.) + curl * .16).g;
            float shape = dot(mass, vec2(.46,.26)) + .18 * curl + .10 * threads;
            veil = smoothstep(.38, .8, shape) * uTwilight * smoothstep(.03, .47, uCloudCover);
          }
          if (max(d, veil) < 0.01) discard;
          vec2 toSun = normalize(uSunDirW.xz + 1e-4);
          float d2 = cloudDensity(vW.xz + toSun * 260.0);
          float lit = clamp(1.0 - d2 * 0.8 + (1.0 - d) * 0.3, 0.0, 1.0);
          vec3 base = mix(uSkyCol, vec3(1.0), 0.55);
          vec3 col = mix(base * 0.5, uSunCol * 1.15 + base * 0.2, lit);
          // A low sun lights the thin, sun-facing edges. Thick cloud bases see the cool sky.
          vec3 viewRay = normalize(vW - cameraPosition);
          float twilight = 1.0 - smoothstep(.05, .38, abs(uSunDirW.y));
          float forward = pow(max(dot(viewRay, normalize(uSunDirW)), 0.0), 3.0);
          float edge = clamp((d - d2) * 2.8 + (1.0 - d) * .35, 0., 1.);
          vec3 baseShade = mix(uSkyCol * .58, vec3(.18,.21,.26), .26);
          vec3 silver = mix(uSunCol, vec3(1.0,.53,.24), .34);
          vec3 sunset = mix(baseShade, base * .72 + silver * .16, lit * .68);
          sunset += silver * edge * (.33 + 1.35 * forward);
          col = mix(col, sunset, twilight * (1.0 - uNight * .85));
          col *= 1.0 - uDark * 0.62;
          col = mix(col, vec3(0.03, 0.035, 0.05), uNight * 0.9);
          col += uFlash * vec3(0.9, 0.92, 1.0);
          float dist = length(vW.xz - cameraPosition.xz);
          float fade = 1.0 - smoothstep(16000.0, 34000.0, dist);
          fade *= 1.0 - smoothstep(uCloudH - 1500.0, uCloudH - 350.0, cameraPosition.y);
          float alpha = smoothstep(0.0, 0.6, d) * 0.94 * fade;
          if (veil > .01) {
            // Composite underneath the existing low clouds in the same pass.
            float high = (1. - alpha) * veil * .78 * fade;
            vec3 haze = mix(uSkyCol * vec3(.41,.49,.57), vec3(.025,.04,.063), .35);
            haze += silver * (1. - uNight) * (.065 + forward * .58) * (1. - veil);
            col = (col * alpha + haze * high) / max(.0001, alpha + high);
            alpha += high;
          }
          #ifdef USE_FOG
          col = mix(col, fogColor, smoothstep(5000.0, 30000.0, dist) * 0.75);
          #endif
          gl_FragColor = vec4(col, alpha);
          #include <tonemapping_fragment>
          #include <colorspace_fragment>
        }`,
    });
    // ShaderMaterial clones merged uniforms; point the cloud ones back at the shared objects
    bindAtmos(this.mat);
    const geo = new THREE.PlaneGeometry(90000, 90000, 1, 1);
    geo.rotateX(-Math.PI / 2);
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.position.y = ATMOS.uCloudH.value;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 3;
    scene.add(this.mesh);
  }

  update(sunCol: THREE.Color, skyCol: THREE.Color, night: number, dark: number, flash: number, elevation: number) {
    const u = this.mat.uniforms;
    u.uSunCol.value.copy(sunCol);
    u.uSkyCol.value.copy(skyCol);
    u.uNight.value = night;
    u.uTwilight.value = THREE.MathUtils.smoothstep(elevation, -10, -5) * (1 - THREE.MathUtils.smoothstep(elevation, 4, 14));
    u.uDark.value = dark;
    u.uFlash.value = flash;
    this.mesh.position.y = ATMOS.uCloudH.value;
    this.mesh.visible = ATMOS.uCloudCover.value > 0.02;
  }
}
