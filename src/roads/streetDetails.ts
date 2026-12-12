import * as THREE from 'three';
import { bindPropShadow } from '../render/propShadowLod';
import { withVisualRandom } from '../render/visualRandom';
import { lerp, locate, norm, sub, V2 } from '../core/math';
import type { RoadNetwork, RSeg } from './network';
import { carriageHalf, ROAD_TYPES } from './roadTypes';
import { curbOffset, edgeLift, SURF_LIFT, WALK_TOP, ZEBRA_EDGE } from './roadSection';
import { litByLamps } from '../world/nightLights';
import { junctionShape, legPaint, visualTrim } from './roadJunction';

interface Frame {
  p: V2;
  t: V2;
  y: number;
  ground: number;
}

interface Placement {
  x: number;
  y: number;
  z: number;
  yaw: number;
  sx?: number;
  sy?: number;
  sz?: number;
}

interface PolePoint extends Placement {
  rx: number;
  rz: number;
}

interface SignalPlacement extends Placement {
  nodeId: number;
  segId: number;
}

interface TextPanel extends Placement {
  text: string;
  kind: 'street' | 'speed' | 'road' | 'arrow' | 'stop' | 'sticker';
  w: number;
  h: number;
  horizontal?: boolean;
  rise?: number;
}

export type SignalAspect = 'red' | 'yellow' | 'green';
/** Boolean providers remain supported for simple red/green integrations. */
export type SignalStateProvider = (nodeId: number, segId: number) => SignalAspect | boolean;

const frameAt = (seg: RSeg, d: number): Frame => {
  const { i, f } = locate(seg.samp, d);
  const a = seg.samp.pts[i], b = seg.samp.pts[i + 1];
  return {
    p: { x: lerp(a.x, b.x, f), z: lerp(a.z, b.z, f) },
    t: norm(sub(b, a)),
    y: lerp(seg.hs[i], seg.hs[i + 1], f),
    ground: lerp(seg.ground[i], seg.ground[i + 1], f),
  };
};

const yawAt = (f: Frame) => Math.atan2(f.t.x, f.t.z);
const sideAt = (f: Frame) => ({ x: -f.t.z, z: f.t.x });
const signalY = 5.64;
const lenses = [signalY + .39, signalY, signalY - .39];
// The approach is local -Z. These offsets put lettering on the traffic side
// of the metal, and souvenir stickers between the post and the outside edge.
const plateOffset = .043, plateDepth = .014, bladeDepth = .086;
const stopWidth = .78;

/** Work in millimetres so the letterforms, border and bolts survive the very
 * different aspect ratios of a street blade and a speed limit plate. */
function paintPlate(ctx: CanvasRenderingContext2D, p: TextPanel, cellW: number, cellH: number) {
  const w = p.w * 1000, h = p.h * 1000;
  ctx.scale(cellW / w, cellH / h);
  const paper = '#ecece2', ink = '#181c21';
  const words = (s: string, y: number, size: number, max: number, color: string) => {
    ctx.font = `bold ${size}px Arial, sans-serif`;
    ctx.fillStyle = color;
    ctx.fillText(s, w / 2, y, max);
  };
  const bolt = (x: number, y: number) => {
    for (const [offset, r, color] of [[4, 13, '#303433'], [0, 12, '#c6c9bd'], [1, 7, '#676d6a']] as const) {
      ctx.fillStyle = color;
      ctx.beginPath(); ctx.arc(x, y + offset, r, 0, 2 * Math.PI); ctx.fill();
    }
    ctx.fillStyle = paper; ctx.fillRect(x - 6, y - 6, 12, 4);
  };
  const outline = (inset: number) => {
    ctx.beginPath();
    if (p.kind === 'stop') {
      const r = (w / 2 - inset) / Math.cos(Math.PI / 8);
      for (let i = 0; i < 8; i++) {
        const a = (i + .5) * Math.PI / 4;
        ctx.lineTo(w / 2 + r * Math.cos(a), h / 2 + r * Math.sin(a));
      }
      ctx.closePath();
    } else ctx.roundRect(inset, inset, w - 2 * inset, h - 2 * inset, 22);
  };
  if (p.kind === 'sticker') {
    ctx.translate(w / 2, h / 2); ctx.rotate(-.092); ctx.translate(-w / 2, -h / 2);
    ctx.fillStyle = '#eee6cd'; ctx.fillRect(8, 12, w - 16, h - 24);
    ctx.fillStyle = '#962e1a'; ctx.fillRect(11, 15, w - 22, 26);
    words('SLOP CANNON', 29, 19, w - 32, paper);
    words('HONK', 67, 53, w - 34, ink);
    words('IF I LANDED', 99, 21, w - 34, ink);
    return;
  }
  const speed = p.kind === 'speed';
  const fill = ctx.createLinearGradient(0, 0, .17 * w, h);
  fill.addColorStop(0, speed ? '#faf9ef' : p.kind === 'stop' ? '#cd2d22' : '#216548');
  fill.addColorStop(1, speed ? '#cecec4' : p.kind === 'stop' ? '#9c1614' : '#0b422e');
  outline(4); ctx.fillStyle = fill; ctx.fill();
  outline(speed ? 23 : 21);
  ctx.lineWidth = p.kind === 'stop' ? 24 : 14;
  ctx.strokeStyle = speed ? ink : paper;
  ctx.stroke();
  if (p.kind === 'street') {
    words(p.text.toUpperCase(), 191, 241, w - 220, paper);
    for (const x of [61, w - 61]) bolt(x, h / 2);
  } else if (speed) {
    words('SPEED', 161, 155, 438, ink);
    words('LIMIT', 304, 155, 381, ink);
    words(p.text, 578, 435, 432, ink);
    for (const y of [56, h - 56]) bolt(w / 2, y);
  } else {
    words('STOP', 407, 317, 676, paper);
    for (const y of [113, h - 113]) bolt(w / 2, y);
  }
}

/** One two-sided light box. Each face has its own half of the atlas so the
 * message reads correctly both from the bus and from the sidewalk. */
function shelterPanel() {
  const geo = new THREE.BufferGeometry();
  const positions: number[] = [], normals: number[] = [], uvs: number[] = [];
  for (const side of [1, -1]) {
    for (const [u, v] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      positions.push(-.53 + side * .03, .72 + v * 1.48, (1 - 2 * u) * side * 1.31);
      normals.push(side, 0, 0);
      uvs.push(u, v * .5 + (side > 0 ? .5 : 0));
    }
  }
  geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  geo.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  geo.setIndex([0, 1, 2, 0, 2, 3, 4, 5, 6, 4, 6, 7]);
  return geo;
}

/** The powder-coated extrusions, seat boards and fasteners share one opaque draw material. */
function shelterHardware(foot: boolean) {
  const parts: THREE.BufferGeometry[] = [], colors: number[] = [];
  const add = (g: THREE.BufferGeometry, hex: number) => {
    const color = new THREE.Color(hex), n = g.index?.count ?? g.getAttribute('position').count;
    for (let i = 0; i < n; i++) colors.push(color.r, color.g, color.b);
    parts.push(g);
  };
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, tint: number, pitch = 0) =>
    add(new THREE.BoxGeometry(w,h,d).rotateZ(pitch).translate(x,y,z), tint);
  const alloy = 0xafb7b7, rail = 0x67767b, rubber = 0x374248;
  if (foot) {
    box(0,.5,0,.068,1,.068,alloy);
    box(0,.008,0,.155,.016,.15,rail);
    for (const end of [-1,1]) add(new THREE.CircleGeometry(.013,6).rotateX(-Math.PI/2)
      .translate(end*.054,.017,end*.051),0xd9dddc);
  } else {
    // Two folded roof pans meet at a raised ridge. Edge channels hide the sheet ends.
    for (const side of [-1,1]) {
      box(side*.322,2.37,0,.665,.047,3.26,0x9aa8a9,-side*.085);
      box(side*.644,2.322,0,.045,.094,3.28,rail);
      box(side*.664,2.361,0,.018,.021,3.29,alloy);
    }
    for (const z of [-1.47,0,1.47]) box(0,2.296,z,1.23,.074,.056,alloy);
    // The aluminum lightbox wraps both original poster faces. Leave its visible image unchanged.
    for (const z of [-1.34,1.34]) box(-.53,1.46,z,.092,1.55,.062,alloy);
    for (const y of [.704,2.216]) box(-.53,y,0,.088,.042,2.65,rail);
    for (const z of [-1.407,1.407]) for (const y of [.81,2.10]) box(-.53,y,z,.054,.058,.135,rail);
    for (const z of [-1.34,1.34]) for (const y of [.77,2.15]) for (const side of [-1,1])
      add(new THREE.CircleGeometry(.014,6).rotateY(side*Math.PI/2).translate(-.53+side*.047,y,z),rubber);
    for (const z of [-.80,.80]) {
      box(.12,.396,z,.52,.065,.073,rail);
      box(-.121,.622,z,.053,.45,.068,rail,.11);
    }
    for (let i=0;i<4;i++) {
      const x = -.105+i*.134;
      box(x,.463+Math.abs(i-1.4)*.006,0,.120,.048,2.19,[0x9b7151,0xb28b61,0xab825c,0xba956f][i]);
    }
    box(-.126,.674,0,.047,.105,2.19,0xa88562,.10);
    box(-.14,.794,0,.047,.105,2.19,0xb3906c,.10);
  }
  const result = mergeSimple(parts);
  result.setAttribute('color',new THREE.Float32BufferAttribute(colors,3));
  return result;
}

/** Road paint uses the driver's right and forward axes. Follow the slope
 * along the length of the marking, including the opposite approach. */
function roadPanel(seg: RSeg, d: number, direction: 1 | -1, w: number, h: number, text: string): TextPanel {
  const f = frameAt(seg, d);
  const a = frameAt(seg, Math.max(0, d - h / 2)), b = frameAt(seg, Math.min(seg.length, d + h / 2));
  return {
    x: f.p.x, y: Math.max(f.y, (a.y + b.y) / 2) + SURF_LIFT + .025, z: f.p.z,
    yaw: yawAt(f) + (direction < 0 ? Math.PI : 0), rise: direction * (b.y - a.y),
    w, h, text, kind: text === 'TURN' ? 'arrow' : 'road', horizontal: true,
  };
}
const hash01 = (a: number, b: number) => {
  let h = Math.imul(a ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(b + 17, 0xc2b2ae35);
  h ^= h >>> 16;
  return (h >>> 0) / 0xffffffff;
};

/** Scuffs in the zinc finish stay on the stock, including the thin edges.
 * The reflective faces and stickers are applied over it in the text pass. */
function plateFinish() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = 256;
  const ctx = canvas.getContext('2d')!;
  const data = ctx.createImageData(256, 256);
  for (let y = 0; y < 256; y++) {
    const grain = hash01(36, y) * 10;
    for (let x = 0; x < 256; x++) {
      const i = (y * 256 + x) * 4;
      const metal = 201 + grain + hash01(x, y) * 26 + hash01(x >> 2, y >> 2) * 9;
      data.data[i] = data.data[i+1] = data.data[i+2] = metal;
      data.data[i+3] = 255;
    }
  }
  ctx.putImageData(data, 0, 0);
  ctx.lineWidth = .6;
  for (let i = 0; i < 120; i++) {
    const x = hash01(i, 40) * 256, y = hash01(i, 41) * 256;
    ctx.strokeStyle = i % 3 ? '#424a502e' : '#ffffff91';
    ctx.beginPath(); ctx.moveTo(x, y);
    ctx.lineTo(x + 2 + hash01(i, 42) ** 4 * 29, y - hash01(i, 43) * 6); ctx.stroke();
  }
  const map = new THREE.CanvasTexture(canvas);
  map.colorSpace = THREE.SRGBColorSpace;
  return map;
}

function mergeSimple(geos: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const parts = geos.map((g) => (g.index ? g.toNonIndexed() : g));
  let n = 0;
  for (const g of parts) n += g.getAttribute('position').count;
  const pos = new Float32Array(n * 3), nor = new Float32Array(n * 3);
  let o = 0;
  for (const g of parts) {
    pos.set(g.getAttribute('position').array as Float32Array, o * 3);
    nor.set(g.getAttribute('normal').array as Float32Array, o * 3);
    o += g.getAttribute('position').count;
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  for (const g of parts) if (!geos.includes(g)) g.dispose();
  for (const g of geos) g.dispose();
  return out;
}

function transformAt(p: Placement, out: THREE.Matrix4) {
  const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw);
  out.compose(
    new THREE.Vector3(p.x, p.y, p.z),
    q,
    new THREE.Vector3(p.sx ?? 1, p.sy ?? 1, p.sz ?? 1),
  );
}

/** Procedural, instanced street furniture rebuilt with the road network. */
export class StreetDetails {
  readonly group = new THREE.Group();
  private meshes: THREE.Object3D[] = [];
  private signalBulbs?: THREE.InstancedMesh;
  private pedestrianBulbs?: THREE.InstancedMesh;
  private signalPlacements: SignalPlacement[] = [];
  private signalProvider?: SignalStateProvider;
  private signalColors = new Uint8Array(0);
  private readonly signalRed = new THREE.Color(0xff2b19);
  private readonly signalGreen = new THREE.Color(0x45ff4f);
  private readonly signalAmber = new THREE.Color(0xffb52a);
  private readonly signalRedDim = new THREE.Color(0x230a08);
  private readonly signalAmberDim = new THREE.Color(0x251807);
  private readonly signalGreenDim = new THREE.Color(0x09200b);

  private readonly darkMetal = new THREE.MeshStandardMaterial({ color: 0x44484b, roughness: 0.62, metalness: 0.38 });
  private readonly galvanized = new THREE.MeshStandardMaterial({ color: 0x8d9290, roughness: 0.52, metalness: 0.48 });
  private readonly wood = new THREE.MeshStandardMaterial({ color: 0x594534, roughness: 0.96 });
  private readonly white = new THREE.MeshStandardMaterial({ color: 0xe8e6db, roughness: 0.84 });
  private readonly signalDark = new THREE.MeshStandardMaterial({ color: 0x272b28, roughness: 0.68, metalness: 0.15 });
  private readonly plateMetal = new THREE.MeshStandardMaterial({ color: 0xcfd6d3, map: withVisualRandom(plateFinish), roughness: .47, metalness: .35 });
  private readonly yellow = new THREE.MeshStandardMaterial({ color: 0xd5961b, roughness: 0.72 });
  private readonly asphaltDark = new THREE.MeshBasicMaterial({ color: 0x171719, transparent: true, opacity: 0.6, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -5 });
  // The controller supplies instanceColor. The lens geometry has no vertex
  // colors, so requesting them here would multiply the lights by black.
  private readonly signalLight = new THREE.MeshBasicMaterial({ color: 0xffffff, toneMapped: false });
  private readonly wireMat = new THREE.LineBasicMaterial({ color: 0x252321, transparent: true, opacity: 0.78 });

  private readonly utilityPoleGeo: THREE.BufferGeometry;
  private readonly crossArmGeo = new THREE.BoxGeometry(1.5, 0.12, 0.12);
  private readonly railGeo = new THREE.BoxGeometry(0.32, 0.42, 6.25);
  private readonly railPostGeo = new THREE.BoxGeometry(0.16, 0.9, 0.16);
  private readonly reflectorGeo = new THREE.BoxGeometry(0.18, 0.18, 0.08);
  private readonly crosswalkGeo = new THREE.BoxGeometry(1, 0.025, 0.34);
  private readonly stainGeo = new THREE.CircleGeometry(1, 10).rotateX(-Math.PI / 2);
  private readonly signPostGeo = new THREE.CylinderGeometry(.039, .042, 2.42, 6, 1, true).translate(0, 1.09, 0);
  private readonly stopSignGeo = new THREE.CylinderGeometry(.422, .422, plateDepth, 8, 1, false, Math.PI / 8)
    .rotateX(Math.PI / 2).translate(0, 2.35, -plateOffset);
  private readonly plateGeo = withVisualRandom(() => new THREE.BoxGeometry(1, 1, 1));
  private readonly signalPoleGeo: THREE.BufferGeometry;
  private readonly signalArmGeo = new THREE.BoxGeometry(1, 0.12, 0.12).translate(0.5, signalY + .39, 0);
  private readonly signalHeadGeo: THREE.BufferGeometry = new THREE.BoxGeometry(.44, 1.22, .27).translate(0, signalY, 0);
  private readonly signalBulbGeo = new THREE.CircleGeometry(.149, 12).rotateY(Math.PI).translate(0, 0, -.142);
  private readonly pedestrianHeadGeo = new THREE.BoxGeometry(0.46, 0.5, 0.22).translate(0, 2.75, 0);
  private readonly pedestrianBulbGeo = new THREE.CircleGeometry(0.13, 8).rotateY(Math.PI).translate(0, 2.75, -0.12);
  private readonly hydrantGeo: THREE.BufferGeometry;
  private readonly mailboxGeo: THREE.BufferGeometry;
  private readonly shelterGeo = shelterHardware(false);
  private readonly shelterFoot = shelterHardware(true);
  private readonly shelterMaterial = new THREE.MeshStandardMaterial({vertexColors:true, roughness:.55, metalness:.26});
  private readonly adGeo = shelterPanel();
  private readonly adMat: THREE.MeshBasicMaterial;

  constructor() {
    const pole = new THREE.CylinderGeometry(0.1, 0.15, 7.5, 6).translate(0, 3.75, 0);
    const cap = new THREE.BoxGeometry(0.2, 0.2, 0.2).translate(0, 7.5, 0);
    this.utilityPoleGeo = mergeSimple([pole, cap]);

    const height = signalY + .52;
    const signalPole = new THREE.CylinderGeometry(0.078, 0.135, height, 7).translate(0, height / 2, 0);
    this.signalPoleGeo = signalPole.toNonIndexed();
    signalPole.dispose();
    // Visors and recessed round lenses replace three complete spheres. Keep
    // the housing one instanced batch, even in a city with thousands of heads.
    this.signalHeadGeo = withVisualRandom(() => mergeSimple([
      this.signalHeadGeo,
      ...lenses.map(y => new THREE.CylinderGeometry(.163, .176, .19, 8, 1, true, -1.8, 3.6)
        .rotateX(-Math.PI / 2).translate(0, y, -.225)),
    ]));

    const hydrantBody = new THREE.CylinderGeometry(0.15, 0.19, 0.62, 7).translate(0, 0.31, 0);
    const hydrantTop = new THREE.SphereGeometry(0.18, 7, 4).translate(0, 0.63, 0);
    const hydrantNozzle = new THREE.CylinderGeometry(0.08, 0.08, 0.42, 6).rotateZ(Math.PI / 2).translate(0, 0.42, 0);
    this.hydrantGeo = mergeSimple([hydrantBody, hydrantTop, hydrantNozzle]);

    const mailboxPost = new THREE.BoxGeometry(0.09, 1.05, 0.09).translate(0, 0.525, 0);
    const mailboxBox = new THREE.BoxGeometry(0.42, 0.36, 0.72).translate(0, 1.08, 0);
    this.mailboxGeo = mergeSimple([mailboxPost, mailboxBox]);

    this.adMat = new THREE.MeshBasicMaterial({ map: this.makeAdTexture(), toneMapped: false });
    // the crosswalk lines and stop bars are painted on the road, so they take the street lamps' pools like the zebra strip does
    // (unlit they showed up blue in the moonlight beside it)
    litByLamps(this.white);
  }

  setSignalStateProvider(provider?: SignalStateProvider) {
    this.signalProvider = provider;
    this.signalColors.fill(255);
  }

  rebuild(net: RoadNetwork) {
    for (const object of this.meshes) {
      this.group.remove(object);
      // Instanced meshes use shared geometry; wire geometry is rebuilt and owned here.
      if (object instanceof THREE.LineSegments) object.geometry.dispose();
      if (object.userData.ownedStreetDetail && object instanceof THREE.Mesh) {
        object.geometry.dispose();
        const material = object.material as THREE.Material & { map?: THREE.Texture | null };
        material.map?.dispose();
        material.dispose();
      }
    }
    this.meshes.length = 0;
    this.signalBulbs = undefined;
    this.pedestrianBulbs = undefined;
    this.signalPlacements.length = 0;

    const utilityPoles: Placement[] = [];
    const crossArms: Placement[] = [];
    const railBeams: Placement[] = [];
    const railPosts: Placement[] = [];
    const reflectors: Placement[] = [];
    const crosswalks: Placement[] = [];
    const stains: Placement[] = [];
    const signPosts: Placement[] = [];
    const stopSigns: Placement[] = [];
    const plates: Placement[] = [];
    const signalPoles: Placement[] = [];
    const signalArms: Placement[] = [];
    const signalHeads: Placement[] = [];
    const signalBulbPlacements: Placement[] = [];
    const pedestrianHeads: Placement[] = [];
    const pedestrianPlacements: Placement[] = [];
    const hydrants: Placement[] = [];
    const mailboxes: Placement[] = [];
    const shelters: Placement[] = [];
    const shelterFeet: Placement[] = [];
    const ads: Placement[] = [];
    const textPanels: TextPanel[] = [];
    const wirePositions: number[] = [];
    const roadsidePlate = (p: Placement, kind: 'speed' | 'stop', text: string, w: number, h: number, height: number) => {
      const s = Math.sin(p.yaw), c = Math.cos(p.yaw), y = p.y + height;
      const x = p.x - s * plateOffset, z = p.z - c * plateOffset, face = plateDepth / 2 + .001;
      if (kind === 'stop') stopSigns.push(p);
      else plates.push({ x, y, z, yaw: p.yaw, sx: w, sy: h, sz: plateDepth });
      textPanels.push({ x: x - s * face, y, z: z - c * face, yaw: Math.PI - p.yaw, w, h, text, kind });
      if (hash01(Math.floor(p.x), Math.floor(p.z)) < .125) {
        const side = kind === 'stop' ? .201 : .158;
        textPanels.push({ x: x + s * face + c * side, y: y - .13, z: z + c * face - s * side,
          yaw: -p.yaw, w: .184, h: .126, text: 'HONK', kind: 'sticker' });
      }
    };

    for (const seg of net.segs.values()) {
      const t = ROAD_TYPES[seg.type];
      const s0 = seg.trimA, s1 = seg.length - seg.trimB;
      if (s1 - s0 < 4) continue;

      if (t.id === 'gravel' || t.id === 'twoLane') {
        const side = (seg.id & 1) ? 1 : -1;
        const line: PolePoint[] = [];
        for (let d = s0 + 12; d < s1 - 8; d += 42) {
          const f = frameAt(seg, d), r = sideAt(f);
          const off = t.width / 2 + 2.2;
          const p: PolePoint = { x: f.p.x + r.x * off * side, y: f.y + edgeLift(t, off), z: f.p.z + r.z * off * side, yaw: yawAt(f), rx: r.x, rz: r.z };
          line.push(p);
          utilityPoles.push(p);
          crossArms.push({ ...p, y: p.y + 7.15 });
        }
        for (let i = 1; i < line.length; i++) this.addWireSpan(wirePositions, line[i - 1], line[i]);
      }

      for (let d = s0 + 3; d < s1 - 3; d += 6.2) {
        const f = frameAt(seg, d);
        if (f.y - f.ground <= 2.6 && t.id !== 'highway') continue;
        const r = sideAt(f), yaw = yawAt(f);
        for (const side of [-1, 1]) {
          const off = t.width / 2 - 0.35;
          railBeams.push({ x: f.p.x + r.x * off * side, y: f.y + 0.56, z: f.p.z + r.z * off * side, yaw });
          if ((Math.floor(d / 6.2) & 1) === 0) {
            railPosts.push({ x: f.p.x + r.x * off * side, y: f.y + 0.42, z: f.p.z + r.z * off * side, yaw });
            reflectors.push({ x: f.p.x + r.x * (off - 0.18) * side, y: f.y + 0.68, z: f.p.z + r.z * (off - 0.18) * side, yaw });
          }
        }
        if (t.median > 0) railBeams.push({ x: f.p.x, y: f.y + 0.56, z: f.p.z, yaw });
      }

      if (t.sidewalk > 0) {
        for (let d = s0 + 34 + (seg.id % 3) * 9; d < s1 - 10; d += 105) {
          const f = frameAt(seg, d), r = sideAt(f), side = ((Math.floor(d / 40) + seg.id) & 1) ? 1 : -1;
          const off = t.width / 2 + 0.65;
          hydrants.push({ x: f.p.x + r.x * off * side, y: f.y + edgeLift(t, off), z: f.p.z + r.z * off * side, yaw: yawAt(f) });
        }
        // (driveway aprons are part of the road mesh now: the curb ramps down where segDriveways says)
        // A long avenue can consist entirely of short downtown blocks.
        const block = t.centerTurn && seg.length <= 125 && seg.id % 4 === 0 && s1 - s0 >= 56;
        if (block || (seg.length > 125 && (t.id === 'twoLane' || t.centerTurn))) {
          const first = block ? (s0 + s1) * .5 - 6 : s0 + 62 + (seg.id % 3) * 18;
          for (let d = first; d < s1 - (block ? 18 : 34); d += 220) {
            const f = frameAt(seg, d), r = sideAt(f), side = (seg.id & 1) ? 1 : -1;
            const off = curbOffset(t) + t.sidewalk * .5;
            const sx = Math.min(1, (t.sidewalk - .16) / 1.35);
            const p = { x: f.p.x + r.x * off * side, y: f.y + WALK_TOP, z: f.p.z + r.z * off * side, yaw: yawAt(f) + (side < 0 ? Math.PI : 0), sx };
            shelters.push(p);
            ads.push(p);
            // The shelter roof and seat stay level; each plumb leg ends at the
            // individual elevation of the sloping sidewalk below its anchor.
            const foot = (x: number, z: number, top: number) => {
              const ground = frameAt(seg, d + side*z).y + WALK_TOP;
              shelterFeet.push({x:p.x + Math.cos(p.yaw)*x*sx + Math.sin(p.yaw)*z,
                y:ground, z:p.z - Math.sin(p.yaw)*x*sx + Math.cos(p.yaw)*z,
                yaw:p.yaw, sx, sy:Math.max(.08,p.y + top - ground)});
            };
            for (const z of [-1.47,1.47]) for (const x of [-.53,.53]) foot(x,z,2.31);
            for (const z of [-.80,.80]) foot(.12,z,.408);
          }
        }
      }
      if (t.id === 'gravel' || t.id === 'twoLane') {
        for (let d = s0 + 25 + (seg.id % 4) * 7; d < s1 - 8; d += 78) {
          const f = frameAt(seg, d), r = sideAt(f), side = ((Math.floor(d / 60) + seg.id) & 1) ? 1 : -1;
          const off = t.width / 2 + 1.0;
          mailboxes.push({ x: f.p.x + r.x * off * side, y: f.y + edgeLift(t, off), z: f.p.z + r.z * off * side, yaw: yawAt(f) + (side > 0 ? 0 : Math.PI) });
        }
      }

      // Parked-car drips appear in repeatable curbside stall positions.
      if (t.id === 'twoLane') {
        for (let d = s0 + 16; d < s1 - 10; d += 19) {
          const f = frameAt(seg, d), r = sideAt(f), side = ((Math.floor(d / 19) + seg.id) & 1) ? 1 : -1;
          const off = Math.max(0.8, carriageHalf(t) - 0.9);
          stains.push({ x: f.p.x + r.x * off * side, y: f.y + 0.105, z: f.p.z + r.z * off * side, yaw: yawAt(f), sx: 0.34, sz: 0.82 });
        }
      }

      const ageYears = Math.max(0, (net.day - seg.builtDay) / 365);
      const damageCount = Math.min(8, Math.floor(Math.max(0, ageYears - 0.35) * seg.length / 155));
      for (let k = 0; k < damageCount; k++) {
        const d = s0 + 8 + hash01(seg.id, k * 7) * Math.max(1, s1 - s0 - 16);
        const f = frameAt(seg, d), r = sideAt(f);
        const lateral = (hash01(seg.id, k * 7 + 1) - 0.5) * carriageHalf(t) * 1.55;
        const x = f.p.x + r.x * lateral, z = f.p.z + r.z * lateral;
        const size = 0.22 + hash01(seg.id, k * 7 + 2) * 0.34;
        stains.push({ x, y: f.y + 0.11, z, yaw: yawAt(f), sx: size * 1.25, sz: size });
        // Two connected line segments suggest branching cracks at almost no geometry cost.
        const tx = f.t.x, tz = f.t.z, len = 0.65 + size;
        wirePositions.push(
          x - tx * len, f.y + 0.115, z - tz * len, x, f.y + 0.115, z,
          x, f.y + 0.115, z, x + (tx + r.x * 0.45) * len, f.y + 0.115, z + (tz + r.z * 0.45) * len,
        );
      }

      if (t.id === 'twoLane' && seg.length > 78 && seg.id % 4 === 0) {
        const panel = roadPanel(seg, seg.length * .5, 1, 2.9, 5.4, seg.id % 8 === 0 ? 'SCHOOL' : 'SLOW');
        const r = sideAt(frameAt(seg, seg.length * .5));
        panel.x += r.x * t.laneW * .5;
        panel.z += r.z * t.laneW * .5;
        textPanels.push(panel);
      }
    }

    for (const node of net.nodes.values()) {
      if (node.segs.length < 2) continue;
      const segs = node.segs.map((id) => net.segs.get(id)).filter((s): s is RSeg => !!s);
      const signalized = segs.length >= 3 && segs.some((s) => ROAD_TYPES[s.type].signals);
      const shape = segs.length >= 3 ? junctionShape(net, node.id) : null;
      for (const seg of segs) {
        const t = ROAD_TYPES[seg.type];
        const atA = seg.a === node.id;
        const dir = atA ? 1 : -1;
        const renderTrim = visualTrim(net, seg, node.id);
        // furniture starts beyond both the sim's trim and the drawn curb return
        const base = atA ? Math.max(seg.trimA, renderTrim) : seg.length - Math.max(seg.trimB, renderTrim);
        // the zebra rungs and the stop bar go where roadJunction.ts's legMarks puts them: past the crossing road's kerb and
        // short of the nose of a stopped car (the same span the textured zebra strip in roadMesh.ts covers)
        const paint = legPaint(net, seg, node.id, shape);
        const at = (d: number) => Math.max(0, Math.min(seg.length, atA ? d : seg.length - d));
        // paint over the junction's asphalt rides on it: that slopes from the node's height (at the node) to the leg's at its
        // mouth (renderTrim), which on a hillside is a few centimetres off the leg's own profile
        const lift = (d: number, f: Frame, up: number) => {
          if (d >= renderTrim || renderTrim < 0.1) return f.y + up;
          const m = frameAt(seg, at(renderTrim));
          return Math.max(f.y + up, node.y + SURF_LIFT + 0.004 + (m.y - node.y) * (d / renderTrim) + up - 0.06 + 0.02);
        };
        // The crossing is the textured zebra strip roadMesh.ts lays from z0 + EDGE to z1 - EDGE (bars along the road), framed by
        // a transverse line at each end: a ladder crosswalk. (These used to be seven rungs across the whole strip, which the strip
        // hid except for its last few centimetres and the ends of each rung; only where a real junction has a strip.)
        if (t.sidewalk > 0 && segs.length >= 3 && paint.cross) {
          for (const d of [paint.z0 + ZEBRA_EDGE / 2, paint.z1 - ZEBRA_EDGE / 2]) {
            const f = frameAt(seg, at(d));
            crosswalks.push({ x: f.p.x, y: lift(d, f, 0.105), z: f.p.z, yaw: yawAt(f), sx: paint.half * 2, sz: (ZEBRA_EDGE - 0.02) / 0.34 });
          }
        }
        // Keep both crosswalks. A one-way street has only one approaching end.
        if (segs.length < 3 || (t.oneWay && atA)) continue;
        // (a sign or signal post stands 3.6 m past the sim's trim as before, but no more than 2.5 m behind the stop bar, and
        // never on the corner slab: the bar now sits nearer the junction than the old fixed offset put it)
        const postD = Math.max(renderTrim + 0.6, Math.min(Math.abs(base - (atA ? 0 : seg.length)) + 3.6, paint.bar + 2.5));
        const d = Math.max(0, Math.min(seg.length, atA ? postD : seg.length - postD));
        const f = frameAt(seg, d), r = sideAt(f);
        const approachSide = atA ? -1 : 1;
        const barFrame = frameAt(seg, at(paint.bar));
        const barSide = sideAt(barFrame), ch = carriageHalf(t);
        const approachCentre = t.oneWay ? 0 : approachSide * ch * .5;
        crosswalks.push({
          x: barFrame.p.x + barSide.x * approachCentre,
          y: lift(paint.bar, barFrame, 0.108),
          z: barFrame.p.z + barSide.z * approachCentre,
          yaw: yawAt(barFrame), sx: Math.max(1, (t.oneWay ? 2 : 1) * ch - .35), sz: 1.1,
        });
        if (t.centerTurn && seg.length - seg.trimA - seg.trimB > 28)
          textPanels.push(roadPanel(seg, base + dir * 11, atA ? -1 : 1, 2.55, 4.5, 'TURN'));
        const off = t.width / 2 + 0.45;
        const x = f.p.x + r.x * off * approachSide;
        const z = f.p.z + r.z * off * approachSide;
        const yaw = yawAt(f) + (atA ? Math.PI : 0);
        if (signalized) {
          const armLength = off - (ch - t.lanesPerDir * t.laneW * .5);
          const p: SignalPlacement = { x, y: f.y + edgeLift(t, off), z, yaw, nodeId: node.id, segId: seg.id };
          signalPoles.push(p);
          signalArms.push({ ...p, sx: armLength });
          const head = { ...p, x: x + Math.cos(yaw) * armLength, z: z - Math.sin(yaw) * armLength };
          signalHeads.push(head);
          this.signalPlacements.push(head);
          for (const height of lenses) signalBulbPlacements.push({ ...head, y: head.y + height });
          const walk = { ...p, yaw: yaw - Math.PI / 2 };
          pedestrianHeads.push(walk);
          pedestrianPlacements.push(walk);
        } else {
          const p = { x, y: f.y + edgeLift(t, off), z, yaw };
          signPosts.push(p);
          roadsidePlate(p, 'stop', 'STOP', stopWidth, stopWidth, 2.35);
        }
      }

      // One shared pole carries up to two crossing street blades.
      const named = [...new Map(segs.map((s) => [s.name, s])).values()].slice(0, 2);
      const anchor = named[0];
      if (anchor && named.length >= 2) {
        const atA = anchor.a === node.id, aTrim = Math.max(atA ? anchor.trimA : anchor.trimB, visualTrim(net, anchor, node.id));
        const base = atA ? aTrim : anchor.length - aTrim;
        const f = frameAt(anchor, Math.max(0, Math.min(anchor.length, base + (atA ? 1 : -1) * 5)));
        const r = sideAt(f), off = ROAD_TYPES[anchor.type].width / 2 + 0.75;
        const pole = { x: f.p.x + r.x * off, y: f.y + edgeLift(ROAD_TYPES[anchor.type], off), z: f.p.z + r.z * off, yaw: yawAt(f) };
        signPosts.push({ ...pole, sy: 2.74 / 2.3 });
        for (let i = 0; i < named.length; i++) {
          const road = named[i];
          const rf = frameAt(road, road.a === node.id ? 0 : road.length);
          const w = Math.min(3.15, Math.max(1.52, .175 * road.name.length + .26));
          const y = pole.y + 2.22 + i * .43, yaw = Math.PI / 2 - yawAt(rf);
          plates.push({ ...pole, y, yaw: -yaw, sx: w, sy: .36, sz: bladeDepth });
          textPanels.push({ ...pole, y, yaw, w, h: .36, text: road.name, kind: 'street' });
        }
      }
    }

    // Repeated speed signs reuse just a handful of atlas labels.
    for (const seg of net.segs.values()) {
      const t = ROAD_TYPES[seg.type];
      if (t.id === 'gravel' || seg.length < 70) continue;
      const d = Math.min(seg.length - seg.trimB - 10, seg.trimA + 18);
      if (d <= seg.trimA) continue;
      const f = frameAt(seg, d), r = sideAt(f), off = t.width / 2 + 0.7;
      const p = { x: f.p.x + r.x * off, y: f.y + edgeLift(t, off), z: f.p.z + r.z * off, yaw: yawAt(f) };
      signPosts.push({ ...p, sy: 2.24 / 2.3 });
      roadsidePlate(p, 'speed', String(Math.round((t.speed * 2.237) / 5) * 5), .56, .78, 1.92);
    }

    this.addInstances(this.utilityPoleGeo, this.wood, utilityPoles, true);
    this.addInstances(this.crossArmGeo, this.wood, crossArms, true);
    this.addInstances(this.railGeo, this.galvanized, railBeams, true);
    this.addInstances(this.railPostGeo, this.darkMetal, railPosts, true);
    this.addInstances(this.reflectorGeo, this.yellow, reflectors, false);
    this.addInstances(this.crosswalkGeo, this.white, crosswalks, false, 3);
    this.addInstances(this.stainGeo, this.asphaltDark, stains, false, 4);
    this.addInstances(this.signPostGeo, this.galvanized, signPosts, true);
    this.addInstances(this.stopSignGeo, this.plateMetal, stopSigns, true);
    withVisualRandom(() => this.addInstances(this.plateGeo, this.plateMetal, plates, true));
    this.addInstances(this.signalPoleGeo, this.darkMetal, signalPoles, true);
    this.addInstances(this.signalArmGeo, this.darkMetal, signalArms, true);
    this.addInstances(this.signalHeadGeo, this.signalDark, signalHeads, true);
    this.signalBulbs = this.addInstances(this.signalBulbGeo, this.signalLight, signalBulbPlacements, false);
    this.addInstances(this.pedestrianHeadGeo, this.signalDark, pedestrianHeads, true);
    this.pedestrianBulbs = this.addInstances(this.pedestrianBulbGeo, this.signalLight, pedestrianPlacements, false);
    this.addInstances(this.hydrantGeo, this.yellow, hydrants, true);
    this.addInstances(this.mailboxGeo, this.galvanized, mailboxes, true);
    this.addInstances(this.shelterGeo, this.shelterMaterial, shelters, true);
    this.addInstances(this.shelterFoot, this.shelterMaterial, shelterFeet, true);
    this.addInstances(this.adGeo, this.adMat, ads, false);
    const textMesh = this.buildTextMesh(textPanels);
    if (textMesh) this.addObject(textMesh);

    if (wirePositions.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(wirePositions, 3));
      geo.computeBoundingSphere();
      const wires = new THREE.LineSegments(geo, this.wireMat);
      this.addObject(wires);
    }
    this.signalColors = new Uint8Array(this.signalPlacements.length);
    this.signalColors.fill(255);
    this.updateSignals();
  }

  updateSignals() {
    const bulbs = this.signalBulbs;
    if (!bulbs) return;
    let changed = false;
    for (let i = 0; i < this.signalPlacements.length; i++) {
      const p = this.signalPlacements[i];
      const supplied = this.signalProvider?.(p.nodeId, p.segId);
      const state = supplied === true || supplied === 'green' ? 1 : supplied === false || supplied === 'red' ? 0 : 2;
      if (this.signalColors[i] === state) continue;
      this.signalColors[i] = state;
      bulbs.setColorAt(i * 3, state === 0 ? this.signalRed : this.signalRedDim);
      bulbs.setColorAt(i * 3 + 1, state === 2 ? this.signalAmber : this.signalAmberDim);
      bulbs.setColorAt(i * 3 + 2, state === 1 ? this.signalGreen : this.signalGreenDim);
      this.pedestrianBulbs?.setColorAt(i, state === 0 ? this.signalGreen : this.signalRed);
      changed = true;
    }
    if (changed && bulbs.instanceColor) bulbs.instanceColor.needsUpdate = true;
    if (changed && this.pedestrianBulbs?.instanceColor) this.pedestrianBulbs.instanceColor.needsUpdate = true;
  }

  private makeAdTexture() {
    const canvas = document.createElement('canvas');
    canvas.width = 768;
    canvas.height = 864;
    const ctx = canvas.getContext('2d')!;
    const ink = '#122639', paper = '#f4e8cd', orange = '#ec552d';
    const label = (text: string, x: number, y: number, size: number, color: string, width: number) => {
      ctx.fillStyle = color;
      ctx.font = `900 ${size}px Arial Black, Arial, sans-serif`;
      ctx.fillText(text, x, y, width);
    };
    for (let i = 0; i < 2; i++) {
      ctx.save();
      ctx.translate(0, i * 432);
      ctx.fillStyle = '#292e30'; ctx.fillRect(0, 0, 768, 432);
      ctx.fillStyle = i ? paper : ink; ctx.fillRect(12, 12, 744, 408);
      const type = i ? ink : paper;
      // A WPA-style sun, skyline and one very optimistic dotted itinerary.
      ctx.fillStyle = orange; ctx.beginPath(); ctx.arc(611, 206, 116, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = type;
      for (let j = 0; j < 12; j++) {
        const h = 35 + hash01(j, 34) * 105;
        ctx.fillRect(478 + 21 * j, 335 - h, 21, h);
      }
      ctx.strokeStyle = type; ctx.lineWidth = 6; ctx.setLineDash([10, 10]);
      ctx.beginPath(); ctx.moveTo(462, 268); ctx.quadraticCurveTo(560, 25, 718, 62); ctx.stroke();
      ctx.fillStyle = type; ctx.beginPath(); ctx.arc(718, 62, 12, 0, Math.PI * 2); ctx.fill();
      label('SLOP CANNON    /    EXPRESS', 42, 68, 24, type, 393);
      label(i ? 'ONE WAY.' : 'NONSTOP*', 37, 198, 103, type, 420);
      label(i ? 'BY DESIGN.' : 'DOWNTOWN', 40, 287, 80, type, 397);
      ctx.fillStyle = orange; ctx.fillRect(12, 349, 744, 71);
      label(i ? 'RETURN TRIP SOLD SEPARATELY.  VERY SEPARATELY.' : '* STOPS EVENTUALLY.', 41, 398, 36, ink, 684);
      ctx.restore();
    }
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 4;
    return texture;
  }

  /** Street blades, speed signs, road words, and arrows share one rebuild-time atlas and draw call. */
  private buildTextMesh(panels: TextPanel[]) {
    if (!panels.length) return undefined;
    const cellW = 256, cellH = 96, cols = 8, maxLabels = 320;
    const unique = [...new Map(panels.map((p) => [`${p.kind}:${p.text}`, p])).values()];
    // Repeated traffic markings must survive even in a county with hundreds of street names.
    const labels = unique.sort((a,b) => Number(a.kind === 'street') - Number(b.kind === 'street')).slice(0, maxLabels);
    const rows = Math.ceil(labels.length / cols);
    let canvasH = 128;
    while (canvasH < rows * cellH) canvasH *= 2;
    const canvas = document.createElement('canvas');
    canvas.width = cellW * cols;
    canvas.height = Math.min(4096, canvasH);
    const ctx = canvas.getContext('2d')!;
    const slots = new Map<string, { x: number; y: number }>();

    for (let i = 0; i < labels.length; i++) {
      const p = labels[i], x = (i % cols) * cellW, y = Math.floor(i / cols) * cellH;
      slots.set(`${p.kind}:${p.text}`, { x, y });
      ctx.save();
      ctx.translate(x, y);
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (p.kind !== 'road' && p.kind !== 'arrow') {
        paintPlate(ctx, p, cellW, cellH);
      } else if (p.kind === 'arrow') {
        ctx.fillStyle = '#f1efe4';
        ctx.beginPath();
        ctx.moveTo(142, 91); ctx.lineTo(165, 91); ctx.lineTo(165, 53);
        ctx.lineTo(104, 53); ctx.lineTo(104, 72); ctx.lineTo(55, 43);
        ctx.lineTo(104, 14); ctx.lineTo(104, 33); ctx.lineTo(142, 33);
        ctx.closePath();
        ctx.fill();
      } else {
        ctx.fillStyle = '#f1efe4';
        const text = p.text.toUpperCase();
        let size = 62;
        do { ctx.font = `900 ${size--}px Arial Black, sans-serif`; } while (size > 28 && ctx.measureText(text).width > cellW - 10);
        ctx.fillText(text, cellW / 2, cellH / 2);
      }
      ctx.restore();
    }

    const pos: number[] = [], nor: number[] = [], uv: number[] = [], idx: number[] = [];
    for (const p of panels) {
      const slot = slots.get(`${p.kind}:${p.text}`);
      if (!slot) continue;
      const c = Math.cos(p.yaw), s = Math.sin(p.yaw);
      const xx = { x: p.horizontal ? -c : c, z: s }, zz = { x: p.horizontal ? s : -s, z: c };
      const dy = (p.rise ?? 0) * .5;
      const hw = p.w / 2, hh = p.h / 2;
      const base = pos.length / 3;
      const corners = p.horizontal
        ? [
            [p.x - xx.x * hw - zz.x * hh, p.y - dy, p.z - xx.z * hw - zz.z * hh],
            [p.x + xx.x * hw - zz.x * hh, p.y - dy, p.z + xx.z * hw - zz.z * hh],
            [p.x + xx.x * hw + zz.x * hh, p.y + dy, p.z + xx.z * hw + zz.z * hh],
            [p.x - xx.x * hw + zz.x * hh, p.y + dy, p.z - xx.z * hw + zz.z * hh],
          ]
        : [
            [p.x - xx.x * hw, p.y - hh, p.z - xx.z * hw],
            [p.x + xx.x * hw, p.y - hh, p.z + xx.z * hw],
            [p.x + xx.x * hw, p.y + hh, p.z + xx.z * hw],
            [p.x - xx.x * hw, p.y + hh, p.z - xx.z * hw],
          ];
      const offset = p.kind === 'street' ? bladeDepth / 2 + .001 : 0;
      for (const q of corners) {
        pos.push(q[0] + zz.x * offset, q[1], q[2] + zz.z * offset);
        nor.push(p.horizontal ? 0 : zz.x, p.horizontal ? 1 : 0, p.horizontal ? 0 : zz.z);
      }
      const u0 = slot.x / canvas.width, u1 = (slot.x + cellW) / canvas.width;
      const v0 = 1 - (slot.y + cellH) / canvas.height, v1 = 1 - slot.y / canvas.height;
      uv.push(u0, v0, u1, v0, u1, v1, u0, v1);
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
      if (p.kind === 'street') {
        // Each face has its own upright UVs. A DoubleSide quad shows the
        // front's lettering backwards when approached from the other street.
        for (const q of corners) {
          pos.push(q[0] - zz.x * offset, q[1], q[2] - zz.z * offset);
          nor.push(-zz.x, 0, -zz.z);
        }
        uv.push(u1, v0, u0, v0, u0, v1, u1, v1);
        const back = base + 4;
        idx.push(back, back + 2, back + 1, back, back + 3, back + 2);
      }
    }
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setIndex(idx);
    geometry.computeBoundingSphere();
    const texture = new THREE.CanvasTexture(canvas);
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = 8;
    // Paint and sign faces are cutouts. The transparent pass was blending
    // distant street names through the arrow on the approaching lane.
    const material = new THREE.MeshBasicMaterial({ map: texture, alphaTest: .42, side: THREE.FrontSide, polygonOffset: true, polygonOffsetFactor: -6, toneMapped: false });
    const mesh = new THREE.Mesh(geometry, material);
    mesh.renderOrder = 5;
    mesh.userData.ownedStreetDetail = true;
    return mesh;
  }

  private addWireSpan(out: number[], a: PolePoint, b: PolePoint) {
    for (const side of [-0.52, 0, 0.52]) {
      const ax = a.x + a.rx * side, az = a.z + a.rz * side;
      const bx = b.x + b.rx * side, bz = b.z + b.rz * side;
      const ay = a.y + 7.2, by = b.y + 7.2;
      const mx = (ax + bx) / 2, my = (ay + by) / 2 - 0.42, mz = (az + bz) / 2;
      out.push(ax, ay, az, mx, my, mz, mx, my, mz, bx, by, bz);
    }
  }

  private addInstances(
    geo: THREE.BufferGeometry,
    mat: THREE.Material,
    placements: Placement[],
    shadow: boolean,
    renderOrder = 0,
  ) {
    if (!placements.length) return undefined;
    const mesh = new THREE.InstancedMesh(geo, mat, placements.length);
    const m = new THREE.Matrix4();
    for (let i = 0; i < placements.length; i++) {
      transformAt(placements[i], m);
      mesh.setMatrixAt(i, m);
    }
    mesh.instanceMatrix.needsUpdate = true;
    mesh.castShadow = shadow;
    if (shadow) {
      let maxScale = 1;
      for (const p of placements) maxScale = Math.max(maxScale, p.sx ?? 1, p.sy ?? 1, p.sz ?? 1);
      bindPropShadow(mesh, maxScale);
    }
    mesh.receiveShadow = shadow;
    mesh.renderOrder = renderOrder;
    mesh.computeBoundingSphere();
    this.addObject(mesh);
    return mesh;
  }

  private addObject<T extends THREE.Object3D>(object: T) {
    this.meshes.push(object);
    this.group.add(object);
    return object;
  }
}
