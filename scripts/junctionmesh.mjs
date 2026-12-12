// The DRAWN junction meshes, without a browser (docs/cars-look/junction.md). Loads the road renderer through Vite's SSR loader with
// a stub canvas and a stub terrain, builds the reference block's meshes (scripts/refblock.mjs' saved town) and runs, on the real
// triangles, what scripts/roadjunction.mjs runs in a page: casts a ray straight down at a 1 m grid over each junction's roads'
// full-width strips within 14 m of the node and counts the spots where nothing at all is drawn (holes, target 0), and counts
// the asphalt and zebra triangles that face down (target 0), and prints what the road renderer submits (meshes, instances,
// triangles). Same numbers on the old code and the new, in seconds.
// usage: node scripts/junctionmesh.mjs [--nodes 45,49] [--quiet]     (run from the checkout to measure)

const args = process.argv.slice(2);
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
const only = opt('--nodes')?.split(',').map(Number);

import { makeRig } from './lib/roadrig.mjs';
import { readSave } from './lib/fixtures.mjs';
const { server, THREE, NET, MESH, MATH, RJ, RT, net, rr, ROAD_TYPES, buildMs } = await makeRig();

const surfaces = [...rr.typeMeshes.values(), rr.junctionMesh, rr.concMesh];
for (const m of [...surfaces, rr.crosswalkMesh]) m.updateMatrixWorld(true);
const ray = new THREE.Raycaster();
const down = new THREE.Vector3(0, -1, 0);
const hit = (x, z) => { ray.set(new THREE.Vector3(x, 400, z), down); ray.far = 900; return ray.intersectObjects(surfaces, false).length > 0; };
const anySurface = (x, z) => hit(x, z) || hit(x + 0.013, z + 0.017);

const dirOf = (s, nodeId) => {
  const pts = s.samp.pts, atA = s.a === nodeId;
  const p = atA ? pts[0] : pts[pts.length - 1], q = atA ? pts[Math.min(2, pts.length - 1)] : pts[Math.max(0, pts.length - 3)];
  const l = Math.hypot(q.x - p.x, q.z - p.z) || 1;
  return { x: (q.x - p.x) / l, z: (q.z - p.z) / l };
};
const nodes = [...net.nodes.values()].filter((n) => n.segs.length >= 3 && (!only || only.includes(n.id)));
let miss = 0, tot = 0, junctions = 0;
const worst = [];
for (const n of nodes) {
  const segs = n.segs.map((id) => net.segs.get(id));
  if (!only && segs.some((s) => !s || ROAD_TYPES[s.type].sidewalk <= 0 || s.length < 30 || s.over)) continue;
  const legs = segs.map((s) => ({ s, h: ROAD_TYPES[s.type].width / 2, line: [] }));
  for (const L of legs) {
    const pts = L.s.samp.pts, atA = L.s.a === n.id;
    let run = 0;
    for (let k = 0; k < pts.length; k++) {
      const p = atA ? pts[k] : pts[pts.length - 1 - k];
      if (L.line.length) run += Math.hypot(p.x - L.line[L.line.length - 1].x, p.z - L.line[L.line.length - 1].z);
      L.line.push(p);
      if (run > 14) break;
    }
  }
  const near = (L, x, z) => { let best = Infinity; for (let k = 0; k + 1 < L.line.length; k++) { const a = L.line[k], b = L.line[k + 1], dx = b.x - a.x, dz = b.z - a.z, l2 = dx * dx + dz * dz || 1, raw = ((x - a.x) * dx + (z - a.z) * dz) / l2; if (k === 0 && raw < 0) return Infinity; const t = Math.max(0, Math.min(1, raw)); best = Math.min(best, Math.hypot(x - (a.x + dx * t), z - (a.z + dz * t))); } return best; };
  let m = 0, c = 0;
  const spots = [];
  for (let x = -14; x <= 14; x += 1) for (let z = -14; z <= 14; z += 1) {
    if (!legs.some((L) => near(L, n.x + x, n.z + z) <= L.h - 0.3)) continue;
    c++;
    if (!anySurface(n.x + x, n.z + z)) { m++; if (spots.length < (args.includes("--holes") ? 999 : 4)) spots.push([+(n.x + x).toFixed(1), +(n.z + z).toFixed(1)]); }
  }
  miss += m; tot += c; junctions++;
  if (m) worst.push({ node: n.id, types: segs.map((s) => s.type).join(','), holes: m, of: c, at: spots });
}
const facing = (mesh) => {
  const P = mesh.geometry.getAttribute('position'), I = mesh.geometry.index;
  if (!P) return { down: 0, of: 0 };
  let dn = 0, of = 0;
  const cnt = I ? I.count : P.count;
  for (let k = 0; k + 2 < cnt; k += 3) {
    const a = I ? I.getX(k) : k, b = I ? I.getX(k + 1) : k + 1, c2 = I ? I.getX(k + 2) : k + 2;
    of++;
    if ((P.getZ(b) - P.getZ(a)) * (P.getX(c2) - P.getX(a)) - (P.getX(b) - P.getX(a)) * (P.getZ(c2) - P.getZ(a)) < -1e-9) dn++;
  }
  return { down: dn, of };
};
const tris = (m) => (m.geometry.index ? m.geometry.index.count / 3 : 0);
const allTris = surfaces.reduce((a, m) => a + tris(m), 0) + tris(rr.crosswalkMesh);
// what the road renderer submits: meshes drawn (one call each), how many are instanced, their instances, and triangles counting instances
let calls = 0, instancedCalls = 0, instances = 0, trisWithInstances = 0;
rr.group.traverse((o) => {
  if (!(o.isMesh || o.isLine) || !o.geometry) return;
  const n = o.geometry.index ? o.geometry.index.count / 3 : (o.geometry.attributes.position?.count ?? 0) / 3;
  if ((!n && !o.isLine) || (o.isInstancedMesh && !o.count)) return;
  calls++;
  if (o.isInstancedMesh) { instancedCalls++; instances += o.count; trisWithInstances += n * o.count; } else trisWithInstances += n;
});
const res = {
  roadRenderer: { meshesDrawn: calls, instanced: instancedCalls, instances, trianglesWithInstances: Math.round(trisWithInstances) },
  junctions, holes: miss, gridPoints: tot, worst,
  zebra: facing(rr.crosswalkMesh), junctionAsphalt: facing(rr.junctionMesh),
  triangles: { junctionMesh: tris(rr.junctionMesh), zebra: tris(rr.crosswalkMesh), concrete: tris(rr.concMesh), roadMeshes: [...rr.typeMeshes.values()].reduce((a, m) => a + tris(m), 0), total: allTris },
  streetDetailInstances: rr.details.group.children.filter((o) => o.isInstancedMesh).reduce((a, o) => a + o.count, 0),
  buildMs: Math.round(buildMs),
};
if (!args.includes('--quiet')) console.log(JSON.stringify(res, null, 1));
let bad = 0;
const check = (label, ok) => { console.log(ok ? 'OK  ' : 'FAIL', label); if (!ok) bad++; };
check(`no holes: ${res.holes} of ${res.gridPoints} grid points in the roads' full-width strips have nothing drawn (${res.junctions} junctions; target 0)`, res.holes === 0);
check(`zebra strips face up: ${res.zebra.down} of ${res.zebra.of} triangles face down`, res.zebra.of > 0 && res.zebra.down === 0);
check(`junction asphalt faces up: ${res.junctionAsphalt.down} of ${res.junctionAsphalt.of} triangles face down`, res.junctionAsphalt.of > 0 && res.junctionAsphalt.down === 0);
// Exercise the same per-light callbacks Three uses, including a long sunset shadow.
const concrete = rr.concMesh, geometry = concrete.geometry;
const shadowCount = (extent, altitude) => {
  const sunCamera = new THREE.OrthographicCamera(-extent, extent, extent, -extent);
  sunCamera.position.set(0, Math.sin(altitude), Math.cos(altitude));
  sunCamera.lookAt(0, 0, 0); sunCamera.updateMatrixWorld();
  const renderer = { getRenderTarget: () => ({ width: 1024 }) };
  concrete.onBeforeShadow(renderer, concrete, null, sunCamera, geometry);
  const count = Math.min(geometry.drawRange.count, geometry.index.count);
  concrete.onAfterShadow(renderer, concrete, null, sunCamera, geometry);
  return count;
};
const full = geometry.index.count, far = shadowCount(4000, 1);
check(`coarse sun map submits ${far / 3} of ${full / 3} concrete triangles`, far >= 0 && far < full);
check('street and grazing-light cascades restore the full road surface', shadowCount(100, 1) === full && shadowCount(4000, 0.05) === full && geometry.drawRange.count === Infinity);
const poles = rr.lampPoles, poleGeometry = poles.geometry;
const fullPole = poleGeometry.drawRange.count;
const poleCount = extent => {
  const sun = new THREE.OrthographicCamera(-extent, extent, extent, -extent);
  const renderer = { getRenderTarget: () => ({ width: 2048 }) };
  poles.onBeforeShadow(renderer, poles, null, sun, poleGeometry);
  const count = poleGeometry.drawRange.count;
  poles.onAfterShadow(renderer, poles, null, sun, poleGeometry);
  return count / 3;
};
check('lamp pole and arm use 16 shadow triangles at a distance and all 32 up close', poleCount(2000) === 16 && poleCount(100) === 32 && poleGeometry.drawRange.count === fullPole);

// An unequal-width hill bend like Cedar Run's first road. --bend-save permits replay on the actual saved heights.
const bendNet = new NET.RoadNetwork({ ...net.terrain, h: (x, z) => 11 + .03 * x - .036 * z }, { cut() {} });
bendNet.map = { id: 'flat' };
if (opt('--bend-save')) {
  bendNet.restore(JSON.parse(readSave(opt('--bend-save'))).roads);
} else {
  const make = (a, b, type) => bendNet.build(bendNet.snap(a.x, a.z), bendNet.snap(b.x, b.z), MATH.lineCubic(a, b), type);
  make({x: -78, z: -14}, {x: 0, z: 0}, 'stroad4');
  make({x: 0, z: 0}, {x: 0, z: -104}, 'twoLane');
}
const bendRenderer = new MESH.RoadRenderer(bendNet, { capabilities: { getMaxAnisotropy: () => 4 } });
const bendNode = [...bendNet.nodes.values()].find(n => n.segs.length === 2 && RJ.bendShape(bendNet, n.id));
check('unequal street widths have a rounded connection', !!bendNode);
if (bendNode) {
  const { legs, trim, rows } = RJ.bendShape(bendNet, bendNode.id);
  const { conc, j, walk } = bendRenderer.buildNode(bendNode);
  const sewn = [...walk.values()][0];
  const nearest = (buf, point) => {
    let best = Infinity;
    for (let k = 0; k < buf.pos.length; k += 3)
      best = Math.min(best, Math.hypot(buf.pos[k] - point[0], buf.pos[k+1] - point[1], buf.pos[k+2] - point[2]));
    return best;
  };
  const section = await server.ssrLoadModule('/src/roads/roadSection.ts');
  let gap = 0;
  for (let leg = 0; leg < legs.length; leg++) {
    const s = legs[leg], seg = bendRenderer.buildSeg(s), atA = s.a === bendNode.id;
    const F = MESH.RoadRenderer.frame(s, atA ? trim : s.length - trim);
    const t = ROAD_TYPES[s.type], curb = section.curbOffset(t);
    for (const sign of [-1, 1]) {
      for (const [offset, lift, nodeBuffer, segBuffer] of [
        [curb, 0, conc, seg.conc], [curb, section.CURB_REVEAL, conc, seg.conc],
        [curb, section.CURB_REVEAL, sewn, seg.surf], [t.width / 2, section.CURB_REVEAL, sewn, seg.surf],
      ]) {
        const target = [F.p.x - sign * offset * F.t.z, F.y + section.SURF_LIFT + lift, F.p.z + sign * offset * F.t.x];
        gap = Math.max(gap, nearest(nodeBuffer, target), nearest(segBuffer, target));
      }
    }
  }
  check(`both curb faces and sidewalks meet the rendered approach vertices in 3D (maximum gap ${gap.toFixed(6)} m)`, gap < 1e-6);
  const mesh = buffer => {
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(buffer.pos, 3)); geometry.setIndex(buffer.idx);
    return new THREE.Mesh(geometry, new THREE.MeshBasicMaterial());
  };
  const bed = mesh(j), sidewalks = mesh(sewn), ray = new THREE.Raycaster();
  // Drive the simulation's actual turn from every approaching lane, in both directions.
  // The mouths are checked separately above. Sample between them to avoid shared-edge roundoff.
  const { Traffic } = await server.ssrLoadModule('/src/agents/traffic.ts');
  function checkLanePaths(network, node, legs, asphalt, label) {
    const traffic = Object.assign(Object.create(Traffic.prototype), { net:network, bendCuts:new Map() });
    const renderer = Object.assign(Object.create(MESH.RoadRenderer.prototype), { net: network });
    const approaches = legs.map(leg => {
      const buffer = renderer.buildSeg(leg).surf, approach = mesh(buffer);
      approach.geometry.setAttribute('uv', new THREE.Float32BufferAttribute(buffer.uv, 2));
      approach.userData.road = ROAD_TYPES[leg.type];
      return approach;
    });
    const surfaces = [asphalt, ...approaches];
    let wheelsOutside = 0, wheelsChecked = 0;
    for (const [from, to] of [legs, [legs[1], legs[0]]]) {
      const arriving = {seg:from.id, dir:from.b === node.id ? 1 : -1};
      const leaving = {seg:to.id, dir:to.a === node.id ? 1 : -1};
      for (let lane = 0; lane < ROAD_TYPES[from.type].lanesPerDir; lane++) {
        const car = {path:[arriving, leaving], pi:0, lane};
        traffic.planTurn(car);
        const k = traffic.curveFor(car, from, arriving, to, leaving);
        const path = new THREE.CubicBezierCurve(...[k.p0, k.c1, k.c2, k.p2].map(p => new THREE.Vector2(p.x, p.z)));
        for (let i = 1; i < 100; i++) {
          const p = path.getPoint(i / 100), d = path.getTangent(i / 100);
          for (const offset of [-0.78, 0.78]) {
            ray.set(new THREE.Vector3(p.x - d.y * offset, Math.max(k.y0,k.y1) + 10, p.y + d.x * offset), down);
            const hit = ray.intersectObjects(surfaces, false)[0], road = hit?.object.userData.road;
            if (!hit || (road && Math.abs(hit.uv.x - .5) * road.width > RT.carriageHalf(road) + .003)) wheelsOutside++;
            wheelsChecked++;
          }
        }
      }
    }
    check(`every lane keeps both wheels on the ${label} asphalt (${wheelsOutside}/${wheelsChecked} outside)`, wheelsChecked > 0 && wheelsOutside === 0);
  }
  checkLanePaths(bendNet, bendNode, legs, bed, 'four-to-two-lane bend');
  // The outer lane on a shallower six-to-two taper needs a different handle at each mouth.
  const wide = new NET.RoadNetwork(net.terrain, { cut() {} });
  wide.map = { id: 'flat' };
  const middle = { x: 0, z: 0 };
  for (const [a, b, type] of [[{ x: -125, z: 0 }, middle, 'stroad6'], [middle, { x: 88, z: 88 }, 'twoLane']]) {
    wide.build(wide.snap(a.x, a.z), wide.snap(b.x, b.z), MATH.lineCubic(a, b), type);
  }
  const wideNode = [...wide.nodes.values()].find(n => n.segs.length === 2);
  const wideRenderer = Object.assign(Object.create(MESH.RoadRenderer.prototype), { net: wide });
  checkLanePaths(wide, wideNode, RJ.bendShape(wide, wideNode.id).legs, mesh(wideRenderer.buildNode(wideNode).j), 'six-to-two-lane bend');
  let miss = 0, probes = 0, heightError = 0;
  for (let i = 1; i < rows.length; i++) {
    const a = rows[i-1], b = rows[i];
    // A midpoint on each shared cross-section tests rendered triangles, their winding and the gap under the walk.
    for (const side of [-1, 1]) for (const upper of [false, true]) {
      const lateral = r => side * (upper ? (r.curb + r.outer) / 2 : (r.curb - section.GUTTER) * .75);
      const x = (a.p.x + a.normal.x*lateral(a) + b.p.x + b.normal.x*lateral(b)) / 2;
      const z = (a.p.z + a.normal.z*lateral(a) + b.p.z + b.normal.z*lateral(b)) / 2;
      const y = (a.y + b.y) / 2 + (upper ? section.CURB_REVEAL : 0);
      ray.set(new THREE.Vector3(x, y + 10, z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObject(upper ? sidewalks : bed)[0];
      if (hit) heightError = Math.max(heightError, Math.abs(hit.point.y-y)); else miss++;
      probes++;
    }
  }
  check(`both sidewalks and asphalt follow the grade throughout the bend (${miss}/${probes} missing, worst height error ${heightError.toFixed(3)} m)`, miss === 0 && heightError < .035);
  const { Pedestrians } = await server.ssrLoadModule('/src/agents/pedestrians.ts');
  const snapshot = await server.ssrLoadModule('/src/core/snapshot.ts');
  const people = new Pedestrians(new THREE.Scene(), bendNet, {}, bendNet.terrain, { list: [] }, 1);
  const refs = { out: () => undefined, in: () => null };
  const surfaces = [sidewalks, ...legs.map(s => mesh(bendRenderer.buildSeg(s).surf))];
  let complete = 0, onFoot = 0, missedWalk = 0, footHeightError = 0;
  for (const incoming of legs) for (const side of [-1, 1]) for (const lat of [0, -.72]) {
    const dir = incoming.b === bendNode.id ? 1 : -1;
    const s = dir > 0 ? incoming.length - trim - .04 : trim + .04;
    people.peds = [{
      arch: 0, id: 1, h: -1, look: 0, kind: 'walk', action: 'walk', seg: incoming.id, dir, side, lat, s,
      speed: 1.5, life: 3000, x: 0, y: 0, z: 0, yaw: 0, phase: 0, label: '',
    }];
    people.spawnT = Infinity;
    people.placeOnSidewalk(people.peds[0]);
    // Pre-bend saves contained an obsolete serialized kerb cache. Use the actual save codec to load that format.
    const legacy = people.serialize(refs), part = snapshot.decode(legacy.v, refs);
    part.kerbCache = new Map([[`${incoming.id}:${side}`, { key: 'old', ab: [0, incoming.length] }]]);
    people.restore({ ...legacy, v: snapshot.encode(part, refs) }, refs);
    for (let step = 0; step < 900; step++) {
      people.step(.12);
      const p = people.peds[0];
      if (step === 35) people.restore(people.serialize(refs), refs); // round-trip on the raised return
      if (!p.go && p.seg !== incoming.id) { complete++; break; }
      ray.set(new THREE.Vector3(p.x, p.y + 20, p.z), new THREE.Vector3(0, -1, 0));
      const hit = ray.intersectObjects(surfaces)[0];
      // On both sides the feet normally sit 2 cm above the sidewalk. A hit on the gutter or road is 12 cm lower.
      if (!hit || p.crossing || p.kerb) missedWalk++;
      else footHeightError = Math.max(footHeightError, Math.abs(p.y - hit.point.y - .02));
      onFoot++;
    }
  }
  check(`eight pedestrian turns including inside/outside companions and a mid-turn reload finish on the raised walks (${complete}/8 complete, ${missedWalk}/${onFoot} misses, ${footHeightError.toFixed(3)} m height error)`,
    complete === 8 && missedWalk === 0 && footHeightError < .035);
}
await server.close();
process.exit(bad ? 1 : 0);
