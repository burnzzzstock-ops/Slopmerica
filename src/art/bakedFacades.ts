import dayUrl from './storefront/day.webp';
import nightUrl from './storefront/night.webp';
import gymDayUrl from './storefront/fitness-day.webp';
import gymNightUrl from './storefront/fitness-night.webp';
import leasingDayUrl from './bakes/leasing-day.webp';
import leasingNightUrl from './bakes/leasing-night.webp';
import hvacUrl from './bakes/hvac-deck.webp';
import ticketRoomUrl from './bakes/county-ticket-room.webp';
import broadleafUrl from './bakes/broadleaf.webp';

const urls = { day: dayUrl, night: nightUrl, gymDay: gymDayUrl, gymNight: gymNightUrl,
  lobbyDay: leasingDayUrl, lobbyNight: leasingNightUrl, hvac: hvacUrl, broadleaf: broadleafUrl, ticketRoom: ticketRoomUrl };
type Bake = keyof typeof urls;
const images: Partial<Record<Bake, HTMLImageElement>> = {};

/** Decode the atlas art once before the world is built. Each tile has a painted fallback. */
export async function loadBakedFacades() {
  await Promise.all((Object.keys(urls) as Bake[]).map(async (layer) => {
    const image = new Image();
    image.src = urls[layer];
    try {
      await image.decode();
      images[layer] = image;
    } catch {
      // A card that fails to decode leaves its existing painter active.
    }
  }));
}

export function broadleafSprays() { return images.broadleaf; }
export function ticketRoom() { return images.ticketRoom; }
export function leasingRoom(night: boolean) { return night ? images.lobbyNight : images.lobbyDay; }

/** The jambs hide portions of one continuous room across both four-metre bays. */
export function paintShopInterior(ctx: CanvasRenderingContext2D, x: number, emissive: boolean, fitness: boolean) {
  const image = fitness ? (emissive ? images.gymNight : images.gymDay) : (emissive ? images.night : images.day);
  if (!image) return;
  ctx.save();
  ctx.globalAlpha = emissive ? 0.93 : 0.76;
  ctx.drawImage(image, x + 14, 0, 228, 200, x + 14, 40, 228, 200);
  ctx.restore();
}

export function drawHvacDeck(ctx: CanvasRenderingContext2D, w: number, h: number): boolean {
  if (!images.hvac) return false;
  ctx.drawImage(images.hvac, 0, 0, w, h);
  return true;
}
