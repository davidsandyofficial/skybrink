import type { PedalDefinition, PedalId } from './types';

export const PEDAL_CATALOG: readonly PedalDefinition[] = [
  {
    id: 'overdrive',
    name: 'Overdrive',
    category: 'DRIVE',
    color: '#f97316',
    shortLabel: 'OD-1',
    description: '+35% Fracture buildup on sword hits and ignites blade tippers with ember sparks.',
    synergyHint: 'Place before TIME pedals (Delay/Reverb) to carry extra knockback into echoes.',
  },
  {
    id: 'fuzz_meteor',
    name: 'Fuzz Meteor',
    category: 'DRIVE',
    color: '#ef4444',
    shortLabel: 'FUZZ',
    description: 'Down-air Fret Pogo hits gain +40% meteor slam velocity and wider spike sweet-spots.',
    synergyHint: 'Chains explosively into Octave Drop and Reverb Nova for off-stage KOs.',
  },
  {
    id: 'delay_echo',
    name: 'Delay Echo',
    category: 'TIME',
    color: '#5aaeff',
    shortLabel: 'DLY',
    description: 'Every 3rd sword strike and every Rune Bomb repeats as a phantom echo 1 beat later.',
    synergyHint: 'Place late in the chain to inherit upstream Drive & Mod resonance.',
  },
  {
    id: 'reverb_nova',
    name: 'Reverb Nova',
    category: 'TIME',
    color: '#38bdf8',
    shortLabel: 'RVB',
    description: 'Every Ring-Out detonates an inward acoustic shockwave that yanks nearby foes toward ledges.',
    synergyHint: 'Best placed last in your signal chain for maximum shockwave radius.',
  },
  {
    id: 'octave_drop',
    name: 'Octave Drop',
    category: 'MOD',
    color: '#eab308',
    shortLabel: 'OCT',
    description: 'Expands launcher & pogo hitboxes by +25% and adds heavy sub-bass hitstop on crits.',
    synergyHint: 'Pair after Overdrive to supercharge aerial juggles.',
  },
  {
    id: 'chorus_twin',
    name: 'Chorus Twin',
    category: 'MOD',
    color: '#34d399',
    shortLabel: 'CHR',
    description: 'Perfect Parries summon a phantom Chorus Twin that mirrors your next attack on beat.',
    synergyHint: 'Feeds massive bonus Resonance into downstream Delay/Reverb.',
  },
  {
    id: 'tremolo_dash',
    name: 'Tremolo Dash',
    category: 'MOD',
    color: '#f5b335',
    shortLabel: 'TRM',
    description: 'Dodge-rolls and air-dodges emit rhythmic lightning arcs that chip and interrupt foes.',
    synergyHint: 'Great mobility bridge between Dynamics and Time pedals.',
  },
  {
    id: 'compressor_aegis',
    name: 'Compressor Aegis',
    category: 'DYNAMICS',
    color: '#60a5fa',
    shortLabel: 'CMP',
    description: '+50% Aegis Shield durability, faster regen, and widens the Perfect Parry window by +3 frames.',
    synergyHint: 'Slot first in your chain (classic pedalboard order) for maximum chain bonus.',
  },
  {
    id: 'shimmer_hook',
    name: 'Shimmer Hook',
    category: 'DYNAMICS',
    color: '#ffd27a',
    shortLabel: 'SHM',
    description: 'Hookshot flies +35% faster, adds +16% Fracture on enemy latch, and grants +14 Resonance on zips.',
    synergyHint: 'Slot early in the chain to fuel fast Chord finishers.',
  },
] as const;

export const PEDAL_BY_ID: Record<PedalId, PedalDefinition> = Object.fromEntries(
  PEDAL_CATALOG.map((p) => [p.id, p]),
) as Record<PedalId, PedalDefinition>;

function getSignalStage(id: PedalId): number {
  if (id === 'delay_echo') return 3;
  if (id === 'reverb_nova') return 4;
  const cat = PEDAL_BY_ID[id].category;
  if (cat === 'DYNAMICS') return 0;
  if (cat === 'DRIVE') return 1;
  return 2;
}

export interface SignalChainStats {
  multiplier: number;
  harmonicLinks: number;
  damageMult: number;
  knockbackMult: number;
  meteorMult: number;
  hitboxScale: number;
  shieldRegenMult: number;
  parryBonusFrames: number;
  hookSpeedMult: number;
  hasDelayEcho: boolean;
  hasReverbNova: boolean;
  hasChorusTwin: boolean;
  hasTremoloDash: boolean;
  hasShimmerHook: boolean;
  delayPower: number;
  reverbRadius: number;
}

/**
 * Evaluates a player's ordered guitar pedalboard (up to 6 slots).
 * Classic guitarist signal flow (Dynamics -> Drive -> Mod -> Delay -> Reverb) awards
 * stronger harmonic links (+14% each) while any link grants +6%.
 */
export function computeSignalChainStats(board: readonly PedalId[]): SignalChainStats {
  const unique = board.slice(0, 6);
  let harmonicLinks = 0;
  let multiplier = 1.0;

  for (let i = 0; i < unique.length; i++) {
    if (i > 0) {
      if (getSignalStage(unique[i - 1]) <= getSignalStage(unique[i])) {
        harmonicLinks += 1;
        multiplier += 0.14;
      } else {
        multiplier += 0.06;
      }
    }
  }

  const has = (id: PedalId): boolean => unique.includes(id);
  const indexOf = (id: PedalId): number => unique.indexOf(id);

  // Upstream bonus: pedals placed later inherit strength from earlier slots
  const delayIdx = indexOf('delay_echo');
  const reverbIdx = indexOf('reverb_nova');

  return {
    multiplier: Number(multiplier.toFixed(2)),
    harmonicLinks,
    damageMult: (has('overdrive') ? 1.35 : 1.0) * (1 + (multiplier - 1) * 0.45),
    knockbackMult: (has('overdrive') ? 1.15 : 1.0) * (1 + (multiplier - 1) * 0.35),
    meteorMult: has('fuzz_meteor') ? 1.4 : 1.0,
    hitboxScale: has('octave_drop') ? 1.25 : 1.0,
    shieldRegenMult: has('compressor_aegis') ? 1.5 : 1.0,
    parryBonusFrames: has('compressor_aegis') ? 3 : 0,
    hookSpeedMult: has('shimmer_hook') ? 1.35 : 1.0,
    hasDelayEcho: has('delay_echo'),
    hasReverbNova: has('reverb_nova'),
    hasChorusTwin: has('chorus_twin'),
    hasTremoloDash: has('tremolo_dash'),
    hasShimmerHook: has('shimmer_hook'),
    delayPower: delayIdx >= 0 ? 0.65 + delayIdx * 0.12 : 0,
    reverbRadius: reverbIdx >= 0 ? 250 + reverbIdx * 38 : 0,
  };
}
