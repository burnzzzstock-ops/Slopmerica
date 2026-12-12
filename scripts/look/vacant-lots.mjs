// Exercise the actual restored hillside in Heron Boulevard. The saved heightfield
// at the crest used to project through all four travel lanes in this block.
import assert from 'node:assert/strict';
import { openBlock } from '../refblock.mjs';
import { launch, seed } from './measure.mjs';

const browser = await launch();
try {
  const { page, errs } = await openBlock(browser, {
    base: process.env.BASE_URL, quality: 'high', seed, save: 'scripts/visits/Heron Reach Day 220.json.gz',
  });
  const result = await page.evaluate(() => {
    const g = window.__game, terrain = g.terrain, detail = g.groundDetail;
    const focus = g.rts.target.clone().set(782, 62, 45);
    for (let i = 0; i < 12; i++) {
      terrain.flush();
      terrain.updateLOD(focus);
    }
    const before = window.__dbg.fingerprint();
    const road = g.net.segs.get(120);
    let clearance = Infinity, buried = 0;
    for (let i = 0; i < road.hs.length; i++) {
      const { x, z } = road.samp.pts[i];
      if (x < 770 || x > 808) continue;
      for (const side of [-6, -2, 2, 6]) {
        const surface = road.hs[i] + .06;
        if (terrain.h(x, z + side) > surface) buried++;
        clearance = Math.min(clearance, surface - terrain.renderedHeight(x, z + side));
      }
    }
    const refresh = (distance = 35) => detail.update(g.time, focus, distance, g.weather);
    g.zones.setOverlay(false);
    refresh();
    const lots = detail.vacant, initial = { ...lots.stats };
    const version = lots.pos.version;
    refresh();
    const stable = lots.pos.version === version;
    // Model a same-count replacement while paused. No building API, save or
    // clock is touched, and the original cells are restored before rendering.
    const cells = g.zones.cellsNear(focus.x, focus.z, 140).filter(c => c.valid && c.zone && !c.bld);
    let occupied;
    try {
      for (const cell of cells) cell.bld = 1;
      refresh();
      occupied = lots.fixtures.count + lots.sheets.geometry.drawRange.count;
    } finally {
      for (const cell of cells) cell.bld = 0;
      refresh();
    }
    const restored = { ...lots.stats };
    g.zones.setOverlay(true); refresh(); const overlay = lots.group.visible;
    g.zones.setOverlay(false); refresh(400); const distant = lots.group.visible;
    g.requestQuality('low'); refresh(); const low = lots.group.visible;
    g.requestQuality('high'); refresh(); const high = lots.group.visible;
    // Commercial frontage by the bait shop. Capture the support beams,
    // then temporarily occupy just the yard while the game is paused.
    const plot = g.zones.cells.get(3817512);
    focus.set(plot.x, plot.y, plot.z);
    for (let i = 0; i < 12; i++) { terrain.flush(); terrain.updateLOD(focus); }
    refresh();
    // A new end cell may take over when this one fills. Check the actual
    // footprint on this plot, not the total number of yards in town.
    const supports = () => {
      let skids = 0, clearanceAtSkids = -Infinity;
      for (let i = 0; i < lots.fixtures.count; i++) {
        const m = lots.fixtures.instanceMatrix.array.subarray(i * 16, i * 16 + 16);
        if (Math.hypot(m[12] - plot.x, m[14] - plot.z) > 2 || Math.abs(m[5] - .31) > .001) continue;
        skids++;
        for (const u of [-.5, -.25, 0, .25, .5]) {
          const grade = terrain.renderedHeight(m[12] + u*m[0], m[14] + u*m[2]);
          clearanceAtSkids = Math.max(clearanceAtSkids, m[13] + u*m[1] - m[5]/2 - grade);
        }
      }
      return { skids, clearanceAtSkids };
    };
    const contact = supports();
    let during;
    const previous = plot.bld;
    try {
      plot.bld = 1; refresh(); during = supports().skids;
    } finally {
      plot.bld = previous; refresh();
    }
    const yard = { ...contact, during, after: supports().skids };
    return { clearance, buried, initial, stable, occupied, restored, overlay, distant, low, high, yard,
      draws: lots.group.children.length, gl: g.renderer.getContext().getError(),
      unchanged: JSON.stringify(before) === JSON.stringify(window.__dbg.fingerprint()) };
  });
  console.log(result);
  assert.deepEqual(errs, []);
  assert.ok(result.buried > 0 && result.clearance > .2, 'saved soil must clear the asphalt');
  assert.ok(result.initial.boards && result.initial.panels && result.initial.clumps);
  assert.deepEqual(result.restored, result.initial);
  assert.equal(result.occupied, 0);
  assert.ok(result.stable && result.unchanged && result.high);
  assert.ok(!result.overlay && !result.distant && !result.low);
  assert.equal(result.draws, 2);
  assert.equal(result.yard.skids, 2);
  assert.ok(result.yard.clearanceAtSkids <= 0);
  assert.equal(result.yard.during, 0);
  assert.equal(result.yard.after, 2);
  assert.equal(result.gl, 0);
} finally {
  await browser.close();
}
