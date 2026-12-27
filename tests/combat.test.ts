import { describe, expect, it } from 'vitest';
import type { SoundEngine } from '../src/audio/SoundEngine';
import { calculateKnockback, getStyleRankFromPoints } from '../src/engine/combat';
import { GameEngine } from '../src/engine/gameEngine';
import { computeSignalChainStats } from '../src/engine/pedals';
import { getDailyMusicalKey, getDailySetlistSeed } from '../src/engine/prng';
import { buildStage } from '../src/engine/stages';
import type { InputState } from '../src/engine/types';
import { decodeChallenge, encodeChallenge } from '../src/services/challengeCodec';

function makeSilentSound(): SoundEngine {
  return {
    unlock: () => {},
    setVolume: () => {},
    setMuted: () => {},
    isMuted: () => false,
    setAudioOffsetMs: () => {},
    setChimePack: () => {},
    setTempo: () => {},
    setStyleRank: () => {},
    onBeat: () => () => {},
    startTrack: () => {},
    stopTrack: () => {},
    pause: () => {},
    resume: () => {},
    getBeatClock: () => ({ bpm: 112, beatIndex: 0, beatPhase: 0, isPlaying: true }),
    judgeBeatTiming: () => ({ rating: 'PERFECT', deltaMs: 12 }),
    playSlash: () => {},
    playHitImpact: () => {},
    playParryChime: () => {},
    playGrapple: () => {},
    playBombExplode: () => {},
    playChordFinisher: () => {},
    playRingOut: () => {},
    playPedalStomp: () => {},
  } as unknown as SoundEngine;
}

const NEUTRAL_INPUT: InputState = {
  left: false,
  right: false,
  up: false,
  down: false,
  jump: false,
  jumpPressed: false,
  attackPressed: false,
  grapplePressed: false,
  bombPressed: false,
  shield: false,
  shieldPressed: false,
  chord1Pressed: false,
  chord2Pressed: false,
  chord3Pressed: false,
  aimX: 0,
  aimY: 0,
};

describe('SKYBRINK Smash-Zelda Combat Physics', () => {
  it('scales knockback strongly with Fracture % and target weight', () => {
    const lowPct = calculateKnockback({
      targetFracture: 10,
      damage: 14,
      targetWeight: 100,
      baseKb: 30,
      kbGrowth: 1.1,
      angleDeg: 40,
      facing: 1,
      isTipper: false,
      isOnBeat: false,
      beatRating: 'OFF',
      chainKbMult: 1,
    });

    const highPct = calculateKnockback({
      targetFracture: 120,
      damage: 14,
      targetWeight: 100,
      baseKb: 30,
      kbGrowth: 1.1,
      angleDeg: 40,
      facing: 1,
      isTipper: false,
      isOnBeat: false,
      beatRating: 'OFF',
      chainKbMult: 1,
    });

    const heavyGolem = calculateKnockback({
      targetFracture: 120,
      damage: 14,
      targetWeight: 168,
      baseKb: 30,
      kbGrowth: 1.1,
      angleDeg: 40,
      facing: 1,
      isTipper: false,
      isOnBeat: false,
      beatRating: 'OFF',
      chainKbMult: 1,
    });

    expect(highPct.magnitude).toBeGreaterThan(lowPct.magnitude * 1.8);
    expect(heavyGolem.magnitude).toBeLessThan(highPct.magnitude);
  });

  it('rewards On-Beat Resonance and Tipper sweet-spots with extra knockback and hitstop', () => {
    const offBeat = calculateKnockback({
      targetFracture: 60,
      damage: 12,
      targetWeight: 100,
      baseKb: 30,
      kbGrowth: 1.0,
      angleDeg: 35,
      facing: 1,
      isTipper: false,
      isOnBeat: false,
      beatRating: 'OFF',
      chainKbMult: 1,
    });

    const onBeatTipper = calculateKnockback({
      targetFracture: 60,
      damage: 12,
      targetWeight: 100,
      baseKb: 30,
      kbGrowth: 1.0,
      angleDeg: 35,
      facing: 1,
      isTipper: true,
      isOnBeat: true,
      beatRating: 'PERFECT',
      chainKbMult: 1,
    });

    expect(onBeatTipper.magnitude).toBeGreaterThan(offBeat.magnitude * 1.6);
    expect(onBeatTipper.hitstopFrames).toBeGreaterThan(offBeat.hitstopFrames);
  });

  it('computes style rank tiers cleanly from D to SSS', () => {
    expect(getStyleRankFromPoints(0).rank).toBe('D');
    expect(getStyleRankFromPoints(260).rank).toBe('B');
    expect(getStyleRankFromPoints(700).rank).toBe('S');
    expect(getStyleRankFromPoints(1400).rank).toBe('SSS');
  });
});

describe('Guitar Pedalboard Signal-Chain Order Synergies', () => {
  it('awards stronger harmonic chain multiplier for Dynamics -> Drive -> Mod -> Time order', () => {
    const classicOrder = computeSignalChainStats([
      'compressor_aegis',
      'overdrive',
      'chorus_twin',
      'delay_echo',
      'reverb_nova',
    ]);
    const reversedOrder = computeSignalChainStats([
      'reverb_nova',
      'delay_echo',
      'chorus_twin',
      'overdrive',
      'compressor_aegis',
    ]);

    expect(classicOrder.harmonicLinks).toBe(4);
    expect(reversedOrder.harmonicLinks).toBe(0);
    expect(classicOrder.multiplier).toBeGreaterThan(reversedOrder.multiplier);
    expect(classicOrder.delayPower).toBeGreaterThan(reversedOrder.delayPower);
  });
});

describe('Daily Setlist Determinism & Ghost Challenge Codec', () => {
  it('produces identical musical keys and stage layouts for the same UTC seed', () => {
    const seed = getDailySetlistSeed(new Date('2026-12-26T12:00:00Z'));
    expect(seed).toBe('SKY-20261226');
    expect(getDailyMusicalKey(seed)).toEqual(getDailyMusicalKey(seed));
    expect(buildStage('daily', 3, seed)).toEqual(buildStage('daily', 3, seed));
  });

  it('roundtrips compact ghost replay challenges cleanly', () => {
    const token = encodeChallenge({
      v: 1,
      seed: 'SKY-20261226',
      mode: 'daily',
      player: 'DavidSandy',
      score: 14250,
      timeMs: 132400,
      beatPct: 88,
      rank: 'SS',
      frames: [
        { t: 0, x: 430, y: 440, f: 1, a: 0, c: 1 },
        { t: 6, x: 465, y: 410, f: 1, a: 1, c: 1 },
        { t: 12, x: 510, y: 390, f: -1, a: 2, c: 1 },
      ],
    });

    const decoded = decodeChallenge(token);
    expect(decoded).not.toBeNull();
    expect(decoded?.player).toBe('DavidSandy');
    expect(decoded?.score).toBe(14250);
    expect(decoded?.frames.length).toBe(3);
  });
});

describe('60Hz GameEngine Simulation', () => {
  it('runs deterministic combat ticks, bomb tosses, slashes, and records ghost frames', () => {
    let lastHudScore = -1;
    const engine = new GameEngine(makeSilentSound(), {
      onPedalDraft: () => {},
      onRunComplete: () => {},
      onHudUpdate: (snap) => {
        lastHudScore = snap.score;
      },
    });

    engine.startRun('daily', 'SKY-20261226');
    expect(engine.running).toBe(true);
    expect(engine.enemies.length).toBeGreaterThan(0);

    // Run 30 frames with jump, slash, and bomb inputs
    for (let i = 0; i < 30; i++) {
      engine.step({
        ...NEUTRAL_INPUT,
        right: true,
        jumpPressed: i === 2,
        attackPressed: i === 8,
        bombPressed: i === 15,
      });
    }

    expect(engine.tick).toBe(30);
    expect(engine.bombs.length).toBeGreaterThanOrEqual(1);
    expect(engine.recordedGhost.length).toBeGreaterThan(0);
    expect(lastHudScore).toBeGreaterThanOrEqual(0);
  });
});
