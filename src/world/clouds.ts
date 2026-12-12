// A drifting cloud deck. Uses the same density function as the cloud shadows
// on the ground, so the shadows sit exactly under the clouds. It fades away as
// the camera climbs toward it, so zoomed-out views stay clear.
import * as THREE from 'three';
import { ATMOS, bindAtmos, CLOUD_GLSL, cloudRelief } from './atmos';
import { withVisualRandom } from '../render/visualRandom';

const volumeVertex = /* glsl */ `
varying vec3 vRay;
void main() {
  vec2 ndc = uv * 2.0 - 1.0;
  vec3 eyeRay = (inverse(projectionMatrix) * vec4(ndc, 1., 1.)).xyz;
  vRay = eyeRay * mat3(viewMatrix);
  gl_Position = vec4(ndc, .99998, 1.);
}`;

const volumeFragment = /* glsl */ `
#include <common>
#include <fog_pars_fragment>
${CLOUD_GLSL}
uniform vec3 uSunCol, uSkyCol, uUpperSky, uSolarDirection;
uniform highp sampler3D uCloudRelief;
uniform float uNight, uDark, uFlash, uTwilight;
varying vec3 vRay;

// Intersect a shallow spherical shell. Grazing rays meet a distant bank and
// layer up in perspective instead of running off the edge of a flat card.
float shellDistance(float rayY, float height) {
  return 2. * height / (sqrt(rayY * rayY + 2. * height / 420000.) + rayY);
}
// The horizontal weather field locates the bank; the volume erodes its
// sides and underside into rounded lobes rather than a stack of flat sheets.
vec2 cloudBank(vec2 p,float lod) {
  vec2 center = p * .00011 + uCloudOffset;
  vec2 air = textureLod(uCloudTex,center,lod).rg;
  vec2 warp = (air-.5)*.07;
  float group = textureLod(uCloudTex,p*.00028+1.6*uCloudOffset+.31+warp,lod+.4).g;
  vec3 pos = vec3(p.x*.00019,.27*air.g+.13*group,p.y*.00019) + vec3(warp.x,group*.035,warp.y)
           + vec3(uCloudOffset.x,0.,uCloudOffset.y)*1.7;
  vec2 lobes = textureLod(uCloudRelief,pos,max(0.,lod-1.)).rg;
  float fine = textureLod(uCloudRelief,pos*2.73+vec3(.33*group,.14,0.),max(0.,lod-.25)).g;
  float weather = .72*air.r+.28*group;
  float wisp = textureLod(uCloudTex,mat2(.91,.41,-.41,.91)*p*.00105+1.9*uCloudOffset+warp,lod+1.).g;
  float relief = .43*lobes.r+.27*lobes.g+.18*fine+.12*wisp;
  float cover = smoothstep(.98-.91*uCloudCover,1.21-.91*uCloudCover,weather+(relief-.5)*.23+(wisp-.5)*.105);
  return vec2(cover,relief);
}
void main() {
  vec3 ray = normalize(vRay);
  float altitudeFade = 1. - smoothstep(uCloudH - 1500., uCloudH - 350., cameraPosition.y);
  if (ray.y < -.014 || altitudeFade <= .001) discard;
  vec3 sun = normalize(uSolarDirection);
  float mu = max(dot(ray, sun), 0.);
  float afterglow = smoothstep(-.09,.035,sun.y);
  float lowSun = 1. - smoothstep(.02,.49,sun.y);
  float twilight = lowSun * afterglow;
  vec3 dusk = mix(vec3(1.,.61,.36), uSunCol, .35);
  vec3 direct = mix(vec3(1.14,1.16,1.18), dusk * 1.4, lowSun);
  vec3 shade = mix(uUpperSky * .28 + vec3(.07,.085,.105), uUpperSky * vec3(.11,.17,.24) + vec3(.014,.020,.030), twilight);
  vec3 moon = uSkyCol * vec3(.24,.31,.44) + vec3(.008,.012,.02);
  shade = mix(shade, moon, uNight*.93);
  float base = max(250., uCloudH - 650. - cameraPosition.y);
  float entry = shellDistance(ray.y, base+130.);
  vec2 ground = cameraPosition.xz + ray.xz*entry;
  float footprint=max(length(dFdx(ground)),length(dFdy(ground)));
  float lod=max(0.,log2(max(1.,footprint*.033)));
  // Warp the visible underside along the ray. Taper relief on tangential
  // views so the base doesn't shear into parallel stripes at the horizon.
  float fold = textureLod(uCloudTex, ground * .000085 + uCloudOffset, lod).g - .5;
  vec2 p = ground + ray.xz * fold * 140. / max(.27, ray.y);
  vec2 bank=cloudBank(p,lod);
  vec2 front=cloudBank(p+sun.xz*145.,lod), ahead=cloudBank(p+sun.xz*570.,lod+.30);
  // A higher shoulder peeks out from behind the near bank as the lens
  // descends. Project onto its own shell and integrate through the gaps.
  vec2 upper = cameraPosition.xz + ray.xz * shellDistance(ray.y,base+510.);
  vec2 crest = cloudBank(upper + vec2(95., -67.), lod+.42);
  float shoulder = smoothstep(.23, .94, crest.x) * (.38 + .62 * crest.y);
  float depth=bank.x*(.85+.36*bank.y);
  float trans=exp(-depth*(3.8+1.35*(1.-smoothstep(.04,.4,ray.y))));
  float sunPath = .61*front.x+.29*ahead.x+.10*shoulder;
  float directLight=exp(-sunPath*(2.05+2.4*lowSun));
  float rim=clamp((bank.x-front.x)*2.2+(bank.y-front.y)*.7,0.,1.);
  float face=clamp(.48+2.15*(bank.y-front.y)+.47*(bank.x-ahead.x),0.,1.);
  float light=(directLight*(.63+.42*face)+.23*face*(1.-.77*depth)+.48*rim)*afterglow*(1.-.55*uDark);
  // Dense bases stay cool. The strongly forward-scattering silver lining
  // follows optical depth and disappears when the sun drops below the bank.
  float forward = pow(mu, 7.);
  float edge = trans * (1. - sunPath*.76);
  float scatter = .36 + .44*forward + (1. - twilight)*.37;
  vec3 scattered = shade*(.64+.42*bank.y)*(1.-.45*uDark) + direct*light*scatter;
  scattered += vec3(1., .81, .63) * twilight * edge * (2.*forward + 7.*pow(mu, 64.));
  vec3 sum = (1.-trans)*scattered;
  float spread = shoulder * .88;
  vec3 crestColor = shade * (.94 + .42 * crest.y) +
    direct * afterglow * (.17 + .58*forward) * (1. - .7*shoulder) * (1.-.68*uDark);
  sum += trans * spread * crestColor;
  trans *= 1. - spread;
  // A separate higher, sheared layer catches grazing sunlight through breaks.
  vec2 highPos = (cameraPosition.xz + ray.xz * shellDistance(ray.y,base+3550.)) * .000019 + uCloudOffset * .56;
  vec4 hi = texture2D(uCloudTex, highPos);
  float filaments = texture2D(uCloudTex, mat2(1.8,.5,-2.1,6.4)*highPos + .15*hi.rg).g;
  float cirrus = smoothstep(.52,.82,.6*hi.r+.4*filaments) * (.1+.22*uTwilight) * smoothstep(.05,.3,uCloudCover);
  vec3 veil = mix(shade, direct*.9, .52*afterglow+.29*twilight*mu);
  sum += trans * cirrus * veil; trans *= 1.-cirrus;
  float alpha = 1.-trans;
  if(alpha < .009) discard;
  vec3 color = sum/alpha + uFlash*vec3(.9,.92,1.);
  float distanceToBank = entry;
  vec3 airColor = uSkyCol + dusk * twilight * forward * .38;
  color = mix(color, airColor, .94*(1.-exp(-distanceToBank*distanceToBank*.0000000033)));
  alpha *= altitudeFade * smoothstep(-.012,.033,ray.y) * (1.-.48*smoothstep(14500.,45000.,entry));
  gl_FragColor = vec4(color,alpha);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`;

export class CloudLayer {
  readonly mesh: THREE.Mesh;
  readonly mat: THREE.ShaderMaterial;
  private volume?: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.mat = new THREE.ShaderMaterial({
      uniforms: THREE.UniformsUtils.merge([
        THREE.UniformsLib.fog,
        { uSunCol: { value: new THREE.Color(1, 1, 1) }, uSkyCol: { value: new THREE.Color(0.6, 0.7, 0.85) }, uUpperSky: { value: new THREE.Color() }, uSolarDirection: { value: new THREE.Vector3() }, uNight: { value: 0 }, uDark: { value: 0 }, uFlash: { value: 0 }, uTwilight: { value: 0 } },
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

  update(sunCol: THREE.Color, skyCol: THREE.Color, night: number, dark: number, flash: number, elevation: number,
    solarDirection: THREE.Vector3, upperSky: THREE.Color, detailed: boolean) {
    if (detailed && !this.volume) {
      this.volume = withVisualRandom(() => new THREE.ShaderMaterial({
        uniforms: { ...this.mat.uniforms, uCloudRelief: { value: cloudRelief() } },
        vertexShader: volumeVertex, fragmentShader: volumeFragment,
        transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
      }));
    }
    this.mesh.material = detailed ? this.volume! : this.mat;
    const u = this.mat.uniforms;
    u.uUpperSky.value.copy(upperSky);
    u.uSolarDirection.value.copy(solarDirection);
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
