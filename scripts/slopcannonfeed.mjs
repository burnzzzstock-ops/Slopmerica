// Place the landmark with the desktop toolbar and a map click, then inspect its actual feed card and building panel.
import assert from 'node:assert/strict';
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { launch } from './lib/browser.mjs';

const browser = await launch();
try {
  const page = await browser.newPage({ viewport: { width: 1152, height: 760 } });
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.addInitScript(() => {
    localStorage.setItem('slopmerica.quality', 'low');
    localStorage.setItem('slopmerica.onboarded', '1');
    localStorage.setItem('slopmerica.firstSteps', '1');
  });
  await page.goto((process.env.BASE_URL ?? 'http://127.0.0.1:5173') + '/#skip&map=norcal&mode=sandbox&seed=271828', { timeout: 120000 });
  await page.waitForFunction(() => window.__game && window.__dbg && window.__land, null, { timeout: 120000 });
  await page.click('button[data-t="landmarks"]');
  await page.click('button[data-lm="slopCannon"]');
  const aim = await page.evaluate(() => {
    const g = window.__game, s = g.startView();
    for (let d = 32; d < 220; d += 12) for (let i = 0; i < 12; i++) {
      const at = g.landmarkSpot('slopCannon', s.x + d*Math.cos(i), s.z + d*Math.sin(i));
      if (!at.ok) continue;
      window.__dbg.view(at.x, at.z, 128, .45, 1.12);
      g.frame(.016);
      const rect = g.renderer.domElement.getBoundingClientRect();
      const p = g.camera.position.clone().set(at.x, g.terrain.h(at.x, at.z), at.z).project(g.camera);
      return { x: rect.left + (p.x+1)*rect.width/2, y: rect.top + (1-p.y)*rect.height/2 };
    }
    throw Error('No valid landmark site was visible');
  });
  await page.mouse.click(aim.x, aim.y);
  await page.waitForFunction(() => [...window.__game.buildings.list.values()].some(b => b.landmark === 'slopCannon'), null, { timeout: 15000 });
  const post = await page.evaluate(() => {
    const g = window.__game, cannon = [...g.buildings.list.values()].find(b => b.landmark === 'slopCannon');
    g.feed.update(15);
    g.buildings.tickConstruction(cannon.buildDays, 1);
    g.feed.update(15);
    const cards = [...document.querySelectorAll('.xpost')].filter(el =>
      Number(el.dataset.x) === cannon.x && Number(el.dataset.z) === cannon.z);
    return { count: cards.length, text: cards[0]?.querySelector('.xtext')?.textContent, active: cannon.state };
  });
  assert.equal(post.count, 1);
  assert.equal(post.active, 'active');
  assert.match(post.text, /Slop Cannon/);
  assert.match(post.text, /stapler|bus schedule|second car|casserole dish/);
  await page.mouse.click(aim.x, aim.y);
  await page.waitForFunction(() => document.querySelector('.inspector')?.textContent?.includes('one left boot'), null, { timeout: 15000 });
  if (process.env.SHOT_DIR) {
    const out = process.env.SHOT_DIR;
    mkdirSync(out, { recursive: true });
    await page.locator('.inspector').screenshot({ path: join(out, 'cannon-inspector.png') });
    await page.click('#xfeed-expand');
    await page.locator('.xpost').filter({ hasText: post.text }).screenshot({ path: join(out, 'cannon-feed.png') });
  }
  assert.deepEqual(errors, []);
  console.log(JSON.stringify({ result: 'One commission post through the Landmarks toolbar, plus the placed building inspector.', ...post }));
} finally {
  await browser.close();
}
