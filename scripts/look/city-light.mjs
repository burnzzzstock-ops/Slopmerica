// Hit successive exports inside the normal reflection throttle. Use the
// actual game probe, lens, street and GPU materials from the saved city.
import assert from 'node:assert/strict';
import { openBlock } from '../refblock.mjs';
import { launch, seed } from './measure.mjs';

const browser = await launch();
try {
  const { page, errs } = await openBlock(browser, {
    base: process.env.BASE_URL, quality: 'high', seed, save: 'scripts/visits/Heron Reach Day 220.json.gz',
  });
  const report = await page.evaluate(async () => {
    const g = window.__game, ph = g.photo, e = g.env;
    const initial = window.__dbg.fingerprint(), probe = () => g.scene.environment.uuid;
    ph.enter();
    ph.setPose(923, 89.38, 45.47, Math.PI / 2, -.09);
    ph.weather = 'clear';
    ph.focusDistance = 140;
    const snap = async hour => {
      ph.hour = hour;
      e.envT = Infinity; // prove exports work even when the ordinary bake is throttled
      await ph.capture(false, { width: 480, height: 270 });
      return probe();
    };
    const day = await snap(13), dusk = await snap(18.71), later = await snap(18.76);
    const steady = await snap(18.76);
    const map = g.groundDetail.blocks, uploaded = map.texture.version;
    ph.focusDistance = 1000;
    ph.frame(0);
    const fixed = map.texture.version === uploaded && map.texture.image.data.some(Boolean);
    const night = await snap(23);
    e.envT = Infinity;
    ph.exit();
    const restored = probe() !== night && Math.abs(e.hour - g.hour) < 1e-6;
    const original = e.haze;
    const update = () => e.update(0, g.rts.target, g.rts.distance, g.camera.position, true);
    e.haze = 0; update(); const clear = probe();
    e.haze = 1; update(); const heat = probe();
    e.haze = original; update();
    // A mountain lot well above the old 478 m ceiling, followed by a
    // same-count demolition and replacement. Never edit the live county.
    const b = { id: 7, x: 0, y: 896, z: 0, hw: 12, hd: 8, yaw: .6, model: { height: 75.25 } };
    const district = { list: new Map([[7, b]]), near() { return [...this.list.values()]; } };
    const sample = () => {
      map.update(district, 0, 0, 40, -2);
      const { width, data } = map.texture.image, p = 4 * (width / 2 * width + width / 2);
      return data[p+1] ? data[p] * 64 + data[p+2] / 4 - 32 : 0;
    };
    const mountain = sample();
    b.x = 64;
    const cleared = sample();
    district.list.set(7, { ...b, x: 0 });
    const replaced = sample();
    g.frame(0);
    return { fixed, restored, mountain, cleared, replaced, same: steady === later, heat: clear !== heat,
      changes: new Set([day, dusk, later, night]).size, gl: g.renderer.getContext().getError(),
      unchanged: JSON.stringify(initial) === JSON.stringify(window.__dbg.fingerprint()) };
  });
  console.log(report);
  assert.deepEqual(errs, []);
  assert.deepEqual(report, { fixed: true, restored: true, mountain: 971.25, cleared: 0, replaced: 971.25, same: true,
    heat: true, changes: 4, gl: 0, unchanged: true });
} finally {
  await browser.close();
}
