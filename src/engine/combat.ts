import type { BeatRating, StyleRank } from './types';

export interface KnockbackInput {
  targetFracture: number;
  damage: number;
  targetWeight: number;
  baseKb: number;
  kbGrowth: number;
  angleDeg: number;
  facing: 1 | -1;
  isTipper: boolean;
  isOnBeat: boolean;
  beatRating: BeatRating;
  chainKbMult: number;
  isMeteor?: boolean;
  meteorMult?: number;
  diX?: number; // -1..1 player/enemy DI
  diY?: number;
}

export interface KnockbackResult {
  vx: number;
  vy: number;
  magnitude: number;
  hitstunFrames: number;
  hitstopFrames: number;
  finalDamage: number;
}

/**
 * Super Smash Bros-inspired percentage knockback launch physics.
 * Returns instantaneous launch velocity (px/s), hitstun frames, and impact freeze-frames (hitstop).
 */
export function calculateKnockback(params: KnockbackInput): KnockbackResult {
  const beatMult =
    params.beatRating === 'PERFECT' ? 1.38 : params.beatRating === 'GREAT' ? 1.2 : 1.0;
  const tipperMult = params.isTipper ? 1.24 : 1.0;

  const finalDamage = Number((params.damage * beatMult * tipperMult).toFixed(1));
  const pct = params.targetFracture + finalDamage;

  // Classic Smash knockback curve adapted for crisp 1280x720 px/s velocity space
  const weightTerm = 200 / (params.targetWeight + 100);
  const rawUnits =
    ((pct / 10 + (pct * finalDamage) / 20) * weightTerm * 1.4 + 18) * params.kbGrowth +
    params.baseKb;

  const meteorScale = params.isMeteor ? (params.meteorMult ?? 1.0) : 1.0;
  const magnitude = Math.min(
    1850,
    rawUnits * 6.4 * beatMult * tipperMult * params.chainKbMult * meteorScale,
  );

  // Convert angle (0 = straight horizontal forward, 90 = straight up, -80 = meteor down)
  let rad = (params.angleDeg * Math.PI) / 180;
  if (params.diX || params.diY) {
    // Allow up to +/- 18 deg Directional Influence perpendicular to launch vector
    const diShift = (params.diY ?? 0) * -0.22 + (params.diX ?? 0) * params.facing * 0.14;
    rad += Math.max(-0.31, Math.min(0.31, diShift));
  }

  const vx = Math.cos(rad) * magnitude * params.facing;
  const vy = -Math.sin(rad) * magnitude;

  const hitstunFrames = Math.max(10, Math.min(68, Math.round(magnitude / 22)));
  const hitstopFrames = Math.max(
    3,
    Math.min(13, Math.round(magnitude / 135) + (params.isTipper ? 2 : 0) + (params.isOnBeat ? 2 : 0)),
  );

  return {
    vx,
    vy,
    magnitude,
    hitstunFrames,
    hitstopFrames,
    finalDamage,
  };
}

export const STYLE_RANKS: readonly StyleRank[] = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];

export function getStyleRankFromPoints(points: number): { rank: StyleRank; progress: number; multiplier: number } {
  const thresholds = [0, 100, 240, 420, 660, 960, 1320];
  let idx = 0;
  for (let i = thresholds.length - 1; i >= 0; i--) {
    if (points >= thresholds[i]) {
      idx = i;
      break;
    }
  }
  const currentMin = thresholds[idx];
  const nextMin = thresholds[idx + 1] ?? currentMin + 400;
  const progress = Math.max(0, Math.min(1, (points - currentMin) / (nextMin - currentMin)));
  const multipliers = [1.0, 1.15, 1.35, 1.6, 1.9, 2.25, 2.75];

  return {
    rank: STYLE_RANKS[idx],
    progress,
    multiplier: multipliers[idx],
  };
}
