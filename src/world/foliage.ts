// Procedural foliage atlas + realistic card-based tree models.
// Atlas regions are painted in neutral light grays so instance colors (and the
// seasons) supply the hue. Alpha cuts out the leaf silhouettes.
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { mulberry32 } from '../core/rng';
import { broadleafSprays } from '../art/bakedFacades';
import type { TreeKind } from './maps';

export const ATLAS = 1024;
export interface Rect { u0: number; v0: number; u1: number; v1: number }
const R = (x: number, y: number, w: number, h: number): Rect => ({ u0: x / ATLAS, v0: 1 - (y + h) / ATLAS, u1: (x + w) / ATLAS, v1: 1 - y / ATLAS });
export const REGIONS = {
  leafA: R(4, 4, 504, 504),
  leafB: R(516, 4, 504, 504),
  needles: R(4, 516, 504, 248),
  frond: R(516, 516, 504, 248),
  bark: R(4, 772, 248, 248),
  moss: R(260, 772, 248, 248),
  shrub: R(516, 772, 504, 248),
};

export function createFoliageAtlas(renderer: THREE.WebGLRenderer): THREE.DataTexture {
  const c = document.createElement('canvas');
  c.width = c.height = ATLAS;
  const ctx = c.getContext('2d')!;
  const rnd = mulberry32(99);
  const shade = (base: number, spread: number) => {
    const v = Math.max(0, Math.min(255, base + (rnd() - 0.5) * spread));
    return `rgb(${v * 0.96},${v},${v * 0.9})`;
  };
  // broadleaf clusters: twig sprays radiating from the base, each carrying real
  // leaf shapes (pointed ovate with a midrib, or lobed maple), lighter toward the
  // top and tip, denser at the center so the card has a natural ragged outline
  const leafPath = (s: number, lobed: boolean) => {
    ctx.beginPath();
    if (!lobed) {
      ctx.moveTo(0, 0);
      ctx.bezierCurveTo(s * 0.55, -s * 0.18, s * 0.72, -s * 0.9, 0, -s * 1.5);
      ctx.bezierCurveTo(-s * 0.72, -s * 0.9, -s * 0.55, -s * 0.18, 0, 0);
    } else {
      // five-lobed maple-ish outline
      const pts = 15;
      for (let i = 0; i <= pts; i++) {
        const a = -Math.PI / 2 + ((i / pts) * 2 - 1) * Math.PI * 0.95;
        const lobe = 0.62 + 0.38 * Math.pow(Math.abs(Math.cos(((i / pts) * 5) * Math.PI)), 0.6);
        const r = s * 1.05 * lobe;
        const px = Math.cos(a) * r, py = Math.sin(a) * r - s * 0.45;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
    }
  };
  const cluster = (x: number, y: number, w: number, h: number, leaves: number, seed: number, lobed = false) => {
    const rr = mulberry32(seed);
    const cx = x + w / 2, by = y + h * 0.78;
    const sprays = Math.round(leaves / 26);
    for (let sp = 0; sp < sprays; sp++) {
      // twig from near the base out toward a point in the crown
      const ang = -Math.PI / 2 + (rr() - 0.5) * 2.6;
      const len = (0.25 + Math.sqrt(rr()) * 0.5) * Math.min(w, h);
      const ex = cx + Math.cos(ang) * len * 0.9, ey = by + Math.sin(ang) * len;
      const mx = (cx + ex) / 2 + (rr() - 0.5) * 30, my = (by + ey) / 2 + (rr() - 0.5) * 30;
      ctx.strokeStyle = 'rgb(74,62,50)';
      ctx.lineWidth = 1.2 + rr() * 1.6;
      ctx.beginPath();
      ctx.moveTo(cx + (rr() - 0.5) * 20, by);
      ctx.quadraticCurveTo(mx, my, ex, ey);
      ctx.stroke();
      const n = 16 + Math.floor(rr() * 20);
      const sprayTone = (rr() - 0.5) * 30;
      for (let k = 0; k < n; k++) {
        const t = 0.35 + (k / n) * 0.7;
        // point on the quadratic twig
        const it = 1 - t;
        const tx = it * it * cx + 2 * it * t * mx + t * t * ex, ty = it * it * by + 2 * it * t * my + t * t * ey;
        const side = k % 2 ? 1 : -1;
        const la = ang + side * (0.5 + rr() * 0.7) + (rr() - 0.5) * 0.4;
        const sz = (lobed ? 7 : 6) + rr() * (lobed ? 7 : 6);
        const lx = tx + Math.cos(la) * sz * 0.4, ly = ty + Math.sin(la) * sz * 0.4;
        if (lx < x + 4 || lx > x + w - 4 || ly < y + 4 || ly > y + h - 4) continue;
        const top = 1 - (ly - y) / h;
        const rim = Math.hypot((lx - cx) / (w / 2), (ly - (y + h / 2)) / (h / 2));
        const base = 105 + top * 90 - rim * 22 + sprayTone;
        ctx.save();
        ctx.translate(lx, ly);
        ctx.rotate(la + Math.PI / 2);
        const g = ctx.createLinearGradient(0, 0, 0, -sz * 1.5);
        const v0 = Math.max(0, Math.min(255, base - 22 + (rr() - 0.5) * 30)), v1 = Math.max(0, Math.min(255, base + 18 + (rr() - 0.5) * 30));
        g.addColorStop(0, `rgb(${v0 * 0.95},${v0},${v0 * 0.88})`);
        g.addColorStop(1, `rgb(${v1 * 0.97},${v1},${v1 * 0.9})`);
        ctx.fillStyle = g;
        leafPath(sz, lobed);
        ctx.fill();
        // midrib + a darker edge on the shadow side
        ctx.strokeStyle = `rgba(40,45,30,${0.25 + rr() * 0.2})`;
        ctx.lineWidth = 0.7;
        ctx.beginPath();
        ctx.moveTo(0, 0);
        ctx.lineTo(0, -sz * (lobed ? 1.2 : 1.35));
        ctx.stroke();
        ctx.restore();
      }
    }
  };
  cluster(4, 4, 504, 504, 2600, 3);
  cluster(516, 4, 504, 504, 2100, 7, true);
  // conifer branch: a fan of needles from the left edge
  {
    const x = 4, y = 516, w = 504, h = 248;
    for (let k = 0; k < 3; k++) {
      ctx.strokeStyle = 'rgb(80,64,50)';
      ctx.lineWidth = 3 - k;
      ctx.beginPath();
      ctx.moveTo(x, y + h * 0.5);
      ctx.lineTo(x + w * (0.95 - k * 0.1), y + h * (0.5 + (k - 1) * 0.08));
      ctx.stroke();
    }
    for (let k = 0; k < 5200; k++) {
      const t = rnd();
      const px = x + t * w * 0.97;
      const spread = (1 - t) * h * 0.46 + 6;
      const py = y + h * 0.5 + (rnd() - 0.5) * 2 * spread;
      const a = (rnd() - 0.5) * 1.6 + (py < y + h / 2 ? -0.6 : 0.6);
      ctx.strokeStyle = shade(130 + (1 - Math.abs(py - (y + h / 2)) / (h / 2)) * 70, 60);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(px, py);
      ctx.lineTo(px + Math.cos(a) * 9, py + Math.sin(a) * 9);
      ctx.stroke();
    }
  }
  // palm frond: rib + drooping leaflets
  {
    const x = 516, y = 516, w = 504, h = 248;
    ctx.strokeStyle = 'rgb(150,140,110)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.moveTo(x, y + h * 0.5);
    ctx.quadraticCurveTo(x + w * 0.5, y + h * 0.42, x + w, y + h * 0.55);
    ctx.stroke();
    for (let k = 0; k < 120; k++) {
      const t = k / 120;
      const px = x + t * w, py = y + h * 0.5 - Math.sin(t * Math.PI) * h * 0.05;
      const len = Math.sin(t * Math.PI) * h * 0.46 + 10;
      for (const sgn of [-1, 1]) {
        ctx.strokeStyle = shade(175, 50);
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + len * 0.35, py + sgn * len);
        ctx.stroke();
      }
    }
  }
  // bark (tiles vertically)
  {
    const x = 4, y = 772, w = 248, h = 248;
    ctx.fillStyle = 'rgb(150,142,132)';
    ctx.fillRect(x, y, w, h);
    for (let k = 0; k < 420; k++) {
      const bx = x + rnd() * w;
      ctx.strokeStyle = `rgba(40,34,28,${0.2 + rnd() * 0.4})`;
      ctx.lineWidth = 1 + rnd() * 3;
      ctx.beginPath();
      ctx.moveTo(bx, y);
      ctx.bezierCurveTo(bx + (rnd() - 0.5) * 20, y + h * 0.3, bx + (rnd() - 0.5) * 20, y + h * 0.7, bx, y + h);
      ctx.stroke();
    }
  }
  // spanish moss
  {
    const x = 260, y = 772, w = 248;
    for (let k = 0; k < 900; k++) {
      const sx = x + 10 + rnd() * (w - 20);
      const len = 40 + rnd() * 190;
      ctx.strokeStyle = shade(185, 50);
      ctx.lineWidth = 1 + rnd();
      ctx.beginPath();
      ctx.moveTo(sx, y + 4);
      ctx.quadraticCurveTo(sx + (rnd() - 0.5) * 20, y + len * 0.5, sx + (rnd() - 0.5) * 16, y + len);
      ctx.stroke();
    }
  }
  cluster(516, 772, 504, 248, 1800, 11);
  // Canvas pixels with alpha 0 are black, which mipmapping would smear into
  // dark leaf fringes. Re-upload as data with the transparent texels padded.
  const img = ctx.getImageData(0, 0, ATLAS, ATLAS).data;
  const flipped = new Uint8Array(ATLAS * ATLAS * 4);
  for (let y = 0; y < ATLAS; y++) flipped.set(img.subarray((ATLAS - 1 - y) * ATLAS * 4, (ATLAS - y) * ATLAS * 4), y * ATLAS * 4);
  padTransparent(flipped, ATLAS, ATLAS);
  const tex = new THREE.DataTexture(flipped, ATLAS, ATLAS, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
  tex.generateMipmaps = true;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.needsUpdate = true;
  return tex;
}

/** Replace just the two broadleaf cards after the distant canopy silhouettes have been baked. */
export function finishNearFoliage(atlas: THREE.DataTexture) {
  const image = broadleafSprays(), target = atlas.image.data;
  if (!image || !target) return;
  const canvas = document.createElement('canvas');
  canvas.width = ATLAS; canvas.height = ATLAS / 2;
  const ctx = canvas.getContext('2d')!;
  for (let tile = 0; tile < 2; tile++) ctx.drawImage(image, tile * 512, 0, 512, 512, tile * 512 + 4, 4, 504, 504);
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const data = new Uint8Array(pixels.buffer, pixels.byteOffset, pixels.byteLength);
  padTransparent(data, canvas.width, canvas.height);
  const stride = 4 * ATLAS;
  for (let y = 0; y < canvas.height; y++) {
    target.set(data.subarray(y * stride, (y + 1) * stride), (ATLAS - 1 - y) * stride);
  }
  atlas.needsUpdate = true;
}

/**
 * A full mip chain whose alpha keeps each tile's coverage: averaging blurs
 * alpha, so a small tree picture's whole card crept over the alpha test and
 * distant trees drew as opaque rectangles (playtest: "rectangular cards on
 * thin dark stems"). Each level's alpha is rescaled per tile (a tree sprite,
 * or a patch of the leaf atlas) so the share of texels that pass `thr` matches
 * the full-size picture. Colour is averaged by alpha so edges don't darken.
 */
export function coverageMipmaps(base: Uint8Array, w: number, h: number, tileW: number, tileH: number, thr: number) {
  const levels: { data: Uint8Array; width: number; height: number }[] = [{ data: base, width: w, height: h }];
  const T = thr * 255;
  const tilesX = Math.max(1, Math.round(w / tileW)), tilesY = Math.max(1, Math.round(h / tileH));
  const coverOf = (d: Uint8Array, W: number, x0: number, y0: number, x1: number, y1: number, sc: number) => {
    let n = 0, c = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { n++; if (d[(y * W + x) * 4 + 3] * sc >= T) c++; }
    return n ? c / n : 0;
  };
  const want = new Float32Array(tilesX * tilesY);
  for (let ty = 0; ty < tilesY; ty++) for (let tx = 0; tx < tilesX; tx++)
    want[ty * tilesX + tx] = coverOf(base, w, Math.floor((tx * w) / tilesX), Math.floor((ty * h) / tilesY), Math.floor(((tx + 1) * w) / tilesX), Math.floor(((ty + 1) * h) / tilesY), 1);
  let prev = base, pw = w, ph = h;
  while (pw > 1 || ph > 1) {
    const nw = Math.max(1, pw >> 1), nh = Math.max(1, ph >> 1);
    const d = new Uint8Array(nw * nh * 4);
    for (let y = 0; y < nh; y++)
      for (let x = 0; x < nw; x++) {
        let r = 0, g = 0, b = 0, a = 0, rr = 0, gg = 0, bb = 0, n = 0;
        for (let oy = 0; oy < 2; oy++) for (let ox = 0; ox < 2; ox++) {
          const sx = Math.min(pw - 1, x * 2 + ox), sy = Math.min(ph - 1, y * 2 + oy), i = (sy * pw + sx) * 4, al = prev[i + 3];
          r += prev[i] * al; g += prev[i + 1] * al; b += prev[i + 2] * al; a += al;
          rr += prev[i]; gg += prev[i + 1]; bb += prev[i + 2]; n++;
        }
        const o = (y * nw + x) * 4;
        if (a > 0) { d[o] = r / a; d[o + 1] = g / a; d[o + 2] = b / a; } else { d[o] = rr / n; d[o + 1] = gg / n; d[o + 2] = bb / n; }
        d[o + 3] = a / n;
      }
    // keep each tile's coverage down to a texel a tile (a tree a pixel or two
    // on screen still shows); past that, tiles merge and just average
    if (nw / tilesX >= 1 && nh / tilesY >= 1)
      for (let ty = 0; ty < tilesY; ty++)
        for (let tx = 0; tx < tilesX; tx++) {
          const goal = want[ty * tilesX + tx];
          if (goal <= 0) continue;
          const x0 = Math.floor((tx * nw) / tilesX), y0 = Math.floor((ty * nh) / tilesY), x1 = Math.floor(((tx + 1) * nw) / tilesX), y1 = Math.floor(((ty + 1) * nh) / tilesY);
          let lo = 0.05, hi = 8;
          for (let it = 0; it < 14; it++) { const mid = (lo + hi) / 2; if (coverOf(d, nw, x0, y0, x1, y1, mid) < goal) lo = mid; else hi = mid; }
          const sc = (lo + hi) / 2;
          for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) { const i = (y * nw + x) * 4 + 3; d[i] = Math.min(255, Math.round(d[i] * sc)); }
        }
    levels.push({ data: d, width: nw, height: nh });
    prev = d; pw = nw; ph = nh;
  }
  return levels;
}

/** Fill the RGB of (nearly) transparent texels with the average color of nearby
 *  opaque ones, so filtering and mipmaps don't pull edges toward black. */
export function padTransparent(d: Uint8Array, w: number, h: number, block = 16) {
  const bw = Math.ceil(w / block), bh = Math.ceil(h / block);
  const acc = new Float32Array(bw * bh * 4);
  let gr = 0, gg = 0, gb = 0, gn = 0;
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      if (d[i + 3] < 128) continue;
      const b = (Math.floor(y / block) * bw + Math.floor(x / block)) * 4;
      acc[b] += d[i]; acc[b + 1] += d[i + 1]; acc[b + 2] += d[i + 2]; acc[b + 3]++;
      gr += d[i]; gg += d[i + 1]; gb += d[i + 2]; gn++;
    }
  if (!gn) return;
  gr /= gn; gg /= gn; gb /= gn;
  // spread block averages outward a few rings so empty blocks borrow from neighbors
  const avg = new Float32Array(bw * bh * 3);
  for (let by = 0; by < bh; by++)
    for (let bx = 0; bx < bw; bx++) {
      let r = 0, g = 0, b = 0, n = 0;
      for (let ring = 0; ring < 4 && n === 0; ring++)
        for (let oy = -ring; oy <= ring; oy++)
          for (let ox = -ring; ox <= ring; ox++) {
            const x = bx + ox, y = by + oy;
            if (x < 0 || y < 0 || x >= bw || y >= bh) continue;
            const k = (y * bw + x) * 4;
            r += acc[k]; g += acc[k + 1]; b += acc[k + 2]; n += acc[k + 3];
          }
      const o = (by * bw + bx) * 3;
      if (n) { avg[o] = r / n; avg[o + 1] = g / n; avg[o + 2] = b / n; }
      else { avg[o] = gr; avg[o + 1] = gg; avg[o + 2] = gb; }
    }
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      const a = d[i + 3];
      if (a >= 128) continue;
      const o = (Math.floor(y / block) * bw + Math.floor(x / block)) * 3;
      const t = a / 128;
      d[i] = d[i] * t + avg[o] * (1 - t);
      d[i + 1] = d[i + 1] * t + avg[o + 1] * (1 - t);
      d[i + 2] = d[i + 2] * t + avg[o + 2] * (1 - t);
    }
}

// ------------------------------------------------------------------ geometry
class GeoB {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  col: number[] = [];
  can: number[] = [];
  idx: number[] = [];
  private vtx(p: THREE.Vector3, n: THREE.Vector3, u: number, v: number, c: THREE.Color, canopy: number) {
    this.pos.push(p.x, p.y, p.z);
    this.nor.push(n.x, n.y, n.z);
    this.uv.push(u, v);
    this.col.push(c.r, c.g, c.b);
    this.can.push(canopy);
    return this.pos.length / 3 - 1;
  }
  /** A foliage card centered at c, spanned by axes ax (width) and ay (height). Normals bent toward `from`. */
  card(c: THREE.Vector3, ax: THREE.Vector3, ay: THREE.Vector3, r: Rect, from: THREE.Vector3 | null, color: THREE.Color, canopy = 1, bend = 0.75) {
    const corners = [
      [-0.5, -0.5, r.u0, r.v0], [0.5, -0.5, r.u1, r.v0], [0.5, 0.5, r.u1, r.v1], [-0.5, 0.5, r.u0, r.v1],
    ];
    const face = new THREE.Vector3().crossVectors(ax, ay).normalize();
    const ids = corners.map(([a, b, u, v]) => {
      const p = c.clone().addScaledVector(ax, a).addScaledVector(ay, b);
      const n = from ? p.clone().sub(from).normalize().lerp(face, 1 - bend).normalize() : face.clone();
      if (n.y < -0.2) n.y = -0.2;
      return this.vtx(p, n.normalize(), u, v, color, canopy);
    });
    this.idx.push(ids[0], ids[1], ids[2], ids[0], ids[2], ids[3]);
  }
  /** Continuous swept rings through a curved woody axis. Tangents are shared across each elbow. */
  bough(points: THREE.Vector3[], radii: number[], sides: number, color: THREE.Color, rootFlare = false) {
    const start = this.pos.length / 3, reg = REGIONS.bark;
    let u = V(1, 0, 0);
    for (let k = 0; k < points.length; k++) {
      const axis = points[Math.min(points.length - 1, k + 1)].clone().sub(points[Math.max(0, k - 1)]).normalize();
      if (Math.abs(u.dot(axis)) > .96) u = Math.abs(axis.y) < .85 ? V(0, 1, 0) : V(0, 0, 1);
      u.addScaledVector(axis, -axis.dot(u)).normalize();
      const w = new THREE.Vector3().crossVectors(axis, u);
      for (let j = 0; j <= sides; j++) {
        const theta = (j / sides) * Math.PI * 2;
        const n = u.clone().multiplyScalar(Math.cos(theta)).addScaledVector(w, Math.sin(theta));
        let radius = radii[k];
        if (rootFlare && k < 2) radius *= 1 + (k ? .11 : .27) * Math.cos(5*theta);
        const p = points[k].clone().addScaledVector(n, radius);
        this.vtx(p, n, reg.u0 + (reg.u1 - reg.u0) * j / sides, reg.v0 + (reg.v1 - reg.v0) * k / (points.length - 1), color, 0);
      }
      if (!k) continue;
      const base = start + (k - 1) * (sides + 1);
      for (let j = 0; j < sides; j++) {
        const a = base + j, b = a + sides + 1;
        this.idx.push(a, a + 1, b, a + 1, b + 1, b);
      }
    }
  }

  /** Pin the baked stem root to its woody twig. The two halves fold along the midrib. */
  sprig(origin: THREE.Vector3, axis: THREE.Vector3, width: THREE.Vector3, reg: Rect, crown: THREE.Vector3,
        color: THREE.Color, compact: boolean, sag: number, fine: boolean) {
    // Below the photographed stem root the plate is transparent. Spend those rows on the outer
    // half of the bough, where its narrowing tips twist, catch the sky and drop under leaf weight.
    const across = compact ? [0, 1] : [0, .434, 1], along = compact ? [0, 1] : fine ? [.075, .54, 1] : [.075, .37, .72, 1];
    const start = this.pos.length / 3;
    const up = new THREE.Vector3().crossVectors(width, axis).normalize();
    const length = axis.length();
    for (const v of along) for (const u of across) {
      // In the Blender plate, the branch starts 43.4% across and 7.5% up its tile.
      const a = u - .434, b = v - .075;
      const p = origin.clone().addScaledVector(axis, b).addScaledVector(width, a);
      if (!compact) {
        p.addScaledVector(up, length * (-Math.abs(a)*(.24 + .21*v) + a*b*(width.z < 0 ? .48 : -.48)));
        const tip = Math.max(0, (v - .37) / .63);
        p.addScaledVector(width, (axis.x < 0 ? 1 : -1) * (.055*b*b + .20*tip*tip));
        p.y -= tip*tip*length*.14;
      }
      p.y -= (compact ? b : b * Math.abs(b)) * length * sag;
      const n = p.clone().sub(crown).normalize();
      n.y = Math.max(-.15, n.y + .16);
      n.normalize();
      this.vtx(p, n, reg.u0+(reg.u1-reg.u0)*u, reg.v0+(reg.v1-reg.v0)*v, color, 1);
    }
    for (let j = 0; j < along.length - 1; j++) for (let i = 0; i < across.length - 1; i++) {
      const a = start + j * across.length + i, b = a + across.length;
      this.idx.push(a, a+1, b+1, a, b+1, b);
    }
  }

  /** Tapered cylinder from a to b (bark). */
  limb(a: THREE.Vector3, b: THREE.Vector3, r0: number, r1: number, sides: number, color: THREE.Color, reg: Rect, vScale = 0.25) {
    const axis = b.clone().sub(a);
    const len = axis.length();
    axis.normalize();
    const t1 = Math.abs(axis.y) < 0.9 ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(1, 0, 0);
    const u = new THREE.Vector3().crossVectors(axis, t1).normalize();
    const w = new THREE.Vector3().crossVectors(axis, u).normalize();
    const base = this.pos.length / 3;
    for (let ring = 0; ring < 2; ring++) {
      const center = ring === 0 ? a : b;
      const rad = ring === 0 ? r0 : r1;
      for (let s = 0; s <= sides; s++) {
        const ang = (s / sides) * Math.PI * 2;
        const n = u.clone().multiplyScalar(Math.cos(ang)).addScaledVector(w, Math.sin(ang));
        const p = center.clone().addScaledVector(n, rad);
        const uu = reg.u0 + (reg.u1 - reg.u0) * (s / sides);
        const vv = reg.v0 + (reg.v1 - reg.v0) * Math.min(1, ring * len * vScale);
        this.vtx(p, n, uu, vv, color, 0);
      }
    }
    for (let s = 0; s < sides; s++) {
      const a0 = base + s, a1 = base + s + 1, b0 = base + sides + 1 + s, b1 = b0 + 1;
      this.idx.push(a0, b0, a1, a1, b0, b1);
    }
  }
  build(): THREE.BufferGeometry {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(this.uv, 2));
    g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    g.setAttribute('canopy', new THREE.Float32BufferAttribute(this.can, 1));
    g.setIndex(this.idx);
    g.computeBoundingBox();
    g.computeBoundingSphere();
    return g;
  }
}

const V = (x: number, y: number, z: number) => new THREE.Vector3(x, y, z);
const WHITE = new THREE.Color(1, 1, 1);

function randomCard(b: GeoB, rnd: () => number, center: THREE.Vector3, crown: THREE.Vector3, size: number, reg: Rect, color = WHITE, bend = 0.75) {
  const out = center.clone().sub(crown).normalize();
  // orient mostly facing outward with random roll
  const ax = new THREE.Vector3().crossVectors(out, V(0, 1, 0));
  if (ax.lengthSq() < 0.01) ax.set(1, 0, 0);
  ax.normalize().applyAxisAngle(out, (rnd() - 0.5) * 2.4).multiplyScalar(size);
  const ay = new THREE.Vector3().crossVectors(ax, out).normalize().multiplyScalar(size);
  b.card(center, ax, ay, reg, crown, color, 1, bend);
}

/**
 * Crown self-shadowing baked into the card color: leaves deep inside and on
 * the underside of a crown get less sky than the ones on top and outside.
 */
function crownShade(p: THREE.Vector3, crown: THREE.Vector3, R: number): THREE.Color {
  const d = p.clone().sub(crown);
  const out = Math.min(1, d.length() / R); // 0 at the heart, 1 at the skin
  const up = Math.max(-1, Math.min(1, d.y / R)); // -1 underside, 1 top
  const v = Math.max(0.5, Math.min(1.06, 0.6 + out * 0.28 + up * 0.16));
  return new THREE.Color(v, v, v * 0.97);
}

/** Cards over the top of a round crown, facing up, so it's closed from above. */
function crownCap(b: GeoB, rnd: () => number, crown: THREE.Vector3, up: number, spread: number, n: number, size: number, reg?: Rect) {
  for (let k = 0; k < n; k++) {
    const a = (k / n) * Math.PI * 2 + rnd() * 0.8, r = k === 0 ? 0 : spread * (0.5 + rnd() * 0.5);
    const c = V(Math.cos(a) * r, up + (rnd() - 0.5) * 0.6 - r * 0.25, Math.sin(a) * r).add(crown);
    randomCard(b, rnd, c, crown.clone().setY(crown.y - 1.5), size * (0.85 + rnd() * 0.3), reg ?? (rnd() < 0.5 ? REGIONS.leafA : REGIONS.leafB));
  }
}

export function makeTreeModel(kind: TreeKind, variant: number): THREE.BufferGeometry {
  const rnd = mulberry32(1000 + variant * 31 + kind.length * 7);
  const b = new GeoB();
  const bark = new THREE.Color(0.55, 0.47, 0.4);
  const reg = REGIONS;
  switch (kind) {
    case 'decid': {
      const th = 4.2 + rnd() * 1.4;
      b.limb(V(0, -0.3, 0), V(0, th, 0), 0.34, 0.22, 7, bark, reg.bark);
      const crown = V(0, th + 3.4, 0);
      for (let k = 0; k < 5; k++) {
        const a = rnd() * Math.PI * 2;
        b.limb(V(0, th - 0.4, 0), V(Math.cos(a) * 2.4, th + 2 + rnd() * 1.5, Math.sin(a) * 2.4), 0.16, 0.06, 5, bark, reg.bark);
      }
      // a crown is a cluster of leafy lobes, not one ball: six lobes of small
      // cards give it a ragged, cloud-like silhouette and close up read as
      // leaves instead of a few big paper cutouts
      const R = 4.9;
      const lobes = 6;
      for (let l = 0; l < lobes; l++) {
        const a = (l / lobes) * Math.PI * 2 + rnd() * 0.7;
        const top = l === 0;
        const lc = top ? crown.clone().add(V((rnd() - 0.5) * 0.8, 1.9, (rnd() - 0.5) * 0.8))
          : crown.clone().add(V(Math.cos(a) * (2.1 + rnd() * 0.8), -0.5 + rnd() * 1.6, Math.sin(a) * (2.1 + rnd() * 0.8)));
        const lr = 1.9 + rnd() * 0.7;
        for (let k = 0; k < 6; k++) {
          const u = rnd() * Math.PI * 2, e = -0.5 + rnd() * 2.0;
          const c = V(Math.cos(u) * Math.cos(e) * lr, Math.sin(e) * lr * 0.8, Math.sin(u) * Math.cos(e) * lr).add(lc);
          randomCard(b, rnd, c, crown, 2.9 + rnd() * 1.1, rnd() < 0.5 ? reg.leafA : reg.leafB, crownShade(c, crown, R), 0.85);
        }
      }
      // fill the heart so there's no see-through hole between lobes
      for (let k = 0; k < 4; k++) {
        const c = crown.clone().add(V((rnd() - 0.5) * 2.2, (rnd() - 0.2) * 1.8, (rnd() - 0.5) * 2.2));
        randomCard(b, rnd, c, crown.clone().setY(crown.y - 1), 2.6 + rnd() * 0.8, rnd() < 0.5 ? reg.leafA : reg.leafB, crownShade(c, crown, R), 0.85);
      }
      break;
    }
    case 'oak': {
      const th = 2.6;
      b.limb(V(0, -0.3, 0), V(0, th, 0), 0.5, 0.38, 8, bark, reg.bark);
      for (let k = 0; k < 4; k++) {
        const a = (k / 4) * Math.PI * 2 + rnd() * 0.6;
        b.limb(V(0, th - 0.2, 0), V(Math.cos(a) * 3.8, th + 2.2, Math.sin(a) * 3.8), 0.3, 0.12, 6, bark, reg.bark);
      }
      const crown = V(0, th + 3.2, 0);
      for (let k = 0; k < 42; k++) {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 5.8;
        // a spreading dome: higher in the middle, drooping at the rim
        const c = V(Math.cos(a) * r, (rnd() - 0.3) * 2.0 + 1.2 * (1 - (r / 5.8) ** 2), Math.sin(a) * r).add(crown);
        randomCard(b, rnd, c, crown.clone().setY(crown.y - 1.5), 2.8 + rnd() * 1.1, rnd() < 0.5 ? reg.leafA : reg.leafB, crownShade(c, crown, 5.8), 0.85);
      }
      break;
    }
    case 'pine':
    case 'redwood': {
      const tall = kind === 'redwood';
      const H = tall ? 36 + rnd() * 8 : 11 + rnd() * 4;
      const start = tall ? H * (.30 + .09 * rnd()) : 2.2;
      const exposure = tall ? rnd() * Math.PI * 2 : 0;
      const head = tall ? V(Math.sin(exposure) * 1.15, H, Math.cos(exposure) * 1.15) : V(0, H, 0);
      b.limb(V(0, -0.4, 0), head, tall ? 1.3 : 0.32, tall ? 0.25 : 0.08, tall ? 9 : 6, tall ? new THREE.Color(0.62, 0.36, 0.26) : bark, reg.bark, 0.08);
      const tiers = tall ? 14 : 10;
      for (let t = 0; t < tiers; t++) {
        const f = t / (tiers - 1);
        const tier = tall && t > 0 && t < tiers-1 ? f + (rnd()-.5) * .052 : f;
        const y = start + tier * (H - start - 0.8);
        const axis = V(head.x * y/H, y, head.z * y/H);
        // A coast redwood carries its widest boughs partway up the living crown.
        // Successive whorls vary in depth; the sheltered flank retains longer branches.
        const radius = tall ? H * .172 * Math.pow(Math.sin(Math.PI*(.12+.85*tier)), .78) * (1-.25*tier) : 3.8*(1-f*.78)+.5;
        const n = 3 + (t % 2);
        const rot = rnd() * Math.PI * 2;
        for (let k = 0; k < n; k++) {
          const a = rot + (k / n) * Math.PI * 2;
          const len = tall ? radius * (.93 + .18*Math.cos(a-exposure) + .18*rnd()) : radius;
          const dir = V(Math.cos(a), tall ? -.37 + .34*tier + .14*(rnd()-.5) : -.22, Math.sin(a)).normalize();
          const ax = dir.clone().multiplyScalar(len);
          const ay = new THREE.Vector3().crossVectors(dir, V(0, 1, 0)).normalize().multiplyScalar(len * 0.62);
          // card center half a length out from the trunk
          const c = axis.clone().addScaledVector(dir, len * 0.5);
          b.card(c, ax, ay, reg.needles, V(0, y + len * 0.3, 0), WHITE, 1, 0.55);
          // a second, tilted card so tiers don't look paper-thin from the side
          const ay2 = V(0, 1, 0).multiplyScalar(len * (tall ? .59 : .45));
          b.card(c.clone().setY(c.y + 0.1), ax, ay2, reg.needles, V(0, y, 0), WHITE, 1, 0.55);
        }
      }
      break;
    }
    case 'palm': {
      const H = 8 + rnd() * 3;
      const lean = (rnd() - 0.5) * 1.6;
      const segs = 6;
      for (let s = 0; s < segs; s++) {
        const t0 = s / segs, t1 = (s + 1) / segs;
        b.limb(V(Math.pow(t0, 2) * lean, t0 * H, 0), V(Math.pow(t1, 2) * lean, t1 * H, 0), 0.3 - t0 * 0.08, 0.3 - t1 * 0.08, 7, new THREE.Color(0.6, 0.55, 0.45), reg.bark);
      }
      const top = V(lean, H, 0);
      for (let k = 0; k < 10; k++) {
        const a = (k / 10) * Math.PI * 2 + rnd() * 0.3;
        const dir = V(Math.cos(a), 0.25, Math.sin(a)).normalize();
        const side = new THREE.Vector3().crossVectors(dir, V(0, 1, 0)).normalize();
        // inner, rising half and outer, drooping half
        b.card(top.clone().addScaledVector(dir, 1.3).add(V(0, 0.3, 0)), dir.clone().multiplyScalar(2.8), side.clone().multiplyScalar(1.6), reg.frond, top, WHITE, 1, 0.5);
        const d2 = V(dir.x, -0.55, dir.z).normalize();
        b.card(top.clone().addScaledVector(dir, 3.2).add(V(0, -0.5, 0)), d2.clone().multiplyScalar(2.6), side.clone().multiplyScalar(1.5), reg.frond, top, WHITE, 1, 0.5);
      }
      break;
    }
    case 'cypress': {
      const H = 12 + rnd() * 3;
      b.limb(V(0, -0.6, 0), V(0, 1.5, 0), 1.3, 0.5, 8, new THREE.Color(0.55, 0.5, 0.45), reg.bark);
      b.limb(V(0, 1.5, 0), V(0, H, 0), 0.5, 0.2, 7, new THREE.Color(0.55, 0.5, 0.45), reg.bark);
      const crown = V(0, H - 0.5, 0);
      for (let k = 0; k < 20; k++) {
        const a = rnd() * Math.PI * 2, r = Math.sqrt(rnd()) * 4.2;
        const c = V(Math.cos(a) * r, (rnd() - 0.5) * 1.6, Math.sin(a) * r).add(crown);
        randomCard(b, rnd, c, crown.clone().setY(crown.y - 2), 2.8 + rnd(), reg.needles);
      }
      for (let k = 0; k < 7; k++) {
        const a = rnd() * Math.PI * 2, r = 1.5 + rnd() * 2.5;
        const c = V(Math.cos(a) * r, H - 3.6, Math.sin(a) * r);
        const ax = V(-Math.sin(a), 0, Math.cos(a)).multiplyScalar(1.8);
        b.card(c, ax, V(0, 3.2, 0), reg.moss, null, new THREE.Color(0.75, 0.78, 0.7), 0);
      }
      break;
    }
    case 'mangrove': {
      for (let k = 0; k < 6; k++) {
        const a = (k / 6) * Math.PI * 2;
        b.limb(V(Math.cos(a) * 1.6, -0.5, Math.sin(a) * 1.6), V(0, 1.6, 0), 0.08, 0.14, 4, bark, reg.bark);
      }
      const crown = V(0, 2.8, 0);
      for (let k = 0; k < 18; k++) {
        const a = rnd() * Math.PI * 2, e = rnd() * 0.9, r = 1.4 + rnd() * 1.4;
        randomCard(b, rnd, V(Math.cos(a) * r * 1.3, Math.sin(e) * r * 0.6, Math.sin(a) * r * 1.3).add(crown), crown, 2.4 + rnd(), reg.leafB);
      }
      crownCap(b, rnd, crown, 1.5, 1.2, 3, 2.6, reg.leafB);
      break;
    }
    case 'shrub': {
      const crown = V(0, 0.9, 0);
      for (let k = 0; k < 8; k++) {
        const a = rnd() * Math.PI * 2, r = 0.4 + rnd() * 0.8;
        randomCard(b, rnd, V(Math.cos(a) * r, rnd() * 0.6, Math.sin(a) * r).add(crown), crown.clone().setY(0.3), 1.8 + rnd() * 0.6, reg.shrub);
      }
      break;
    }
  }
  return b.build();
}

/** Street-level broadleaf. Every secondary limb starts on a scaffold ring; every leaf spray starts on a twig. */
export function makeBranchTreeModel(kind: 'decid' | 'oak', variant: number, compact = false): THREE.BufferGeometry {
  return branchModel(kind, variant, compact, false);
}

/** Lower-cost model for streets beyond the closest trees; the upper silhouette still grows from actual forks. */
export function makeMidBranchTreeModel(kind: 'decid' | 'oak', variant: number) {
  return branchModel(kind, variant, true, true);
}

function branchModel(kind: 'decid' | 'oak', variant: number, compact: boolean, mid: boolean) {
  const b = new GeoB(), oak = kind === 'oak', seed = (oak ? 3911 : 7577) + variant * 733;
  const rnd = mulberry32(seed), tipRandom = mulberry32(seed+467);
  const height = (oak ? 7.45 : 10.65 + .32*variant) + rnd() * .8;
  const radius = (oak ? 4.4 : 3.75) * (.94 + rnd() * .12);
  const girth = (oak ? .52 : .37) * (.93 + rnd() * .15);
  const phase = rnd() * Math.PI * 2, lean = oak ? .47 : .63;
  const wood = new THREE.Color(.80, .72, .62), fineWood = new THREE.Color(.71, .59, .48);
  const crown = V(0, height * .72, 0);
  const boleAt = (t: number) => V(
    lean*t*(Math.sin(phase) + .64*Math.sin(t*5 + phase)),
    t*height,
    lean*t*(Math.cos(phase) + .48*Math.sin(t*6 - phase)),
  );
  const stations = [-.035, .045, .16, .27, .36, .47, .56, .65, .73, .82, .91, 1];
  const bole = stations.map(boleAt);
  const boleRadius = (t: number) => girth*Math.pow(Math.max(.006, 1-t), .82);
  b.bough(bole, stations.map(t => boleRadius(t) * (t < 0 ? 1.65 : t < .05 ? 1.22 : 1)), mid ? 4 : compact ? 6 : 10, wood, true);

  let sprigs = 0, twigs = 0, secondaries = 0;
  const dress = (p: THREE.Vector3, d: THREE.Vector3, size: number, roll: number, random = rnd, fine = false) => {
    const axis = d.clone().normalize().multiplyScalar(size);
    const sideways = new THREE.Vector3().crossVectors(axis, V(0, 1, 0));
    if (sideways.lengthSq() < .001) sideways.set(1, 0, 0);
    sideways.normalize().applyAxisAngle(d.clone().normalize(), roll).multiplyScalar(size*(.72 + random()*.27));
    const tint = crownShade(p, crown, radius).multiplyScalar(.94 + random() * .14);
    b.sprig(p, axis, sideways, random() < .52 ? REGIONS.leafA : REGIONS.leafB, crown, tint, compact, .08 + random() * .20, fine);
    sprigs++;
  };
  const shoot = (p: THREE.Vector3, heading: number, lift: number, reach: number, size: number) => {
    const end = p.clone().add(V(Math.cos(heading)*reach, lift, Math.sin(heading)*reach));
    const elbow = p.clone().lerp(end, .56);
    elbow.y += .09 + rnd()*.08;
    b.bough(compact ? [p, end] : [p, elbow, end], compact ? [.041, .011] : [.043, .028, .009], 3, fineWood);
    const tip = end.clone().sub(compact ? p : elbow);
    // The baked stem overlaps its woody tip. The fork can therefore still be read between sprays.
    const origin = end.clone().addScaledVector(tip.clone().normalize(), -.10);
    dress(origin, tip, size, (rnd() - .5)*2.35);
    twigs++;
    // A terminal shoot carries two short side forks as well as an axial bud. Their leaves face different
    // sky exposures and overlap in depth, so a bough reads as a leafy volume when seen edge-on.
    const joint = compact ? p.clone().lerp(end,.56) : elbow;
    const turn = .63 + tipRandom()*.48;
    for (const hand of [-1, 1]) {
      const a = heading + hand*turn;
      const v = V(Math.cos(a), (hand < 0 ? -.44 : .42) + tipRandom()*.65, Math.sin(a)).normalize();
      const q = joint.clone().addScaledVector(v, .28 + tipRandom()*.27);
      b.bough([joint,q], [.025, .006], 3, fineWood);
      dress(q.clone().addScaledVector(v,-.07), v, size*(.70 + tipRandom()*.25), hand*(.55+tipRandom()*1.1), tipRandom, true);
      twigs++;
    }
  };

  // Alternate the attachments up the trunk instead of fanning branches from one cut at the same height.
  // The lower scaffold carries the longest outward load. The leader continues above all the side branches.
  const scaffoldCount = 7 + (variant === 1 ? 1 : 0);
  for (let i = 0; i < scaffoldCount; i++) {
    const t = stations[3+i], k = i/(scaffoldCount-1);
    const base = boleAt(t), a = phase + i*2.399963 + (rnd()-.5)*.38;
    const out = V(Math.cos(a), 0, Math.sin(a)), side = V(-out.z, 0, out.x);
    const span = radius * (1.01 - .65*k) * (.85 + rnd()*.24);
    const rise = height * ((oak ? .14 : .23) + .1*rnd()) * (1 - .55*k);
    const bend = (rnd()-.5)*.84, dip = (oak ? .7 : .48)*(.6+rnd()*.65);
    const path = [0, .22, .48, .74, 1].map(f => {
      const p = base.clone().addScaledVector(out, span*f).addScaledVector(side, bend*Math.sin(f*4.1));
      p.y += rise*f + dip*Math.sin(Math.PI*f);
      return p;
    });
    const rad = boleRadius(t)*(.65 + .13*rnd());
    b.bough(path, [rad,rad*.80,rad*.55,rad*.32,.029], mid ? 3 : compact ? 4 : 6, wood);
    for (let j = 1; j <= 3; j++) {
      const hand = (i+j)%2 ? 1 : -1, angle = a + hand*(.47 + .47*rnd());
      const length = (.80 + rnd()*.45) * (1 - .30*k);
      const v = V(Math.cos(angle), .48+rnd()*.69, Math.sin(angle)).normalize();
      const attach = path[j];
      const elbow = attach.clone().addScaledVector(v, length*.66);
      elbow.y += .14;
      const tip = attach.clone().addScaledVector(v, length*1.43).addScaledVector(side, hand*.16);
      const r = rad * (j === 1 ? .41 : j === 2 ? .35 : .24);
      b.bough([attach, elbow, tip], [r,Math.max(.034,r*.59),.024], compact ? 3 : 4, fineWood);
      secondaries++;
      const scale = (oak ? 1.64 : 1.76) * (.86 + rnd()*.24);
      if (mid) {
        dress(elbow, v.clone().applyAxisAngle(V(0,1,0), .75*hand), scale*1.30, hand*1.1);
        dress(tip, v.clone().add(V(0,.42,0)), scale*1.38, -hand*.72);
        continue;
      }
      shoot(elbow, angle - hand*(.65+rnd()*.47), .32+rnd()*.37, .45+rnd()*.25, scale);
      shoot(tip, angle + hand*(.19+rnd()*.42), .14+rnd()*.57, .42+rnd()*.35, scale*(.91+rnd()*.16));
      if (j !== 1) dress(tip, tip.clone().sub(elbow), scale*.97, (rnd()-.5)*1.75);
    }
    const end = path[4];
    if (mid) {
      dress(end, path[4].clone().sub(path[3]), 2.15, .83);
      continue;
    }
    shoot(end, a + (rnd()-.5)*.56, .26+rnd()*.46, .30+rnd()*.40, 1.55+rnd()*.30);
    // Interior short shoots carry sunlit foliage along the scaffold too; the forks remain visible underneath.
    const v = V(Math.cos(a+1.6), .94, Math.sin(a+1.6)).normalize();
    const start = path[2], q = start.clone().addScaledVector(v, .48 + tipRandom()*.35);
    b.bough([start,q], [.049,.013], 3, fineWood);
    dress(q, v, 1.60 + tipRandom()*.28, (tipRandom()-.5)*1.7, tipRandom, true);
  }
  // Three small forks break up the upper leader and carry the foliage at the crown's apex.
  for (let i=0; i<5; i++) {
    const a = phase + i*2.399963, p = bole[9 + Math.min(2, Math.floor(i/2))];
    if (mid) dress(p, V(Math.cos(a),.73,Math.sin(a)), 1.85, a);
    else shoot(p, a, .34 + rnd()*.38, .33 + rnd()*.46, 1.40 + rnd()*.28);
  }
  const geometry = b.build();
  geometry.userData.branchStructure = { kind, variant, compact, mid, scaffolds: scaffoldCount, secondaries, twigs, sprigs };
  return geometry;
}

export function mergeVariants(geos: THREE.BufferGeometry[]) {
  return mergeGeometries(geos, false);
}
