// Problem notification bubbles over buildings (no power, no water, trash,
// fire, crime, sick, abandoned...). One instanced billboard draw call with a
// small vector-drawn icon atlas (no emoji fonts: those differ per device).
// Zoomed out, a neighbourhood's bubbles merge into one bigger bubble showing
// its most common problem and a count badge.
import * as THREE from 'three';

/** `road`: a landmark, service or depot that no road links to the county's road network */
export type Problem = 'power' | 'water' | 'sewage' | 'garbage' | 'fire' | 'crime' | 'sick' | 'abandoned' | 'education' | 'pollution' | 'road';
export const PROBLEMS: Problem[] = ['power', 'water', 'sewage', 'garbage', 'fire', 'crime', 'sick', 'abandoned', 'education', 'pollution', 'road'];
const COLS = 11;
const S = 96;

/** One bubble: a building's problem, or (n > 1) a neighbourhood's, with how many of each. */
export interface ProblemItem { x: number; y: number; z: number; p: Problem; id: number; n?: number; mix?: Partial<Record<Problem, number>> }

/** 0-9 and "+" for the count badges, white on clear (11 cells of 40 x 64 px) */
function drawDigits(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = 40 * 11; c.height = 64;
  const x = c.getContext('2d')!;
  x.fillStyle = '#fff';
  x.textAlign = 'center';
  x.textBaseline = 'middle';
  x.font = '900 54px Overpass, "Arial Narrow", Arial, sans-serif';
  for (let i = 0; i < 11; i++) x.fillText(i < 10 ? String(i) : '+', i * 40 + 20, 35, 38);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.minFilter = THREE.LinearFilter;
  t.generateMipmaps = false;
  return t;
}

function drawAtlas(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = S * COLS; c.height = S;
  const x = c.getContext('2d')!;
  PROBLEMS.forEach((p, i) => {
    const ox = i * S, cx = ox + S / 2, cy = S / 2;
    // bubble: red (utilities/danger) or amber (quality-of-life)
    const warn = p === 'education' || p === 'pollution' || p === 'crime' || p === 'sick';
    x.save();
    x.beginPath(); x.arc(cx, cy, S * 0.44, 0, Math.PI * 2);
    x.fillStyle = 'rgba(0,0,0,0.35)'; x.fill();
    x.beginPath(); x.arc(cx, cy - 2, S * 0.4, 0, Math.PI * 2);
    x.fillStyle = warn ? '#f2a51a' : p === 'abandoned' ? '#5b5f66' : '#e0262e'; x.fill();
    x.lineWidth = 5; x.strokeStyle = '#fff'; x.stroke();
    x.translate(cx, cy - 2);
    x.fillStyle = '#fff'; x.strokeStyle = '#fff'; x.lineJoin = 'round'; x.lineCap = 'round';
    const k = S / 96;
    x.scale(k, k);
    switch (p) {
      case 'power': // lightning bolt
        x.beginPath(); x.moveTo(6, -28); x.lineTo(-14, 4); x.lineTo(0, 4); x.lineTo(-6, 28); x.lineTo(15, -6); x.lineTo(1, -6); x.lineTo(8, -28); x.closePath(); x.fill(); break;
      case 'water': // drop
        x.beginPath(); x.moveTo(0, -28); x.bezierCurveTo(12, -10, 18, 0, 18, 9); x.arc(0, 9, 18, 0, Math.PI); x.bezierCurveTo(-18, 0, -12, -10, 0, -28); x.fill(); break;
      case 'sewage': // pipe with drips
        x.fillRect(-22, -16, 30, 10); x.fillRect(4, -16, 10, 22);
        x.beginPath(); x.arc(9, 16, 5, 0, Math.PI * 2); x.fill(); x.beginPath(); x.arc(9, 28, 3.5, 0, Math.PI * 2); x.fill(); break;
      case 'garbage': // trash can
        x.fillRect(-15, -12, 30, 36); x.fillRect(-20, -20, 40, 6); x.fillRect(-6, -26, 12, 6);
        x.fillStyle = '#e0262e'; for (const dx of [-8, 0, 8]) x.fillRect(dx - 1.5, -6, 3, 24); break;
      case 'fire': // flame
        x.beginPath(); x.moveTo(0, -28); x.bezierCurveTo(22, -6, 20, 10, 16, 18); x.bezierCurveTo(10, 30, -10, 30, -16, 18);
        x.bezierCurveTo(-22, 6, -12, -6, -6, -12); x.bezierCurveTo(-4, -2, 2, 0, 2, -8); x.bezierCurveTo(4, -16, 0, -22, 0, -28); x.fill();
        x.fillStyle = '#e0262e'; x.beginPath(); x.ellipse(0, 16, 7, 10, 0, 0, Math.PI * 2); x.fill(); break;
      case 'crime': // burglar mask
        x.beginPath(); x.ellipse(0, -2, 26, 13, 0, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#f2a51a'; x.beginPath(); x.ellipse(-10, -2, 7, 5, 0, 0, Math.PI * 2); x.ellipse(10, -2, 7, 5, 0, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#fff'; x.fillRect(-4, 14, 8, 12); break;
      case 'sick': // thermometer
        x.lineWidth = 9; x.beginPath(); x.moveTo(0, -24); x.lineTo(0, 10); x.stroke();
        x.beginPath(); x.arc(0, 16, 10, 0, Math.PI * 2); x.fill();
        x.fillStyle = '#f2a51a'; x.fillRect(-2, -8, 4, 18); x.beginPath(); x.arc(0, 16, 6, 0, Math.PI * 2); x.fill(); break;
      case 'abandoned': // house with X
        x.beginPath(); x.moveTo(-22, 0); x.lineTo(0, -22); x.lineTo(22, 0); x.lineTo(16, 0); x.lineTo(16, 24); x.lineTo(-16, 24); x.lineTo(-16, 0); x.closePath(); x.fill();
        x.strokeStyle = '#5b5f66'; x.lineWidth = 6; x.beginPath(); x.moveTo(-8, 4); x.lineTo(8, 20); x.moveTo(8, 4); x.lineTo(-8, 20); x.stroke(); break;
      case 'education': // grad cap
        x.beginPath(); x.moveTo(-28, -6); x.lineTo(0, -18); x.lineTo(28, -6); x.lineTo(0, 6); x.closePath(); x.fill();
        x.fillRect(-14, 0, 28, 12); x.lineWidth = 3; x.beginPath(); x.moveTo(22, -4); x.lineTo(22, 16); x.stroke(); break;
      case 'pollution': // factory smoke cloud
        x.beginPath(); x.arc(-10, 2, 12, 0, Math.PI * 2); x.arc(6, -6, 14, 0, Math.PI * 2); x.arc(14, 8, 10, 0, Math.PI * 2); x.arc(-2, 12, 10, 0, Math.PI * 2); x.fill(); break;
      case 'road': // a road that stops short, and a barrier
        x.beginPath(); x.moveTo(-26, 28); x.lineTo(-12, -2); x.lineTo(12, -2); x.lineTo(26, 28); x.closePath(); x.fill();
        x.fillStyle = '#e0262e'; x.fillRect(-2, 6, 4, 7); x.fillRect(-2, 18, 4, 8);
        x.fillStyle = '#fff'; x.fillRect(-24, -24, 48, 14);
        x.fillStyle = '#e0262e'; for (const dx of [-20, -8, 4, 16]) { x.beginPath(); x.moveTo(dx, -24); x.lineTo(dx + 6, -24); x.lineTo(dx + 2, -10); x.lineTo(dx - 4, -10); x.closePath(); x.fill(); }
        x.fillStyle = '#fff'; x.fillRect(-20, -10, 4, 8); x.fillRect(16, -10, 4, 8); break;
    }
    x.restore();
  });
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.anisotropy = 4;
  return t;
}

/** a building with no road link gets a bigger bubble: it's the one thing wrong with a whole landmark */
const ROAD_ICON = PROBLEMS.indexOf('road'), ROAD_SCALE = 1.8;

/**
 * tan of half the default 50° view. A bubble's size is in the world, so on the screen it shrank as the view widened: a
 * third of it at 110° (9 px on a phone, docs/AUDIT_ROUND8_UI.md S1). `wide` (tan of half the view over this) undoes it.
 */
const TAN25 = Math.tan((25 * Math.PI) / 180);

/** How big a bubble is in the world at `dist` from the camera, in a view `wide` times the default's (the shader and pick() share it). */
function bubbleSize(dist: number, n: number, p?: Problem, wide = 1) {
  if (n <= 1) return Math.min(22, Math.max(1.0, dist * 0.03)) * (p === 'road' ? ROAD_SCALE : 1) * wide;
  // a neighbourhood's bubble keeps a readable size far out, and grows a little with its count
  return Math.min(140, Math.max(3.2, dist * 0.035)) * Math.min(2, 1.25 + 0.12 * Math.log2(n)) * wide;
}

const MAX_VISIBLE = 25;
const SEVERITY: readonly Problem[] = ['fire', 'road', 'power', 'water', 'sewage', 'garbage', 'sick', 'abandoned', 'crime', 'education', 'pollution'];
const VIEW_PROBLEMS: Readonly<Record<string, readonly Problem[]>> = {
  power: ['power'], water: ['water'], sewage: ['sewage'], garbage: ['garbage'], fire: ['fire'],
  police: ['crime'], health: ['sick'], education: ['education'], pollution: ['pollution'],
  traffic: ['road'], landValue: ['abandoned', 'pollution'],
};
const sceneViews = new WeakMap<THREE.Scene, string>();

/** The active view filters only problems supplied by the simulation. Unknown views have no service bubbles. */
export function setProblemView(scene: THREE.Scene, view: string) {
  sceneViews.set(scene, view.replace(/^svc:/, ''));
}

type ProjectedProblem = { item: ProblemItem; x: number; y: number; depth: number; half: number };

/** Screen-space layout shared by rendering, picking and the regression checks. Counts always come from the input. */
export function clusterProblemItems(
  source: readonly ProblemItem[], camera: THREE.PerspectiveCamera, width: number, height: number,
  view = 'none', time = 0,
): ProblemItem[] {
  if (width <= 0 || height <= 0) return [];
  const filter = view === 'none' ? null : VIEW_PROBLEMS[view] ?? [];
  const point = new THREE.Vector3();
  const wide = 1 / (camera.projectionMatrix.elements[5] * TAN25);
  const pixelsPerMetre = height * camera.projectionMatrix.elements[5] / 2;
  const project = (item: ProblemItem): ProjectedProblem => {
    const phase = (Math.abs(item.id) * 1.7) % 6.28;
    point.set(item.x, item.y + Math.sin(time * 2.4 + phase) * 0.6, item.z).applyMatrix4(camera.matrixWorldInverse);
    const depth = -point.z;
    point.applyMatrix4(camera.projectionMatrix);
    const half = bubbleSize(depth, item.n ?? 1, item.p, wide) * pixelsPerMetre / depth / 2 + 3;
    return { item, depth, x: (point.x + 1) * width / 2, y: (1 - point.y) * height / 2, half };
  };
  const dominant = (mix: Partial<Record<Problem, number>>) => SEVERITY.reduce((best, problem) =>
    (mix[problem] ?? 0) > (mix[best] ?? 0) ? problem : best, SEVERITY[0]);
  const merge = (first: ProjectedProblem, second: ProjectedProblem): ProjectedProblem => {
    const a = first.item, b = second.item, na = a.n ?? 1, nb = b.n ?? 1, n = na + nb;
    const mix = { ...(a.mix ?? { [a.p]: na }) };
    for (const problem of PROBLEMS) {
      const count = b.mix?.[problem] ?? (b.p === problem && !b.mix ? nb : 0);
      if (count) mix[problem] = (mix[problem] ?? 0) + count;
    }
    return project({
      x: (a.x * na + b.x * nb) / n, y: (a.y * na + b.y * nb) / n, z: (a.z * na + b.z * nb) / n,
      id: -Math.max(1, Math.min(Math.abs(a.id), Math.abs(b.id))), p: dominant(mix), n, mix,
    });
  };
  let projected: ProjectedProblem[] = [];
  for (const original of source) {
    let item = original;
    if (filter) {
      const mix: Partial<Record<Problem, number>> = {};
      let n = 0;
      for (const problem of filter) {
        const count = original.mix?.[problem] ?? (original.p === problem && !original.mix ? original.n ?? 1 : 0);
        if (count > 0) { mix[problem] = count; n += count; }
      }
      if (!n) continue;
      item = { ...original, n, mix, p: dominant(mix) };
    }
    const p = project(item);
    const far = (item.n ?? 1) > 1 ? 4400 : 1900;
    if (p.depth <= camera.near || p.depth >= far || p.x < 0 || p.x > width || p.y < 0 || p.y > height) continue;
    projected.push(p);
  }
  // Stable input order also keeps ties independent of the building map's insertion order.
  projected.sort((a, b) => a.item.id - b.item.id || SEVERITY.indexOf(a.item.p) - SEVERITY.indexOf(b.item.p));
  if (projected.length > MAX_VISIBLE) {
    const columns = Math.max(1, Math.min(MAX_VISIBLE, Math.floor(Math.sqrt(MAX_VISIBLE * width / height))));
    const rows = Math.max(1, Math.floor(MAX_VISIBLE / columns));
    const cells = new Map<number, ProjectedProblem>();
    for (const p of projected) {
      const column = Math.min(columns - 1, Math.floor(p.x / width * columns));
      const row = Math.min(rows - 1, Math.floor(p.y / height * rows));
      const key = row * columns + column, previous = cells.get(key);
      cells.set(key, previous ? merge(previous, p) : p);
    }
    projected = [...cells.values()];
  }
  // Merge across cell boundaries too. Recheck the enlarged badge after every merge.
  for (let i = 0; i < projected.length; i++) {
    for (let j = i + 1; j < projected.length; j++) {
      const a = projected[i], b = projected[j], half = a.half + b.half;
      if (Math.abs(a.x - b.x) >= half || Math.abs(a.y - b.y) >= half * 1.4) continue;
      projected[i] = merge(a, b);
      projected.splice(j, 1);
      i = -1;
      break;
    }
  }
  // A single instanced transparent draw needs its own back-to-front ordering.
  projected.sort((a, b) => b.depth - a.depth || a.item.id - b.item.id);
  return projected.map(p => p.item);
}

export class ProblemIcons {
  readonly mesh: THREE.Mesh;
  private geo: THREE.InstancedBufferGeometry;
  private pos: THREE.InstancedBufferAttribute;
  private icon: THREE.InstancedBufferAttribute;
  private count: THREE.InstancedBufferAttribute;
  private cap = 0;
  private mat: THREE.ShaderMaterial;

  constructor(scene: THREE.Scene) {
    this.geo = new THREE.InstancedBufferGeometry();
    const q = new THREE.PlaneGeometry(1, 1);
    this.geo.index = q.index;
    this.geo.setAttribute('position', q.getAttribute('position'));
    this.geo.setAttribute('uv', q.getAttribute('uv'));
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(0), 4);
    this.icon = new THREE.InstancedBufferAttribute(new Float32Array(0), 1);
    this.count = new THREE.InstancedBufferAttribute(new Float32Array(0), 1);
    this.grow(256);
    this.mat = new THREE.ShaderMaterial({
      uniforms: { tIcons: { value: drawAtlas() }, tDigits: { value: drawDigits() }, uTime: { value: 0 }, uPx: { value: 1 } },
      vertexShader: /* glsl */ `
        attribute vec4 iPos; // xyz + phase
        attribute float iIcon;
        attribute float iCount; // buildings behind this bubble (1 = one building)
        uniform float uTime;
        varying vec2 vUv;
        varying vec2 vQ;
        varying float vFade;
        varying float vCount;
        void main() {
          vec3 p = iPos.xyz;
          p.y += sin(uTime * 2.4 + iPos.w) * 0.6;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = -mv.z;
          // constant-ish screen size: grows with distance, clamped (bubbleSize() in JS)
          bool many = iCount > 1.5;
          // (a single icon's floor of 3.2 m made the ones next to the camera balloon to twice the others)
          float s = many ? clamp(dist * 0.035, 3.2, 140.0) * min(2.0, 1.25 + 0.12 * log2(iCount)) : clamp(dist * 0.03, 1.0, 22.0) * (abs(iIcon - ${ROAD_ICON.toFixed(1)}) < 0.5 ? ${ROAD_SCALE.toFixed(2)} : 1.0);
          // the same size on the screen at any field of view (projectionMatrix[1][1] is 1 / tan of half of it)
          s /= projectionMatrix[1][1] * ${TAN25.toFixed(6)};
          mv.xy += position.xy * s;
          vFade = 1.0 - (many ? smoothstep(3600.0, 4400.0, dist) : smoothstep(1400.0, 1900.0, dist));
          vUv = vec2((iIcon + uv.x) / ${COLS.toFixed(1)}, uv.y);
          vQ = uv;
          vCount = iCount;
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        uniform sampler2D tIcons;
        uniform sampler2D tDigits;
        varying vec2 vUv;
        varying vec2 vQ;
        varying float vFade;
        varying float vCount;
        void main() {
          vec4 c = texture2D(tIcons, vUv);
          if (vCount > 1.5) {
            // the count: a dark disc with a white ring at the top right, "99+" past 99
            vec2 q = (vQ - vec2(0.79, 0.79)) / 0.21;
            float d = length(q);
            if (d < 1.0) {
              vec3 col = d > 0.84 ? vec3(1.0) : vec3(0.012, 0.01, 0.02);
              float n = min(floor(vCount + 0.5), 100.0);
              float digits = n > 99.5 ? 3.0 : n > 9.5 ? 2.0 : 1.0;
              float w = 1.3 / digits;
              float gx = (q.x + 0.65) / w;
              if (abs(q.y) < 0.62 && gx >= 0.0 && gx < digits) {
                float k = floor(gx);
                float glyph = digits > 2.5 ? (k > 1.5 ? 10.0 : 9.0) : digits > 1.5 ? (k < 0.5 ? floor(n / 10.0) : mod(n, 10.0)) : n;
                col = mix(col, vec3(1.0), texture2D(tDigits, vec2((glyph + fract(gx)) / 11.0, q.y / 1.24 + 0.5)).a);
              }
              c = vec4(col, 1.0);
            }
          }
          if (c.a < 0.08) discard;
          gl_FragColor = vec4(c.rgb, c.a * vFade);
          #include <colorspace_fragment>
        }`,
      transparent: true,
      depthWrite: false,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.name = 'problem-icons';
    this.mesh.userData.mapAnnotation = true;
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 20;
    scene.add(this.mesh);
    const before = scene.onBeforeRender;
    scene.onBeforeRender = (...args) => {
      before.apply(scene, args);
      const [renderer, , camera] = args;
      if (!(camera as THREE.PerspectiveCamera).isPerspectiveCamera) return;
      // Water's oblique mirror pass runs after the main scene. Keep the layout
      // and hit targets of the view the player sees when that pass renders.
      const projection = camera.projectionMatrix.elements;
      if (camera.userData.isPlanarReflection || projection[2] !== 0 || projection[6] !== 0) return;
      const rect = renderer.domElement.getBoundingClientRect();
      this.layout(camera as THREE.PerspectiveCamera, rect.width, rect.height, sceneViews.get(scene) ?? 'none');
    };
  }

  private grow(n: number) {
    this.cap = n;
    this.pos = new THREE.InstancedBufferAttribute(new Float32Array(n * 4), 4);
    this.icon = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    this.count = new THREE.InstancedBufferAttribute(new Float32Array(n), 1);
    this.pos.setUsage(THREE.DynamicDrawUsage);
    this.icon.setUsage(THREE.DynamicDrawUsage);
    this.count.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('iPos', this.pos);
    this.geo.setAttribute('iIcon', this.icon);
    this.geo.setAttribute('iCount', this.count);
  }

  private items: ProblemItem[] = [];
  private source: ProblemItem[] = [];
  private v = new THREE.Vector3();

  /** the bubbles shown right now (tests, the hover tip) */
  get shown(): readonly ProblemItem[] {
    return this.items;
  }

  /**
   * The icon under a screen point (client px), nearest the camera first. The
   * shader sizes icons by distance; the same rule is used here.
   */
  pick(camera: THREE.PerspectiveCamera, rect: DOMRect, cx: number, cy: number): ProblemItem | null {
    if (!this.mesh.visible) return null;
    let best: ProblemItem | null = null, bd = Infinity;
    const k = rect.height * camera.projectionMatrix.elements[5] / 2, wide = 1 / (camera.projectionMatrix.elements[5] * TAN25);
    for (const it of this.items) {
      const n = it.n ?? 1;
      const phase = (Math.abs(it.id) * 1.7) % 6.28;
      this.v.set(it.x, it.y + Math.sin(this.mat.uniforms.uTime.value * 2.4 + phase) * 0.6, it.z).applyMatrix4(camera.matrixWorldInverse);
      const dist = -this.v.z;
      if (dist <= camera.near) continue;
      if (dist > (n > 1 ? 4400 : 1900)) continue;
      this.v.applyMatrix4(camera.projectionMatrix);
      if (this.v.z > 1) continue;
      const sx = rect.left + ((this.v.x + 1) / 2) * rect.width, sy = rect.top + ((1 - this.v.y) / 2) * rect.height;
      const half = (bubbleSize(dist, n, it.p, wide) * k) / dist / 2 + 3;
      if (Math.abs(cx - sx) <= half && Math.abs(cy - sy) <= half * 1.4 && dist < bd) { bd = dist; best = it; }
    }
    return best;
  }

  /** Replace all icons. */
  set(items: ProblemItem[]) {
    this.source = items.slice();
    this.upload(items);
  }

  /** Called before Three uploads the instance attributes for this view. */
  layout(camera: THREE.PerspectiveCamera, width: number, height: number, view = 'none') {
    this.upload(clusterProblemItems(this.source, camera, width, height, view, this.mat.uniforms.uTime.value));
  }

  private upload(items: ProblemItem[]) {
    this.items = items.slice();
    if (items.length > this.cap) this.grow(Math.ceil(items.length * 1.5));
    const P = this.pos.array as Float32Array, I = this.icon.array as Float32Array, N = this.count.array as Float32Array;
    items.forEach((it, i) => {
      P[i * 4] = it.x; P[i * 4 + 1] = it.y; P[i * 4 + 2] = it.z; P[i * 4 + 3] = (Math.abs(it.id) * 1.7) % 6.28;
      I[i] = PROBLEMS.indexOf(it.p);
      N[i] = it.n ?? 1;
    });
    this.pos.needsUpdate = true;
    this.icon.needsUpdate = true;
    this.count.needsUpdate = true;
    this.geo.instanceCount = items.length;
  }

  tick(dt: number) {
    this.mat.uniforms.uTime.value += dt;
  }

  set visible(v: boolean) { this.mesh.visible = v; }
}
