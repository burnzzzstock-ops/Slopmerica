// The shoreline is authoritative terrain. Old city edits and tree IDs depend on the generated height samples.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { createServer } from 'vite';

const server = await createServer({ server: { middlewareMode: true, watch: null, hmr: false, ws: false }, appType: 'custom', logLevel: 'error' });
try {
  const { readSaveText } = await server.ssrLoadModule('/src/sim/save.ts');
  const { generateMap } = await server.ssrLoadModule('/src/world/maps.ts');
  const { HALF, HM_N, HM_STEP } = await server.ssrLoadModule('/src/config.ts');
  const text = readFileSync('scripts/fixtures/saves/v1-norcal-block.json', 'utf8');
  const old = readSaveText(text).save;
  assert.equal(old.coastRevision, 1);
  assert.equal(readSaveText(JSON.stringify(old)).save.coastRevision, 1);
  assert.ok(readSaveText(JSON.stringify({ ...old, coastRevision: 24 })).problem);
  const legacy = generateMap('norcal', old.coastRevision), current = generateMap('norcal');
  const hash = a => createHash('sha256').update(a).digest('hex');
  assert.equal(hash(legacy.heights), '2ff4a97a7a1617d80e4320f71c8e2972a9c2b1704387f55b63611128bcfccc21');
  assert.equal(hash(legacy.cover), hash(current.cover));
  assert.deepEqual(legacy.rivers, current.rivers);
  assert.equal(current.coastRevision, 2);
  assert.equal(current.treeRule(-1728, -1376, 19.4, .08, .70, .4), null);
  assert.equal(readSaveText(JSON.stringify({ ...old, coastRevision: current.coastRevision })).save.coastRevision, 2);
  let changed = 0;
  for (let j = 0; j < HM_N; j++) for (let i = 0; i < HM_N; i++) {
    const k = j * HM_N + i;
    if (legacy.heights[k] === current.heights[k]) continue;
    changed++;
    const offshoreDistance = current.stackShoreX[j] - (i * HM_STEP - HALF);
    assert.ok(offshoreDistance > 0 && offshoreDistance < 390, 'changed dry mainland or deep ocean');
  }
  assert.ok(changed > 1000);
  // A separated island crosses the waterline twice on a cross-shore transect.
  // Count the peaks on the sea side that exceed the tide line by three metres.
  function offshoreSamples(map) {
    let peaks = 0, broad = 0;
    for (let j = 4; j < HM_N - 4; j += 4) {
      let run = 0;
      for (let i = 0; i < HM_N && i * HM_STEP - HALF < current.stackShoreX[j] - 20; i++) {
        if (map.heights[j * HM_N + i] > 3) run++;
        else if (run) { peaks++; if (run * HM_STEP >= 20) broad++; run = 0; }
      }
    }
    return { peaks, broad };
  }
  const previous = offshoreSamples(legacy), revised = offshoreSamples(current);
  assert.ok(revised.peaks < previous.peaks * .6);
  assert.ok(revised.broad / revised.peaks > previous.broad / previous.peaks + .2);
  console.log('OK legacy Golden Coast terrain, migration, offshore-only edit and rock widths', { changed, previous, revised });
} finally { await server.close(); }

