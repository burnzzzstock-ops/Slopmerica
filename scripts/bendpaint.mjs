// Verify a county stroad tapering into a two-lane street, including reversed drawing directions.
import assert from 'node:assert/strict';
import { makeRig } from './lib/roadrig.mjs';

const rig = await makeRig({ roads: { nodes: [], segs: [], next: [1, 1, 1] } });
try {
  const { NET, MESH, MATH, RJ, ROAD_TYPES, THREE } = rig;
  const { bendStripes } = await rig.server.ssrLoadModule('/src/roads/roadMarkings.ts');
  const { stroad4, twoLane, oneWay2 } = ROAD_TYPES;
  const center = { x: 0, z: 0 }, county = { x: -90, z: -16 }, town = { x: 0, z: -96 };
  for (const reverse of [false, true]) {
    const net = new NET.RoadNetwork(rig.net.terrain, { cut() {} });
    net.map = { id: 'flat' };
    for (const [p, q, type] of [[county, center, 'stroad4'], [center, town, 'twoLane']]) {
      const [a, b] = reverse ? [q, p] : [p, q];
      net.build(net.snap(a.x, a.z), net.snap(b.x, b.z), MATH.lineCubic(a, b), type);
    }
    const node = [...net.nodes.values()].find(n => n.segs.length === 2);
    const bend = RJ.bendShape(net, node.id);
    const rr = new MESH.RoadRenderer(net, { capabilities: { getMaxAnisotropy: () => 4 } });
    rr.update();
    const paint = rr.buildNode(node).cw;
    // Neither an extra receiving lane nor a center turn lane exists on the side street.
    assert.equal(paint.idx.length / 3, 4 * 2 * (bend.rows.length - 1));
    const surfaces = [rr.junctionMesh, ...rr.typeMeshes.values()];
    for (const surface of surfaces) surface.updateMatrixWorld(true);
    const ray = new THREE.Raycaster(), down = new THREE.Vector3(0, -1, 0);
    const mouths = [bend.rows[0], bend.rows.at(-1)];
    const offsets = [[], []];
    for (let i = 0; i < paint.pos.length; i += 3) {
      const [x, y, z] = paint.pos.slice(i, i + 3);
      const cast = (x, z) => {
        ray.set(new THREE.Vector3(x, y + 0.05, z), down); ray.far = 0.1;
        return ray.intersectObjects(surfaces, false)[0];
      };
      let hit = cast(x, z);
      // Independent float32 road batches can round a shared mouth to either side of an exact ray.
      for (const row of mouths) {
        if (!hit && Math.abs((x-row.p.x)*row.normal.z - (z-row.p.z)*row.normal.x) < 1e-5) {
          hit = cast(x + row.normal.z*.0001, z - row.normal.x*.0001) ?? cast(x - row.normal.z*.0001, z + row.normal.x*.0001);
        }
      }
      assert.ok(hit && Math.abs(y - hit.point.y) < 0.012, `paint must be on the asphalt at ${[x, y, z]} (reverse=${reverse}, hit=${hit?.point.y})`);
      for (const [k, row] of mouths.entries()) {
        const dx = x - row.p.x, dz = z - row.p.z;
        if (Math.abs(dx * row.normal.z - dz * row.normal.x) < 1e-6) offsets[k].push(dx * row.normal.x + dz * row.normal.z);
      }
    }
    for (const [k, expected] of [[-8.45, -1.75, 1.75, 8.45], [-3.2, -0.15, 0.15, 3.2]].entries()) {
      const values = [...new Set(offsets[k])].sort((a, b) => a - b);
      assert.equal(values.length, 8);
      for (const [j, target] of expected.entries()) assert.ok(Math.abs((values[2*j] + values[2*j+1])/2 - target) < 1e-5);
    }
  }
  assert.equal(bendStripes(stroad4, stroad4, true, true).filter(s => s.dashed).length, 4);
  assert.equal(bendStripes(oneWay2, oneWay2, true, true).filter(s => s.dashed).length, 1);
  assert.equal(bendStripes(oneWay2, oneWay2, true, false).length, 0);
  assert.equal(bendStripes(oneWay2, twoLane, true, true).filter(s => s.yellow).length, 0);
  console.log('OK bend paint follows both mouths, terrain and compatible lane boundaries in either draw direction.');
} finally {
  await rig.server.close();
}
