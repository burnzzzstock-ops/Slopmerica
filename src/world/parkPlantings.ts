/** The four original Pocket Park tree positions and mature heights in lot space. */
export const PARK_PLANTINGS = [
  [-4.5, -4.5, 8], [4.8, -4.2, 7], [-4.2, 4.6, 7.5], [4.4, 4.8, 8.5],
] as const;

export interface ParkSite { x: number; y: number; z: number; yaw: number }

export function plantedTrees(site: ParkSite) {
  const cos = Math.cos(site.yaw), sin = Math.sin(site.yaw);
  return PARK_PLANTINGS.map(([x, z, height], i) => ({
    x: site.x + x * cos + z * sin, y: site.y, z: site.z - x * sin + z * cos,
    height, yaw: site.yaw + i * 2.39996, variant: i % 3,
  }));
}
