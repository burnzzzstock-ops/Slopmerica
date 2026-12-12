import { carriageHalf, RoadType } from './roadTypes';

interface Stripe {
  from: number;
  to: number;
  yellow: boolean;
  dashed: boolean;
}

/** Positions across the pavement, measured along the bend's section normal.
 * Only boundaries present on both approaches continue through the bend. */
export function bendStripes(a: RoadType, b: RoadType, aForward: boolean, bForward: boolean): Stripe[] {
  if (a.id === 'gravel' || b.id === 'gravel') return [];
  const stripes: Stripe[] = [];
  const stripe = (from: number, to: number, yellow: boolean, dashed = false) => stripes.push({ from, to, yellow, dashed });
  const isYellowEdge = (road: RoadType, forward: boolean, side: number) => !!road.oneWay && side === (forward ? -1 : 1);
  for (const side of [-1, 1]) {
    const yellow = isYellowEdge(a, aForward, side);
    if (yellow === isYellowEdge(b, bForward, side)) {
      stripe(side * (carriageHalf(a) - 0.3), side * (carriageHalf(b) - 0.3), yellow);
    }
  }
  if (!!a.oneWay !== !!b.oneWay || (a.oneWay && aForward !== bForward)) return stripes;
  const lanes = Math.min(a.lanesPerDir, b.lanesPerDir);
  if (a.oneWay) {
    for (let k = 1; k < lanes; k++) {
      stripe((aForward ? 1 : -1) * (k * a.laneW - carriageHalf(a)), (bForward ? 1 : -1) * (k * b.laneW - carriageHalf(b)), false, true);
    }
    return stripes;
  }
  const inner = (t: RoadType) => (t.centerTurn ? t.laneW / 2 : 0) + t.median / 2;
  const centerLine = (t: RoadType) => t.centerTurn ? t.laneW / 2 : t.median > 0 ? t.median / 2 + 0.3 : 0.15;
  for (const side of [-1, 1]) {
    stripe(side * centerLine(a), side * centerLine(b), true);
    if (a.centerTurn && b.centerTurn) stripe(side * (centerLine(a) - 0.35), side * (centerLine(b) - 0.35), true, true);
    for (let k = 1; k < lanes; k++) stripe(side * (inner(a) + k * a.laneW), side * (inner(b) + k * b.laneW), false, true);
  }
  return stripes;
}
