import { defTile, type Layer } from './atlas';
import { paintShopInterior } from './bakedFacades';
import { F, rngFor, textFit, speckle, rr, linesFit, type Ctx } from './draw';

function rect(c: Ctx, x: number, y: number, w: number, h: number, color: string | CanvasGradient) {
  c.fillStyle = color;
  c.fillRect(x, y, w, h);
}

// The light map is half size. Cover the glass behind each opaque frame there
// too, so a row of dark mullions survives when the shop lights come on.
function frame(c: Ctx, night: boolean, x: number, y: number, w: number, h: number) {
  rect(c, x, y, w, h, night ? '#000' : '#0e1317');
  if (night) return;
  rect(c, x + 1, y + 1, w - 2, h - 2, '#374144');
  if (h > w) rect(c, x + 1, y + 1, .9, h - 2, '#7b8785');
  else rect(c, x + 1, y + 1, w - 2, .9, '#849390');
}

/** Both the inset shop door and the freestanding centre entrance use the
 * same anodised frame, closer, hours, pull handle and brushed kick plate. */
function entry(c: Ctx, night: boolean) {
  for (const x of [0, 112]) frame(c, night, x, 0, 8, 240);
  frame(c, night, 0, 0, 120, 10);
  frame(c, night, 0, 211, 120, 29);
  frame(c, night, 86, 10, 26, 8);
  for (const y of [19, 120, 201]) rect(c, 113, y, 5, 12, night ? '#141816' : '#8e9993');
  rect(c, 8, 10, 104, 201, 'rgba(12,27,37,.18)');
  const text = night ? '#b9a17a' : '#f4f0db';
  rect(c, 28, 64, 64, 36, '#08191e');
  textFit(c, 'DAILY', 32, 68, 56, 11, { family: F.sans, weight: 900, spacing: .18, color: text });
  textFit(c, '7 AM – 11 PM', 32, 80, 56, 13, { family: F.block, color: text });
  for (const [i, col] of ['#a34a39', '#e9c45b', '#3c7382'].entries()) rect(c, 82 + i * 9, 199, 8, 6, night ? '#342821' : col);
  rect(c, 13, 95, 12, 43, '#191e22');
  rect(c, 13, 96, 12, 13, text);
  textFit(c, 'PULL', 13, 98, 12, 8, { family: F.block, color: '#181d1b' });
  rect(c, 18, 112, 6, 33, 'rgba(0,0,0,.56)');
  rect(c, 16, 110, 6, 32, night ? '#392f27' : '#8e999d');
  rect(c, 17, 111, 2, 29, night ? '#c4ae93' : '#c9cfc6');
  if (!night) {
    const metal = c.createLinearGradient(14, 217, 108, 224);
    metal.addColorStop(0, '#6a7678');
    metal.addColorStop(.42, '#aab5b5');
    metal.addColorStop(1, '#5f6b6c');
    rect(c, 8, 214, 104, 19, metal);
    for (const x of [10, 108]) for (const y of [216, 230]) rect(c, x, y, 2, 2, '#445154');
  }
}

function hungSign(c: Ctx, night: boolean, fitness: boolean) {
  const light = fitness ? '#92e7dd' : '#ff7050';
  for (const x of [39, 99]) rect(c, x, 43, 1.6, 20, night ? '#080807' : '#323739');
  rr(c, 27, 60, 84, 32, 9);
  c.fillStyle = '#0e191c';
  c.fill();
  rr(c, 30, 63, 78, 26, 7);
  c.lineWidth = 1.5;
  c.strokeStyle = night ? '#70c9ce' : '#7ca5ae';
  c.stroke();
  textFit(c, 'OPEN', 34, 65, 70, 21, { family: F.sans, weight: 800, spacing: .05, color: light, shadow: light, shadowBlur: night ? 3 : 2 });
}

function shopfront(c: Ctx, layer: Layer, fitness: boolean) {
  const night = layer === 'e';
  const rw = rngFor('storefront:w');
  for (let i = 0; i < 2; ++i) {
    const x = i * 256;
    const warm = rw.float() < .7 && !fitness;
    c.save();
    c.translate(x, 0);
    if (!night) {
      rect(c, 0, 0, 256, 256, '#999894');
      rect(c, 0, 0, 256, 34, '#c3bfb2');
      rect(c, 0, 34, 256, 4, '#575954');
      rect(c, 0, 35, 256, 1, '#b7b3a8');
      rect(c, 0, 244, 256, 12, '#7b7e78');
      rect(c, 0, 0, 1.5, 256, '#515755');
      rect(c, 2, 0, 1, 256, '#c1c2bb');
    }
    // Fallback shelves remain visible on systems that couldn't decode the room bake.
    const g = c.createLinearGradient(0, 40, 0, 240);
    g.addColorStop(0, night ? (warm ? '#d8b878' : '#b8c8e8') : '#75899a');
    g.addColorStop(1, night ? (warm ? '#4a3a22' : '#3a4458') : '#161d23');
    rect(c, 14, 40, 228, 200, g);
    if (!fitness) for (let k = 0; k < 3; ++k) rect(c, 20, 118 + k * 36, 216, 10, night ? '#362d29' : '#61594f');
    c.translate(-x, 0);
    paintShopInterior(c, x, night, fitness);
    c.translate(x, 0);
    const shade = c.createLinearGradient(0, 40, 0, 239);
    shade.addColorStop(0, 'rgba(3,12,16,.53)');
    shade.addColorStop(.21, 'rgba(5,17,25,.06)');
    shade.addColorStop(.72, 'rgba(6,20,31,.08)');
    shade.addColorStop(1, 'rgba(5,14,23,.46)');
    rect(c, 14, 40, 228, 200, shade);
    for (const xx of [10, 125, 239]) frame(c, night, xx, 38, 7, 205);
    frame(c, night, 10, 38, 236, 6);
    frame(c, night, 10, 96, 236, 5);
    frame(c, night, 10, 233, 236, 10);
    if (i === 0) {
      hungSign(c, night, fitness);
      c.save();
      c.translate(149, 96);
      c.scale(.6, .65);
      entry(c, night);
      c.restore();
      rect(c, 148, 252, 74, 4, night ? '#080806' : '#646c6a');
    } else if (!fitness) {
      // Keep the original sales cards in a clip hung from the transom.
      const posters = [['SALE'], ['WE BUY', 'GOLD'], ['NOW', 'HIRING'], ['LOTTO'], ['CASH', 'ONLY'], ['ATM', 'INSIDE']];
      const p = posters[Math.floor(rw.float()*posters.length)];
      const paper = ['#ffd675', '#f4efde', '#ff8c7e'][Math.floor(rw.float()*3)];
      for (const xx of [47, 91]) rect(c, xx, 43, 1.5, 12, night ? '#121311' : '#484842');
      rect(c, 40, 55, 58, 34, '#292e2d');
      rect(c, 42, 59, 54, 28, night ? '#977549' : paper);
      linesFit(c, p, 46, 61, 46, 24, { family: F.block, color:'#171f22'});
    }
    c.restore();
  }
  if (!night) speckle(c, 512, 256, rngFor('storefront'), 800, .11, .07, 1.5);
}

/** Coroplast sale signs made up like airport baggage labels. */
function promotion(c: Ctx, night: boolean, lost: boolean) {
  const paper = night ? '#ae9c7c' : '#f7efd7', ink = night ? '#0a0e10' : '#132328';
  const spot = lost ? (night ? '#88a337' : '#c6f432') : (night ? '#ba5829' : '#fa8c40');
  rect(c, 0, 0, 192, 240, ink);
  rect(c, 4, 4, 184, 232, paper);
  rect(c, 4, 4, 184, 39, spot);
  const line = (text: string, y: number, h: number, color: string, family: string = F.block) =>
    textFit(c, text, 18, y, 156, h, { family, color });
  line('SLOP CANNON', 8, 30, ink, F.sign);
  line(lost ? 'LOST & FOUND' : 'FIRST BAG', 50, 35, ink);
  rect(c, 10, 94, 172, 96, ink);
  line(lost ? 'BUY YOUR' : 'FLIES FREE', 99, 39, paper);
  line(lost ? 'STUFF BACK' : 'TO OHIO', 141, 39, spot);
  line(lost ? 'NO RECEIPT NEEDED' : 'REGARDLESS OF DESTINATION', 191, 17, ink);
  for (let x = 7; x < 186; x += 8) rect(c, x, 210, 4, 1, ink);
  for (let x = 35; x < 158; x += 4) rect(c, x, 215, (x * 3) % 7 < 2 ? 3 : 1.4, 15, ink);
  if (!night) speckle(c, 192, 240, rngFor('bag-tag'), 500, .09, .07, 1.5);
}

export function registerShopWindows() {
  for (const name of ['storefront', 'fitnessFront']) {
    // The weakest glass band adds grazing reflections without treating the shop as office suites.
    defTile(name, 512, 256, (c, _w, _h, L) => shopfront(c, L, name === 'fitnessFront'), { wrap: true, emissive: true, glass: 1 });
  }
  // These occasional decals fit on the satire sheet without reducing any existing sign's resolution.
  const decal = { sheet: 'sat', shrink: false, emissive: true } as const;
  defTile('storeEntry', 120, 240, (c, _w, _h, L) => {
    const night = L === 'e';
    rect(c, 0, 0, 120, 240, night ? '#4e4337' : '#384446');
    c.save();
    c.scale(1.4, 1.4);
    c.translate(-137, -64);
    paintShopInterior(c, 0, night, false);
    c.restore();
    entry(c, night);
  }, decal);
  for (const name of ['lostBaggage', 'ohioFare']) {
    defTile(name, 192, 240, (c, _w, _h, L) => promotion(c, L === 'e', name === 'lostBaggage'), decal);
  }
}
