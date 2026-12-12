import assert from 'node:assert/strict';
import { createServer } from 'vite';
import { resolve } from 'node:path';

const server = await createServer({ root: process.env.SOURCE_ROOT || process.cwd(), configFile: false,
  cacheDir: resolve('shots/tmp/forest-floor-unit-' + process.pid),
  server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
try {
  const { ForestFloor } = await server.ssrLoadModule('/src/world/forestFloor.ts');
  const { RedFormat } = await import('three');
  let draws = 0;
  const random = Math.random;
  Math.random = () => { draws++; return random(); };
  let floor;
  try { floor = new ForestFloor(); } finally { Math.random = random; }
  assert.equal(draws, 0, 'new render textures must leave the global stream alone');
  assert.equal(floor.texture.format, RedFormat);
  assert.equal(floor.clearedTexture.format, RedFormat);
  assert.equal(floor.texture.image.data.length, 512 * 512);
  assert.equal(floor.clearedTexture.image.data.length, 512 * 512);
  console.log('OK two R8 textures use 512 KiB and consume no global random draws');

  floor.bake(new Float32Array(5), new Float32Array(5));
  const before = floor.texture.image.data.slice();
  const version = floor.version;
  const coverage = floor.densityAt(6, 6);
  assert.ok(coverage > .2 && coverage < 1);
  assert.equal(floor.densityAt(24, 24), 0, 'one crown must not shade broad open ground');
  floor.edit(0, 0, -1);
  assert.ok(Math.abs(floor.densityAt(6, 6) - coverage * .8) < 1 / 255);
  assert.ok(Math.abs(floor.clearedAt(6, 6) - coverage * .2) < 1 / 255);
  assert.equal(floor.texture.image.data.filter((value, i) => value !== before[i]).length, 4);
  assert.equal(floor.version, version + 1);
  floor.edit(0, 0, 1);
  assert.deepEqual(floor.texture.image.data, before);
  assert.ok(floor.clearedTexture.image.data.every(value => value === 0));
  console.log('OK a cut touches only its crown footprint; CPU samples and undo preserve exact counts');

  floor.bake(new Float32Array(20000), new Float32Array(20000));
  for (let i = 0; i < 20000; i++) floor.edit(0, 0, -1);
  assert.ok(floor.texture.image.data.every(value => value === 0));
  assert.equal(floor.clearedAt(6, 6), 1);
  for (let i = 0; i < 20000; i++) floor.edit(0, 0, 1);
  assert.equal(floor.densityAt(6, 6), 1);
  assert.ok(floor.clearedTexture.image.data.every(value => value === 0));
  assert.equal(floor.densityAt(4000, 0), 0);
  assert.equal(floor.clearedAt(0, -4000), 0);
  floor.bake(new Float32Array(), new Float32Array());
  assert.equal(floor.densityAt(6, 6), 0);
  assert.equal(floor.clearedAt(6, 6), 0);
  console.log('OK saturated stands retain unsaturated counts; empty and outside samples stay clear');

  const { Terrain } = await server.ssrLoadModule('/src/world/terrain.ts');
  const { HALF } = await server.ssrLoadModule('/src/config.ts');
  // A nonplanar cell distinguishes its submitted diagonal from a bilinear height query.
  // Sample the same chunk after its geometry changes to a different level of detail.
  for (const lod of [0, 2, 3]) {
    const width = 128 / (1 << lod) + 1, spacing = 4 * (1 << lod);
    const array = new Float32Array(width * width * 3);
    const at = (i, j, y) => { array[(j*width+i)*3+1] = y; };
    at(0,0,2); at(1,0,10); at(0,1,14); at(1,1,34);
    const terrain = { chunks: [{ lod, mesh: { geometry: { attributes: { position: { array } } } } }] };
    const sample = (u,v) => Terrain.prototype.renderedHeight.call(terrain, -HALF+u*spacing, -HALF+v*spacing);
    assert.equal(sample(.25,.25), 7);
    assert.equal(sample(.75,.75), 23);
    assert.equal(sample(.5,.5), 12);
  }
  console.log('OK rendered roots follow both submitted triangle planes at full, middle and coarse detail');

} finally {
  await server.close();
}
