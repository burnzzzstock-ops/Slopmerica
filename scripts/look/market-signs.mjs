// Check the sign cabinets emitted by real commercial towers on all 16 lot sizes.
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({ configFile: false, server: { middlewareMode: true, hmr: false, ws: false, watch: null } });
try {
  const [{ MB }, { Rng }, { genComHigh }, { T, tileNames }] = await Promise.all([
    server.ssrLoadModule('/src/buildings/mesh.ts'), server.ssrLoadModule('/src/core/rng.ts'),
    server.ssrLoadModule('/src/buildings/comHigh.ts'), server.ssrLoadModule('/src/art/index.ts'),
  ]);
  const names = new Map([...tileNames('scr:'), ...tileNames('blade:')].map(name => [T(name), name]));
  const used = new Set();
  let towers = 0, signs = 0;
  for (const level of [4,5]) for (let w=1; w<=4; w++) for (let d=1; d<=4; d++) for (let i=0; i<16; i++) {
    const seed = 1776 + i*7919, id = level + '/' + w + 'x' + d + '/' + seed;
    const spec = { zone: 'comHigh', brand: 'timesSlop', level, widthCells: w, depthCells: d, seed };
    const mb = new MB(), boxes = [];
    const box = mb.box.bind(mb);
    mb.box = (x0,x1,y0,y1,z0,z1,m) => {
      boxes.push({ x0,x1,y0,y1,z0,z1, name: names.get(m.f?.t) || names.get(m.side?.t) });
      box(x0,x1,y0,y1,z0,z1,m);
    };
    genComHigh({ mb, rng:new Rng(seed), spec, W:w*8, D:d*8, em:[], label:'' });
    const boards = boxes.filter(b => b.name);
    const blades = boards.filter(b => b.name.startsWith('blade:'));
    assert.equal(blades.length, level===4 ? 2 : 4, id);
    assert.equal(new Set(boards.map(b => b.name)).size, boards.length, 'repeated tenant '+id);
    for (const s of boards) {
      used.add(s.name);
      assert.ok(s.x1>s.x0 && s.y1>s.y0 && s.z1>s.z0, 'collapsed sign '+id);
      assert.ok(boxes.some(w => !w.name && w.z1===s.z0 && w.x0<=s.x0 && w.x1>=s.x1 &&
        w.y0<=s.y0 && w.y1>=s.y1), 'unsupported sign '+id+' '+s.name);
      assert.ok(!boards.some(b => b!==s && b.x1>s.x0 && b.x0<s.x1 && b.y1>s.y0 &&
        b.y0<s.y1 && b.z1>s.z0 && b.z0<s.z1), 'overlap '+id);
    }
    towers++;
    signs += boards.length;
  }
  assert.ok(used.has('scr:noSeats') && used.has('scr:bagFirst'));
  assert.equal(used.size,names.size);
  console.log({ towers, signs, designs:used.size });
} finally {
  await server.close();
}
