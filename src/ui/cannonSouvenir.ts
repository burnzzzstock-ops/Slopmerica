import type { Game } from '../game';
import type { Bld } from '../sim/buildings';
import { PhotoMode } from '../render/photo';

const WIDTH = 1440, HEIGHT = 1230, PHOTO_W = 1352, PHOTO_H = 700;

// The booth prints a snapshot. Turning the caption wheel never samples the
// simulation again, so a whole set has the same sky, traffic and serial number.
function issue(g: Game, b: Bld) {
  const day = Math.floor(g.sim.day), visitors = g.traffic.visitorsToday(b);
  const woods = Math.round(g.fields.naturePct() * 100);
  const captions = [
    ['I asked for a round trip.', 'They circled my house on a map.'],
    ['Dad said we could skip the gift shop.', 'It’s been three counties. I miss him.'],
    ['My wife got the house.', 'I got the air rights.'],
    ['My phone says I’m still at the park.', 'That’s where my pants are.'],
    ['I came here to find myself.', 'The county has a guy for that.'],
    ['The gift shop sells a pine candle.', 'It’s called “Before.”'],
    [visitors === 0 ? 'Zero visitors so far today.' : visitors === 1 ? 'One visitor so far today.' : visitors.toLocaleString() + ' visitors so far today.',
      visitors === 0 ? 'Even the waiver guy works from home.' : 'The exit survey is still in the mail.'],
    [woods + '% of our trees are still standing.', 'The rest are liability waivers.'],
    [g.weather.wet > 0.2 ? 'Admission includes a rain poncho.' : g.env.night > 0.5 ? 'We stayed for the lights.' : 'The view goes on for miles.',
      g.weather.wet > 0.2 ? 'Mine just landed in a different time zone.' : g.env.night > 0.5 ? 'Turns out those were our headlights.' : 'So does the walk back.'],
    ['Mom said to call when I got there.', 'Could somebody define “there”?'],
  ];
  return { city: g.cityName, day, serial: [b.id, day, visitors].map(v => String(v).padStart(4, '0')).join('-'), captions };
}

function expose(g: Game, b: Bld) {
  // An independent lens keeps the player's photo settings intact. Stay over
  // the frontage road instead of moving inside the building across the street.
  const p = new PhotoMode(g);
  const side = -2.7, front = b.hd + 11.5, high = 4.35;
  const sin = Math.sin(b.yaw), cos = Math.cos(b.yaw);
  const x = b.x + cos * side + sin * front, z = b.z - sin * side + cos * front;
  const y = Math.max(b.y + high, g.terrain.h(x, z) + 2.5);
  const run = Math.hypot(side, front - 5);
  p.enter();
  try {
    p.setPose(x, y, z, b.yaw + Math.atan2(side + .6, front - 5), Math.atan2(b.y + 4.45 - y, run));
    p.fov = 59;
    p.focusDistance = run;
    p.tilt = 0;
    // capture() copies WebGL pixels synchronously before PNG compression.
    return p.capture(false, { width: PHOTO_W, height: PHOTO_H });
  } finally { p.exit(); }
}

function printTicket(ctx: CanvasRenderingContext2D, plate: ImageBitmap, ticket: ReturnType<typeof issue>, index: number) {
  const ink = '#151811', paper = '#fff6d7', lime = '#dafe45', red = '#bf2d17';
  const rect = (color: string, x: number, y: number, w: number, h: number) => {
    ctx.fillStyle = color; ctx.fillRect(x, y, w, h);
  };
  const text = (str: string, color: string, font: string, x: number, y: number, width: number) => {
    ctx.font = font; ctx.fillStyle = color; ctx.fillText(str, x, y, width);
  };
  rect(paper, 0, 0, WIDTH, HEIGHT);
  rect(lime, 0, 0, WIDTH, 156);
  rect(ink, 0, 152, WIDTH, 6);
  text('SLOP CANNON', ink, '106px Bungee, Impact, sans-serif', 40, 118, 830);
  ctx.textAlign = 'right';
  text('Greetings from', red, '54px Yellowtail, cursive', 1380, 61, 460);
  text(ticket.city.toUpperCase(), ink, '53px Anton, Impact, sans-serif', 1392, 125, 475);
  ctx.textAlign = 'left';
  rect(ink, 39, 188, PHOTO_W + 10, PHOTO_H + 10);
  ctx.drawImage(plate, 44, 193);
  const [setup, punchline] = ticket.captions[index];
  text(setup, ink, '62px Anton, Impact, sans-serif', 45, 981, 1310);
  text(punchline, red, '72px Anton, Impact, sans-serif', 45, 1070, 1345);
  for (let x = 0; x < WIDTH; x += 27) rect(ink, x, 1110, 16, 3);
  rect(ink, 42, 1140, 256, 61);
  text('ADMIT ONE', paper, '38px Bungee, Impact, sans-serif', 54, 1186, 232);
  text('DAY ' + ticket.day + '   /   ' + ticket.serial, ink, 'bold 34px monospace', 324, 1182, 544);
  // Printed stub bars are decorative. No storage or tracking.
  let bar = 904;
  for (const digit of ticket.serial) {
    const bits = digit.charCodeAt(0);
    for (let bit = 0; bit < 4; bit++) {
      const w = bits & (1 << bit) ? 7 : 3;
      rect(ink, bar, 1140, w, 60); bar += w + 4;
    }
  }
}

export async function cannonSouvenir(g: Game, b: Bld) {
  if (g.photo.active || document.querySelector('.cannon-print') || b.state !== 'active' || g.linkProblem?.(b)) return;
  const modal = document.createElement('dialog');
  modal.className = 'cannon-print';
  modal.setAttribute('aria-label', 'Slop Cannon souvenir photo');
  modal.innerHTML = `<canvas width="${WIDTH}" height="${HEIGHT}" role="img"></canvas>
    <div class="print-controls">
      <button data-next disabled>Next joke</button>
      <button data-save disabled>Save PNG</button>
      <button data-close>Close</button>
    </div><span role="status">Developing photo…</span>`;
  const canvas = modal.querySelector('canvas')!;
  const status = modal.querySelector('span')!;
  const next = modal.querySelector<HTMLButtonElement>('[data-next]')!;
  const save = modal.querySelector<HTMLButtonElement>('[data-save]')!;
  const close = modal.querySelector<HTMLButtonElement>('[data-close]')!;
  let plate: ImageBitmap | undefined;
  modal.onkeydown = e => e.stopPropagation();
  modal.onclose = () => { plate?.close(); modal.remove(); };
  close.onclick = () => modal.close();
  document.body.appendChild(modal);
  try {
    modal.showModal();
    // Let the booth paint and return control to the game before the GPU
    // readback. Re-check the site in case the ticket window has closed.
    await new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
    if (!modal.open) return;
    if (g.photo.active || g.buildings.list.get(b.id) !== b || b.state !== 'active' || g.linkProblem?.(b)) {
      modal.close(); return;
    }
    const ticket = issue(g, b);
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas unavailable');
    const image = await createImageBitmap(await expose(g, b));
    if (!modal.open) { image.close(); return; }
    plate = image;
    let index = ticket.day % ticket.captions.length;
    const paint = () => {
      printTicket(ctx, image, ticket, index);
      canvas.setAttribute('aria-label', ticket.city + '. ' + ticket.captions[index].join(' '));
      status.textContent = 'Print ' + (index + 1) + ' of ' + ticket.captions.length;
    };
    paint();
    next.disabled = save.disabled = false;
    next.onclick = () => { index = (index + 1) % ticket.captions.length; paint(); };
    save.onclick = () => {
      const name = `Slop-Cannon-${ticket.serial}-${index + 1}.png`;
      canvas.toBlob(blob => {
        if (!blob) { status.textContent = 'Couldn’t save photo'; return; }
        const link = document.createElement('a');
        link.download = name; link.href = URL.createObjectURL(blob);
        link.click(); setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      }, 'image/png');
    };
  } catch (err) {
    plate?.close(); modal.remove(); throw err;
  }
}
