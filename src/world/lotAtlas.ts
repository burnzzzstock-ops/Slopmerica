// Print stock, wire cloth and roadside plants share one mip chain.
// Pixel origins are measured from the upper left of the canvas.
import * as THREE from 'three';
import { mulberry32 } from '../core/rng';

type Brush = CanvasRenderingContext2D;
export const ATLAS_SIZE = 1024;
export const WIRE = [0, 512, 512, 256] as const;

function print(ctx: Brush, index: number) {
  const [paper, ink, accent, label, title, tagline] = [
    ['#eee7cf', '#163c31', '#cf6c3a', 'NOW PRE-LEASING', 'THE WOODS', 'The last oak is in the brochure.'],
    ['#172e41', '#fff0db', '#ff8335', 'SLOP CANNON', 'LOST & FOUND', 'Have you checked the roof?'],
    ['#352d32', '#f7ebce', '#d3b574', 'PRIVATE RESIDENCES', 'THE RESERVE', 'Formerly a nature reserve.'],
    ['#f9d750', '#222d37', '#b34626', 'SLOP CANNON', 'ECONOMY LOT', 'Parking $5. Landing $80.'],
  ][index];
  ctx.save();
  ctx.translate(index % 2 * 512, (index >> 1) * 256);
  ctx.fillStyle = paper; ctx.fillRect(0, 0, 512, 256);
  ctx.fillStyle = accent; ctx.fillRect(0, 215, 512, 6);
  ctx.strokeStyle = ink; ctx.lineWidth = 2;
  ctx.strokeRect(11, 11, 490, 234);
  ctx.fillStyle = ink; ctx.textAlign = 'left';
  ctx.font = 'bold 22px Arial'; ctx.fillText(label, 30, 59);
  ctx.font = '900 60px Arial Black, Arial'; ctx.fillText(title, 26, 134, 451);
  ctx.font = 'bold 29px Arial'; ctx.fillText(tagline, 30, 186, 446);
  if (index % 2) {
    // A lost suitcase over the skyline.
    ctx.save();
    ctx.translate(441, 49); ctx.rotate(-.3);
    ctx.strokeStyle = accent; ctx.lineWidth = 4;
    ctx.strokeRect(-7, -17, 14, 8);
    ctx.fillStyle = accent; ctx.fillRect(-21, -10, 42, 26);
    ctx.fillStyle = ink;
    for (const x of [-12, 9]) ctx.fillRect(x, -10, 3, 26);
    ctx.restore();
    ctx.setLineDash([5, 6]); ctx.lineWidth = 3;
    ctx.beginPath(); ctx.moveTo(322, 69); ctx.quadraticCurveTo(361, 29, 409, 48); ctx.stroke();
    ctx.setLineDash([]);
  } else {
    for (let i = -1; i <= 1; i++) {
      const x = 432 + i * 22, y = 26 + Math.abs(i) * 12;
      ctx.fillStyle = i ? ink : accent;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x + 19, 68); ctx.lineTo(x - 19, 68); ctx.fill();
      ctx.fillRect(x - 2, 68, 4, 6);
    }
  }
  for (const x of [21, 491]) for (const y of [21, 235]) {
    ctx.fillStyle = '#5e5953'; ctx.beginPath(); ctx.arc(x, y, 4, 0, 2 * Math.PI); ctx.fill();
    ctx.fillStyle = '#b8bdbd'; ctx.fillRect(x - 2, y - 3, 4, 3);
  }
  ctx.restore();
}

// Two square notices share the unused half-row beside the wire. They read
// as a local amenity placard and a lost-property flyer from across a street.
function midwayNotices(c: Brush) {
  for (const wifi of [false, true]) {
    c.save();
    c.translate(wifi ? 768 : 512, 512);
    const ink = wifi ? '#fff7e1' : '#351f1b';
    c.fillStyle = wifi ? '#145784' : '#ffc65b';
    c.fillRect(0,0,256,256);
    c.strokeStyle = ink; c.lineWidth = 4; c.strokeRect(9,9,238,238);
    c.fillStyle = ink; c.textAlign = 'center';
    c.font = 'bold 21px Arial'; c.fillText('SLOP CANNON',128,40);
    if (wifi) {
      c.lineWidth = 10; c.lineCap = 'round';
      for (const r of [22,44,66]) {
        c.beginPath(); c.arc(128,126,r,-2.34,-.80); c.stroke();
      }
      c.beginPath(); c.arc(128,126,7,0,Math.PI*2); c.fill();
      c.font = '900 35px Arial Black, Arial'; c.fillText('FREE Wi-Fi',128,178,215);
      c.font = 'bold 23px Arial'; c.fillText('For 0.8 seconds.',128,219);
    } else {
      c.font = '900 42px Arial Black, Arial'; c.fillText('MISSING',128,86,215);
      c.save(); c.translate(130,127); c.rotate(-.19);
      c.fillStyle = '#a13c27'; c.beginPath();
      c.moveTo(-56,-21); c.lineTo(-33,-12); c.lineTo(-9,-27);
      c.lineTo(23,-4); c.quadraticCurveTo(61,-2,58,14); c.lineTo(-58,14); c.fill();
      c.fillStyle = '#fff1cf'; c.fillRect(-58,10,116,9);
      c.strokeStyle = '#fff1cf'; c.lineWidth = 4;
      for (let x=-4; x<24; x+=9) {
        c.beginPath(); c.moveTo(x,-21 + .68*x); c.lineTo(x-8,-10 + .68*x); c.stroke();
      }
      c.restore();
      c.font = '900 31px Arial Black, Arial'; c.fillText('LEFT SHOE',128,190,213);
      c.font = 'bold 20px Arial'; c.fillText('Reward: right shoe.',128,222,211);
    }
    for (const x of [21,235]) for (const y of [21,235]) {
      c.fillStyle = '#55585b'; c.beginPath(); c.arc(x,y,4,0,Math.PI*2); c.fill();
      c.fillStyle = '#deded4'; c.fillRect(x-2,y-3,4,3);
    }
    c.restore();
  }
}

function wire(ctx: Brush) {
  ctx.save();
  ctx.translate(0, WIRE[1]); ctx.beginPath(); ctx.rect(0, 0, WIRE[2], WIRE[3]); ctx.clip();
  for (const sign of [-1, 1]) {
    ctx.beginPath();
    for (let x = -256; x <= 768; x += 16) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x + sign * 256, 256);
    }
    ctx.strokeStyle = '#434445'; ctx.lineWidth = 2.15; ctx.stroke();
    ctx.strokeStyle = '#c0bdb3'; ctx.lineWidth = 1.15; ctx.stroke();
  }
  ctx.restore();
}

function tuft(ctx: Brush, kind: number) {
  const r = mulberry32(kind + 892);
  ctx.save();
  ctx.translate((kind % 4) * 256, 768);
  // Keep the foot tight so even the widest thickets have one root on a bank.
  for (let i = 0; i < 92; i++) {
    const u = r() * 2 - 1;
    const height = (55 + 188 * r()) * (1 - .52 * u * u);
    const x = 128 + u * 116, y = 252 - height, root = 128 + u * 17;
    const straw = kind === 1 || r() < .2;
    const green = kind === 2 ? '#7b944d' : '#a7a553';
    const g = ctx.createLinearGradient(0, 250, 0, y);
    g.addColorStop(0, '#343525'); g.addColorStop(.6, straw ? '#9b753e' : '#606c31');
    g.addColorStop(1, straw ? '#e3c482' : green);
    ctx.fillStyle = g; ctx.strokeStyle = g; ctx.lineWidth = 1.3;
    ctx.beginPath();
    ctx.moveTo(root - 2, 256); ctx.quadraticCurveTo(root + u * 26, y + 7, x, y);
    ctx.quadraticCurveTo(root + 5 + u * 26, y + 14, root + 2, 256); ctx.fill(); ctx.stroke();
    if (kind === 2 || kind === 3) {
      for (let j = 1; j <= 6; j++) {
        const f = j / 8, t = 1 - f;
        const bx = root + u * (52 * t * f + 99 * t * t), by = y + f * f * height + 14 * t * f;
        const side = j & 1 ? -1 : 1;
        ctx.beginPath(); ctx.ellipse(bx + side * 6, by - 5, 11, 3.9, -side * .63, 0, Math.PI * 2); ctx.fill();
      }
      if (kind === 3 && r() < .44) {
        ctx.fillStyle = r() < .4 ? '#ebaa34' : '#f3dc9e';
        ctx.beginPath(); ctx.ellipse(x, y, 5, 3.5, u, 0, Math.PI * 2); ctx.fill();
      }
    } else if (kind === 1 && r() < .46) {
      ctx.lineWidth = 3.6;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - u * 15, y - 7); ctx.stroke();
    }
  }
  ctx.restore();
}

export function makeLotAtlas() {
  const canvas = document.createElement('canvas');
  canvas.width = canvas.height = ATLAS_SIZE;
  const ctx = canvas.getContext('2d')!;
  wire(ctx);
  midwayNotices(ctx);
  for (let i = 0; i < 4; i++) { print(ctx, i); tuft(ctx, i); }
  const atlas = new THREE.CanvasTexture(canvas);
  atlas.colorSpace = THREE.SRGBColorSpace;
  atlas.anisotropy = 4;
  return atlas;
}
