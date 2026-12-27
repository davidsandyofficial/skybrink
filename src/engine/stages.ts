import { getDailyMusicalKey, SeededRng } from './prng';
import type { AnchorPylon, GameMode, Platform, StageDefinition, WindZone } from './types';

function plat(
  id: string,
  x: number,
  y: number,
  w: number,
  h: number,
  kind: Platform['kind'] = 'solid',
): Platform {
  return {
    id,
    x,
    y,
    w,
    h,
    kind,
    crumbleTimer: 0,
    maxCrumble: 95,
  };
}

function anchor(id: string, x: number, y: number, kind: AnchorPylon['kind'] = 'pylon'): AnchorPylon {
  return { id, x, y, kind, ringPulse: 0 };
}

function wind(x: number, y: number, w: number, h: number, forceY = -980): WindZone {
  return { x, y, w, h, forceY, active: true };
}

const SHRINE_NAMES = [
  'Dawnstone Terrace',
  'Galebridge Sanctum',
  'Twin-Bell Spire',
  'Shattered Nave',
  'Zephyr Causeway',
  'Resonance Keep',
  'Crown of the Metronome',
];

const DEFAULT_BLAST = { left: -190, right: 1470, top: -240, bottom: 860 };

/**
 * Builds one of 7 distinct floating sky-shrine stages (or Dojo / Endless arena).
 * All coordinates live in a crisp 1280x720 virtual arena space.
 */
export function buildStage(mode: GameMode, chamberIndex: number, seed: string): StageDefinition {
  const musical = getDailyMusicalKey(seed);
  const rng = new SeededRng(`${seed}-stage-${chamberIndex}`);

  if (mode === 'dojo') {
    return {
      index: 1,
      name: 'Sandy Lab — Training Dojo',
      keyLabel: 'D min',
      rootMidi: 50,
      bpm: 112,
      platforms: [
        plat('main', 220, 520, 840, 48, 'solid'),
        plat('left_top', 270, 380, 200, 18, 'pass'),
        plat('right_top', 810, 380, 200, 18, 'pass'),
        plat('mid_high', 530, 275, 220, 18, 'pass'),
      ],
      anchors: [
        anchor('pylon_l', 150, 340, 'pylon'),
        anchor('pylon_r', 1130, 340, 'pylon'),
        anchor('bell_mid', 640, 175, 'bell'),
      ],
      windZones: [],
      blast: DEFAULT_BLAST,
      spawn: { x: 460, y: 440 },
      enemySpawns: [{ x: 820, y: 440 }],
      isBossChamber: false,
    };
  }

  const isBossChamber =
    (mode === 'daily' && chamberIndex === 7) || (mode === 'endless' && chamberIndex % 5 === 0);

  const bpm =
    mode === 'endless'
      ? Math.min(168, 104 + (chamberIndex - 1) * 4)
      : Math.min(148, musical.baseBpm + (chamberIndex - 1) * 4 + (isBossChamber ? 4 : 0));

  const templateIdx = isBossChamber ? 6 : (chamberIndex - 1) % 6;
  const name =
    mode === 'endless'
      ? `Wave ${chamberIndex} · ${SHRINE_NAMES[templateIdx]}`
      : SHRINE_NAMES[Math.min(chamberIndex - 1, SHRINE_NAMES.length - 1)];

  const rootShift = [0, 2, 5, 7, 3, 0, 0][templateIdx];
  const rootMidi = musical.rootMidi + rootShift;

  let platforms: Platform[] = [];
  let anchors: AnchorPylon[] = [];
  let windZones: WindZone[] = [];
  let enemySpawns = [
    { x: 350, y: 420 },
    { x: 930, y: 420 },
    { x: 640, y: 240 },
  ];

  switch (templateIdx) {
    case 0: // Classic Battlefield Sky-Shrine
      platforms = [
        plat('main', 250, 520, 780, 48, 'solid'),
        plat('p_l', 300, 385, 190, 18, 'pass'),
        plat('p_r', 790, 385, 190, 18, 'pass'),
        plat('p_top', 540, 270, 200, 18, 'pass'),
      ];
      anchors = [
        anchor('pyl_l', 155, 360, 'pylon'),
        anchor('pyl_r', 1125, 360, 'pylon'),
        anchor('bell_c', 640, 175, 'bell'),
      ];
      break;

    case 1: // Split Twin Islands + Crumbling Center Bridge
      platforms = [
        plat('isle_l', 190, 515, 340, 46, 'solid'),
        plat('isle_r', 750, 515, 340, 46, 'solid'),
        plat('bridge_c', 535, 515, 210, 22, 'crumble'),
        plat('high_l', 250, 365, 180, 18, 'pass'),
        plat('high_r', 850, 365, 180, 18, 'pass'),
      ];
      anchors = [
        anchor('bell_mid', 640, 330, 'bell'),
        anchor('pyl_l', 115, 350, 'pylon'),
        anchor('pyl_r', 1165, 350, 'pylon'),
      ];
      windZones = [wind(585, 360, 110, 280, -1080)];
      break;

    case 2: // Twin-Bell Spire (Aerial Pogo Playground)
      platforms = [
        plat('main', 320, 540, 640, 46, 'solid'),
        plat('wing_l', 165, 420, 155, 18, 'pass'),
        plat('wing_r', 960, 420, 155, 18, 'pass'),
        plat('crown', 515, 305, 250, 18, 'pass'),
      ];
      anchors = [
        anchor('bell_l', 360, 250, 'bell'),
        anchor('bell_r', 920, 250, 'bell'),
        anchor('pyl_top', 640, 165, 'pylon'),
      ];
      break;

    case 3: // Shattered Nave (Narrow Center + Crumble Wings)
      platforms = [
        plat('core', 410, 520, 460, 48, 'solid'),
        plat('crum_l', 215, 460, 165, 22, 'crumble'),
        plat('crum_r', 900, 460, 165, 22, 'crumble'),
        plat('arch_l', 340, 335, 175, 18, 'pass'),
        plat('arch_r', 765, 335, 175, 18, 'pass'),
      ];
      anchors = [
        anchor('pyl_l', 145, 315, 'pylon'),
        anchor('pyl_r', 1135, 315, 'pylon'),
        anchor('bell_c', 640, 215, 'bell'),
      ];
      break;

    case 4: // Zephyr Causeway (Dual Updrafts)
      platforms = [
        plat('main', 280, 530, 720, 46, 'solid'),
        plat('mid_c', 520, 385, 240, 18, 'pass'),
        plat('sky_l', 210, 275, 175, 18, 'pass'),
        plat('sky_r', 895, 275, 175, 18, 'pass'),
      ];
      anchors = [
        anchor('bell_l', 415, 260, 'bell'),
        anchor('bell_r', 865, 260, 'bell'),
      ];
      windZones = [
        wind(125, 240, 80, 360, -1120),
        wind(1075, 240, 80, 360, -1120),
      ];
      break;

    case 5: // Resonance Keep (Compact Gauntlet)
      platforms = [
        plat('main', 300, 525, 680, 48, 'solid'),
        plat('step_l', 240, 395, 175, 18, 'pass'),
        plat('step_r', 865, 395, 175, 18, 'pass'),
        plat('bridge_hi', 485, 290, 310, 20, 'crumble'),
      ];
      anchors = [
        anchor('pyl_l', 150, 345, 'pylon'),
        anchor('pyl_r', 1130, 345, 'pylon'),
        anchor('bell_hi', 640, 175, 'bell'),
      ];
      break;

    default: // Chamber 7 / Boss Arena — Crown of the Metronome
      platforms = [
        plat('boss_main', 200, 540, 880, 52, 'solid'),
        plat('boss_l', 240, 390, 210, 18, 'pass'),
        plat('boss_r', 830, 390, 210, 18, 'pass'),
        plat('boss_mid', 540, 285, 200, 18, 'pass'),
      ];
      anchors = [
        anchor('pyl_l', 125, 340, 'pylon'),
        anchor('pyl_r', 1155, 340, 'pylon'),
        anchor('bell_l', 450, 220, 'bell'),
        anchor('bell_r', 830, 220, 'bell'),
      ];
      enemySpawns = [{ x: 640, y: 230 }];
      break;
  }

  // Slight deterministic spawn variation for non-boss rooms
  if (!isBossChamber) {
    enemySpawns = [
      { x: 320 + rng.range(-30, 30), y: 410 },
      { x: 960 + rng.range(-30, 30), y: 410 },
      { x: 640 + rng.range(-70, 70), y: 230 },
      { x: 480 + rng.range(-40, 40), y: 310 },
    ];
  }

  return {
    index: chamberIndex,
    name,
    keyLabel: musical.label,
    rootMidi,
    bpm,
    platforms,
    anchors,
    windZones,
    blast: DEFAULT_BLAST,
    spawn: { x: 430, y: 430 },
    enemySpawns,
    isBossChamber,
  };
}
