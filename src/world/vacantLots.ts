// Temporary frontage on unbuilt zoning. Occupancy belongs entirely to Zoning.
// Both Photo and RTS use the same small, camera-local pair of draw calls.
import * as THREE from 'three';
import { CELL, WATER } from '../config';
import { hash2 } from '../core/rng';
import type { ZCell, Zoning } from '../zones/zoning';
import { Paint, type Terrain } from './terrain';
import { litByLamps } from './nightLights';
import { ATLAS_SIZE, makeLotAtlas, WIRE } from './lotAtlas';

const FENCES = 56, BEDS = 132, CLUMPS = 22;
const MAX_QUADS = FENCES * 3 + BEDS * CLUMPS * 2;
const HALF = CELL / 2;
const sq = (a: number) => a * a;
const free = (c?: ZCell) => !!(c?.valid && c.zone && !c.bld);

export class VacantLots {
  readonly group = new THREE.Group();
  readonly stats = { panels: 0, boards: 0, clumps: 0 };
  private readonly atlas = makeLotAtlas();
  private readonly sheets = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.MeshStandardMaterial({
    map: this.atlas, side: THREE.DoubleSide, roughness: .91, alphaTest: .28, alphaToCoverage: true,
  }));
  private readonly fixtures = new THREE.InstancedMesh(new THREE.BoxGeometry(), new THREE.MeshStandardMaterial({
    roughness: .63, metalness: .29,
  }), FENCES * 12);
  private readonly pos = new THREE.BufferAttribute(new Float32Array(MAX_QUADS * 12), 3);
  private readonly normal = new THREE.BufferAttribute(new Float32Array(MAX_QUADS * 12), 3);
  private readonly uv = new THREE.BufferAttribute(new Float32Array(MAX_QUADS * 8), 2);
  private readonly basis = new THREE.Matrix4();
  private readonly tint = new THREE.Color();
  private cells: ZCell[] = [];
  private used = new Uint8Array(0);
  private quads = 0;
  private cx = NaN;
  private cz = NaN;
  private revision = -1;
  private readonly posts = new Set<number>();
  private onChunk = (x: number, z: number, size: number) => {
    if (this.cx > x - 112 && this.cx < x + size + 112 && this.cz > z - 112 && this.cz < z + size + 112)
      this.revision = -1;
  };

  constructor(private terrain: Terrain, private zones: Zoning) {
    terrain.drawnChunkListeners.add(this.onChunk);
    const indices = new Uint16Array(MAX_QUADS * 6);
    for (let i = 0; i < MAX_QUADS; i++) {
      const a = 4 * i;
      indices.set([a, a + 1, a + 2, a, a + 2, a + 3], i * 6);
    }
    const geo = this.sheets.geometry;
    geo.setIndex(new THREE.BufferAttribute(indices, 1));
    geo.setAttribute('position', this.pos); geo.setAttribute('normal', this.normal); geo.setAttribute('uv', this.uv);
    this.fixtures.setColorAt(0, this.tint);
    for (const a of [this.pos, this.normal, this.uv, this.fixtures.instanceMatrix, this.fixtures.instanceColor!])
      a.setUsage(THREE.DynamicDrawUsage);
    this.fixtures.name = 'Vacant lots · galvanized rails and posts';
    this.sheets.name = 'Vacant lots · wire, leasing boards and volunteer plants';
    for (const batch of [this.fixtures, this.sheets]) {
      batch.castShadow = batch.receiveShadow = true;
      batch.frustumCulled = false;
      litByLamps(batch.material);
      this.group.add(batch);
    }
  }

  update(x: number, z: number) {
    const cx = Math.round(x / 16) * 16, cz = Math.round(z / 16) * 16;
    if (cx === this.cx && cz === this.cz && this.zones.version === this.revision) {
      // A demolition and a move-in can cancel in the building count.
      let i = 0;
      while (i < this.cells.length && this.used[i] === +!!this.cells[i].bld) i++;
      if (i === this.cells.length) return;
    }
    this.cx = cx; this.cz = cz; this.revision = this.zones.version;
    const d2 = (c: ZCell) => sq(c.x - cx) + sq(c.z - cz);
    this.cells = this.zones.cellsNear(cx, cz, 105).filter(c => c.valid && c.zone && (!c.row || d2(c) < sq(66)));
    this.cells.sort((a, b) => d2(a) - d2(b) || a.id - b.id);
    this.used = Uint8Array.from(this.cells, c => +!!c.bld);
    this.fixtures.count = this.quads = 0;
    this.posts.clear();
    this.stats.panels = this.stats.boards = this.stats.clumps = 0;
    let beds = 0;
    for (const c of this.cells) {
      if (c.bld) continue;
      if (beds < BEDS && d2(c) < sq(66)) { this.plants(c); beds++; }
      if (c.row || this.stats.panels >= 2 * FENCES || c.zone === 'resLow') continue;
      const row = this.zones.block(c.seg, c.side)!;
      const previous = row[c.col - 1]?.[0], next = row[c.col + 1]?.[0];
      // Keep single gaps and driveway cut-throughs open.
      if (!free(previous) && !free(next)) continue;
      const left = c.side < 0 ? previous : next, right = c.side < 0 ? next : previous;
      this.front(c, free(left), free(right), !free(previous) && this.stats.boards < 8);
    }
    this.sheets.geometry.setDrawRange(0, this.quads * 6);
    this.sheets.visible = this.quads > 0; this.fixtures.visible = this.fixtures.count > 0;
    for (const a of [this.pos, this.normal, this.uv, this.fixtures.instanceMatrix, this.fixtures.instanceColor!]) {
      const size = a === this.pos || a === this.normal || a === this.uv ? this.quads * 4 : this.fixtures.count;
      if (!size) continue;
      a.clearUpdateRanges(); a.addUpdateRange(0, size * a.itemSize); a.needsUpdate = true;
    }
  }

  // Top and bottom edges track the grade, while posts remain plumb.
  private sheet(x: number, z: number, y: number, dx: number, dz: number, dy: number, h: number,
    u: number, v: number, width: number, height: number) {
    const k = 4 * this.quads++, f = 1 / Math.hypot(dx, dz);
    this.pos.setXYZ(k, x, y, z); this.pos.setXYZ(k + 1, x + dx, y + dy, z + dz);
    this.pos.setXYZ(k + 2, x + dx, y + dy + h, z + dz); this.pos.setXYZ(k + 3, x, y + h, z);
    for (let i = 0; i < 4; i++) this.normal.setXYZ(k + i, -dz * f, 0, dx * f);
    const l = (u + 2) / ATLAS_SIZE, r = (u + width - 2) / ATLAS_SIZE;
    const b = 1 - (v + height - 2) / ATLAS_SIZE, t = 1 - (v + 2) / ATLAS_SIZE;
    this.uv.setXY(k, l, b); this.uv.setXY(k + 1, r, b); this.uv.setXY(k + 2, r, t); this.uv.setXY(k + 3, l, t);
  }

  private plants(c: ZCell) {
    const cos = Math.cos(c.yaw), sin = Math.sin(c.yaw);
    for (let i = 0; i < CLUMPS; i++) {
      const verge = i >= 13 && c.row === 0;
      const a = (hash2(c.id, i, 31) - .5) * 6.9, b = verge ? 1.95 + 1.4 * hash2(c.id, i, 99) : (hash2(c.id, i, 99) - .5) * 6.9;
      const x = c.x + a * cos + b * sin, z = c.z - a * sin + b * cos;
      const y = this.terrain.renderedHeight(x, z), paint = this.terrain.paintAt(x, z);
      if (y < WATER + .12 || paint >= Paint.Paved) continue;
      const kind = Math.floor(4 * hash2(c.id, i, 77));
      const h = (.28 + hash2(c.id, i, 97) * .59) * (verge ? .72 : kind === 2 ? 1.3 : 1);
      const theta = Math.PI * hash2(c.id, i, 103);
      const dx = h * Math.cos(theta), dz = h * Math.sin(theta);
      this.sheet(x - dx / 2, z - dz / 2, y - .09, dx, dz, 0, h, kind * 256, 768, 256, 256);
      this.sheet(x + dz / 2, z - dx / 2, y - .09, -dz, dx, 0, h * .91, kind * 256, 768, 256, 256);
      this.stats.clumps++;
    }
  }

  private front(c: ZCell, left: boolean, right: boolean, sign: boolean) {
    const co = Math.cos(c.yaw), si = Math.sin(c.yaw), x = c.x + si * 2.55, z = c.z + co * 2.55;
    const ground = (u: number) => this.terrain.renderedHeight(x + u * co, z - u * si);
    const start = left ? -HALF : -3, end = right ? HALF : 3;
    const h0 = ground(start), h1 = ground(0), h2 = ground(end);
    if (Math.min(h0, h1, h2) < WATER + .15 || Math.max(Math.abs(h0 - h1), Math.abs(h2 - h1)) > 1.45) return;
    const box = (u: number, y: number, v: number, w: number, h: number, d: number, color: number, rise = 0) => {
      this.basis.set(co * w, 0, si * d, x + u * co + v * si,
        rise, h, 0, y, -si * w, 0, co * d, z - u * si + v * co, 0, 0, 0, 1);
      const i = this.fixtures.count++;
      this.fixtures.setMatrixAt(i, this.basis); this.fixtures.setColorAt(i, this.tint.setHex(color));
    };
    const post = (u: number, y: number) => {
      box(u, y + .76, 0, .078, 2.01, .078, 0x878d8e);
      box(u, y + 1.77, 0, .105, .055, .105, 0xb3b9b8);
      box(u, y, 0, .23, .26, .28, 0x716c62);
    };
    const panel = (a: number, b: number, ya: number, yb: number) => {
      const w = b - a;
      this.sheet(x + a * co, z - a * si, ya - .075, w * co, -w * si, yb - ya, 1.78, ...WIRE);
      box((a + b) / 2, (ya + yb) / 2 + 1.7, 0, w, .055, .055, 0x999b95, yb - ya);
      this.stats.panels++;
    };
    // Share a post only when both fence ends actually meet. The far side may
    // be culled, around a corner or too steep to carry a fence.
    const boundary = (u: number, h: number) => {
      const key = Math.round((x + u * co) * 20) * 200000 + Math.round((z - u * si) * 20);
      if (!this.posts.has(key)) { this.posts.add(key); post(u, h); }
    };
    boundary(start, h0);
    post(0, h1); boundary(end, h2);
    panel(start, 0, h0, h1); panel(0, end, h1, h2);
    if (sign) {
      const side = c.side === 1 ? -1 : 1, u = side * 1.9;
      const commercial = c.zone === 'comHigh' || c.zone === 'comLow';
      const notice = hash2(c.id, 117);
      const square = (commercial || c.zone === 'office') && notice < .42;
      const ad = (commercial ? 1 : 0) + (hash2(c.id, 54) < .5 ? 2 : 0);
      const y = ground(u) + 1.04, w = square ? 1.22 : 2.44, h = 1.22;
      const tx = square ? (notice < .21 ? 512 : 768) : (ad % 2) * 512;
      const ty = square ? 512 : (ad >> 1) * 256;
      box(u, y, .055, w + .04, h + .04, .064, 0x787976);
      this.sheet(x + (u - w / 2) * co + .095 * si, z - (u - w / 2) * si + .095 * co,
        y - h / 2, w * co, -w * si, 0, h, tx, ty, square ? 256 : 512, 256);
      this.stats.boards++;
    }
  }

  dispose() {
    this.terrain.drawnChunkListeners.delete(this.onChunk);
    this.atlas.dispose();
    for (const mesh of [this.fixtures, this.sheets]) {
      mesh.geometry.dispose(); mesh.material.dispose();
    }
    this.fixtures.dispose();
    this.group.clear();
  }
}
