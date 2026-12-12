// Standalone real-generator audit; no WebGL, downloaded kit or simulation needed.
// First save frozen code: SOURCE_ROOT=... OUT=... node scripts/look/skyline-models.mjs
// Then compare: SKYLINE_BASE=path/to/result.json OUT=... node scripts/look/skyline-models.mjs
import { createServer } from 'vite';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const root = path.resolve(process.env.SOURCE_ROOT || '.');
const out = process.env.OUT || 'shots/look/skyline/models';
await mkdir(out, { recursive: true });
const server = await createServer({ root, cacheDir: path.resolve(out, '.vite-' + process.pid), configFile: false, server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
let bad = 0;
const check = (label, ok, detail) => { console.log(ok ? 'OK  ' : 'FAIL', label, detail ?? ''); if (!ok) bad++; };
try {
  const [{ MB, S }, { Rng }, office, com, res] = await Promise.all([
    server.ssrLoadModule('/src/buildings/mesh.ts'), server.ssrLoadModule('/src/core/rng.ts'),
    server.ssrLoadModule('/src/buildings/office.ts'), server.ssrLoadModule('/src/buildings/comHigh.ts'), server.ssrLoadModule('/src/buildings/resHigh.ts'),
  ]);
  const families = [
    ['office', 4, 'blackrack', office.genOffice], ['office', 5, 'slopHQ', office.genOffice],
    ['comHigh', 4, 'timesSlop', com.genComHigh], ['comHigh', 5, 'timesSlop', com.genComHigh],
    ['resHigh', 4, undefined, res.genResHigh],
  ];
  // Intersect actual triangles with horizontal planes. Profile signatures use
  // quantised widths AND offsets, so asymmetric shoulders survive normalization.
  const section = (p, y) => {
    let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity;
    for (let k = 0; k < p.length; k += 9) {
      for (const [a, b] of [[k, k + 3], [k + 3, k + 6], [k + 6, k]]) {
        const ya = p[a + 1], yb = p[b + 1];
        if (Math.abs(ya - yb) < 1e-5 || y < Math.min(ya, yb) || y > Math.max(ya, yb)) continue;
        const t = (y - ya) / (yb - ya), x = p[a] + t * (p[b] - p[a]), z = p[a + 2] + t * (p[b + 2] - p[a + 2]);
        x0 = Math.min(x0, x); x1 = Math.max(x1, x); z0 = Math.min(z0, z); z1 = Math.max(z1, z);
      }
    }
    return Number.isFinite(x0) ? [x0, x1, z0, z1] : [0, 0, 0, 0];
  };
  // The shaft is the continuous wall behind shallow mullions and narrow stair
  // enclosures. Keep the full outline where a wing is wide or deep, or where
  // no continuous wall can be identified behind the projection.
  const shaftSection = (geometry, y) => {
    const p = geometry.getAttribute('position').array, n = geometry.getAttribute('normal');
    const outline = section(p, y), walls = Array.from({ length: 4 }, () => new Map());
    for (let i = 0; i < p.length; i += 9) {
      const axis = Math.abs(n.getX(i / 3)) > .9999 ? 0 : Math.abs(n.getZ(i / 3)) > .9999 ? 2 : -1;
      if (axis < 0) continue;
      const crossings = [];
      for (const [a,b] of [[i,i+3],[i+3,i+6],[i+6,i]]) {
        const ya = p[a+1], yb = p[b+1];
        if (ya === yb || y < Math.min(ya,yb) || y > Math.max(ya,yb)) continue;
        crossings.push(p[a+2-axis] + (p[b+2-axis]-p[a+2-axis]) * (y-ya)/(yb-ya));
      }
      if (crossings.length < 2) continue;
      const side = axis + Number(n.getComponent(i/3, axis) > 0);
      const plane = Math.round(p[i+axis]*1000)/1000;
      if (!walls[side].has(plane)) walls[side].set(plane, []);
      walls[side].get(plane).push([Math.min(...crossings),Math.max(...crossings)]);
    }
    const coverage = spans => {
      let length = 0, end = -Infinity;
      for (const [a,b] of spans.sort((u,v) => u[0]-v[0])) {
        length += Math.max(0, b-Math.max(a,end));
        end = Math.max(end,b);
      }
      return length;
    };
    return outline.map((edge, side) => {
      const low = side < 2 ? outline[2] : outline[0], high = side < 2 ? outline[3] : outline[1];
      const across = high-low;
      const planes = [...walls[side]].map(([at,spans]) => ({ at, width:coverage(spans),
        cornerFrame: spans.some(([a]) => a <= low+.001) && spans.some(([,b]) => b >= high-.001) }))
        .sort((a,b) => Math.abs(a.at-edge)-Math.abs(b.at-edge));
      for (const { at,width,cornerFrame } of planes) {
        if (Math.abs(at-edge) > .551) break; // largest modeled blade is 0.55 m
        // On a framed tower the paired corner columns define the perimeter;
        // its glazing sits inboard on both adjoining elevations.
        if (Math.abs(at-edge) < .001 && cornerFrame) return edge;
        if (width >= across*.5) return at;
        if (width >= across*.2) break; // a projecting wing is part of the shaft
      }
      return edge;
    });
  };
  const probe = (width, projection, framed = false) => {
    const mb = new MB(), wall = S('plain');
    mb.box(-4,4,0,3,-4,4,wall);
    if (framed) {
      for (const x of [-4,4]) for (const z of [-4,4])
        mb.box(x-projection,x+projection,0,3,z-projection,z+projection,wall);
    } else mb.box(-width/2,width/2,0,3,4,4+projection,wall);
    const g = mb.build(), face = shaftSection(g,1)[3];
    g.dispose(); return face;
  };
  check('shaft measurement retains wide wings, deep projections and corner frames', probe(.4,.55) === 4
    && Math.abs(probe(2,.55)-4.55) < .001 && Math.abs(probe(.4,.8)-4.8) < .001
    && Math.abs(probe(0,.12,true)-4.12) < .001);
  const rows = [];
  for (const [zone, level, brand, gen] of families) for (const [w, d] of [[1, 1], [1, 4], [4, 1], [2, 2], [2, 3], [3, 2], [3, 3], [4, 4]]) for (let i = 0; i < 16; i++) {
    const seed = 1776 + i * 7919, W = w * 8, D = d * 8;
    const make = () => {
      const g = { mb: new MB(), rng: new Rng(seed), spec: { zone, level, widthCells: w, depthCells: d, seed, brand }, W, D, em: [], label: '' };
      gen(g); const geo = g.mb.build();
      return { g, geo, p: geo.getAttribute('position').array };
    };
    const started = performance.now(), { g, geo, p } = make();
    const ms = performance.now() - started, height = g.mb.maxY();
    let bodyH = height;
    for (; bodyH > 4; bodyH -= 0.25) {
      const b = section(p, bodyH - 0.01);
      if ((b[1] - b[0]) > W * 0.22 && (b[3] - b[2]) > D * 0.22) break;
    }
    const profile = Array.from({ length: 15 }, (_, j) => section(p, bodyH * (0.15 + j * 0.055)));
    // Measure emitted triangles, including the first shaft above the cornice.
    // A real podium roof spans the street wall at two or three 4 m storeys.
    const podiumWidth = W - (zone === 'comHigh' ? 1.2 : 1.6);
    const podiumDepth = D - (zone === 'comHigh' ? 1.8 : zone === 'resHigh' ? 2.3 : D >= 16 ? 3.8 : 1.8);
    const roofArea = y => {
      let area = 0;
      for (let k = 0; k < p.length; k += 9) {
        if ([1, 4, 7].some(offset => Math.abs(p[k + offset] - y) > 1e-4)) continue;
        area += Math.abs((p[k + 3] - p[k]) * (p[k + 8] - p[k + 2]) - (p[k + 6] - p[k]) * (p[k + 5] - p[k + 2])) / 2;
      }
      return area;
    };
    const podiumHeight = [8, 12].find(y => roofArea(y) >= podiumWidth * podiumDepth * .96) ?? null;
    const shaft = podiumHeight === null ? null : shaftSection(geo, podiumHeight + 1);
    const shaftRatio = shaft ? [(shaft[1] - shaft[0]) / podiumWidth, (shaft[3] - shaft[2]) / podiumDepth] : null;
    const signature = profile.flatMap((b) => b.map((v, k) => Math.round(v / (k < 2 ? W : D) * 20))).join(',');
    const again = make();
    const same = p.length === again.p.length && p.every((v, k) => v === again.p[k]);
    const bounds = [Infinity, -Infinity, Infinity, -Infinity];
    for (let k = 0; k < p.length; k += 3) { bounds[0] = Math.min(bounds[0], p[k]); bounds[1] = Math.max(bounds[1], p[k]); bounds[2] = Math.min(bounds[2], p[k + 2]); bounds[3] = Math.max(bounds[3], p[k + 2]); }
    rows.push({ id: `${zone}/${level}/${w}x${d}/${seed}`, zone, level, w, d, seed, label: g.label, state: g.rng.state, tris: p.length / 9, ms, height, bodyH, profile, signature, podiumHeight, shaftRatio, bounds, finite: p.every(Number.isFinite), same });
    geo.dispose(); again.geo.dispose();
  }
  const groups = families.map(([zone, level]) => {
    const r = rows.filter((r) => r.zone === zone && r.level === level && r.w === 3 && r.d === 3);
    return { id: `${zone}/${level}`, count: r.length, silhouettes: new Set(r.map((r) => r.signature)).size,
      identicalNeighbors: r.slice(1).filter((v, i) => v.signature === r[i].signature).length,
      tris: r.reduce((n, r) => n + r.tris, 0) };
  });
  const sum = rows.reduce((n, r) => n + r.tris, 0), result = { root, models: rows.length, triangles: sum, groups, rows };
  check('all 640 tower models finite and reproducible', rows.length === 640 && rows.every((r) => r.finite && r.same));
  check('each tower family has at least six bounding profiles on equal lots', groups.every((g) => g.silhouettes >= 6), groups);
  check('neighboring sample towers have different profiles', groups.every((g) => g.identicalNeighbors === 0));
  check('all tower podiums have two or three storeys', rows.every(r => r.podiumHeight !== null), rows.filter(r => r.podiumHeight === null).map(r => r.id));
  check('first shafts occupy75–85% of podium wall width and depth', rows.every(r => r.shaftRatio?.every(v => v >= .749 && v <= .851)), rows.filter(r => !r.shaftRatio?.every(v => v >= .749 && v <= .851)).map(r => ({ id: r.id, ratio: r.shaftRatio })));
  // Frozen pre-change ceilings, retained even when no comparison file is supplied.
  const caps = { 'office/4': 1020, 'office/5': 1466, 'comHigh/4': 974, 'comHigh/5': 1310, 'resHigh/4': 2064 };
  check('original triangle ceilings hold', sum <= 469238 && rows.every(r => r.tris <= caps[r.zone + '/' + r.level]), { triangles: sum, cap: 469238 });
  if (process.env.SKYLINE_BASE) {
    const before = JSON.parse(await readFile(process.env.SKYLINE_BASE, 'utf8'));
    const map = new Map(before.rows.map((r) => [r.id, r]));
    check('generator random endpoints and labels unchanged', rows.every((r) => r.state === map.get(r.id)?.state && r.label === map.get(r.id)?.label));
    check('total geometry does not grow', sum <= before.triangles, { before: before.triangles, after: sum });
    check('each family stays within its original worst-model triangle count', families.every(([z, l]) => Math.max(...rows.filter((r) => r.zone === z && r.level === l).map((r) => r.tris)) <= Math.max(...before.rows.filter((r) => r.zone === z && r.level === l).map((r) => r.tris))));
    check('no lot expands beyond its previous bounding rectangle', rows.every((r) => r.bounds.every((v, k) => k % 2 ? v <= map.get(r.id).bounds[k] + 0.01 : v >= map.get(r.id).bounds[k] - 0.01)));
    result.before = { triangles: before.triangles, groups: before.groups };
  }
  result.failures = bad;
  await writeFile(path.join(out, 'result.json'), JSON.stringify(result, null, 2));
  console.log(JSON.stringify({ models: rows.length, triangles: sum, groups, failures: bad }));
} finally { await server.close(); }
process.exitCode = bad ? 1 : 0;
