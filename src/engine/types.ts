export type GameMode = 'daily' | 'endless' | 'dojo';

export type StyleRank = 'D' | 'C' | 'B' | 'A' | 'S' | 'SS' | 'SSS';

export type BeatRating = 'PERFECT' | 'GREAT' | 'OFF';

export type ChordKind = 'fifth' | 'minor' | 'sus4';

export type PedalId =
  | 'overdrive'
  | 'delay_echo'
  | 'reverb_nova'
  | 'octave_drop'
  | 'chorus_twin'
  | 'tremolo_dash'
  | 'fuzz_meteor'
  | 'compressor_aegis'
  | 'shimmer_hook';

export type CosmeticId =
  | 'founder_pass'
  | 'skin_solar'
  | 'skin_cobalt'
  | 'chime_celestial';

export interface PedalDefinition {
  id: PedalId;
  name: string;
  category: 'DRIVE' | 'TIME' | 'MOD' | 'DYNAMICS';
  color: string;
  shortLabel: string;
  description: string;
  synergyHint: string;
}

export interface Vec2 {
  x: number;
  y: number;
}

export interface Platform {
  id: string;
  x: number;
  y: number;
  w: number;
  h: number;
  kind: 'solid' | 'pass' | 'crumble';
  crumbleTimer: number; // 0 = intact, >0 = shaking, <0 = broken respawn countdown
  maxCrumble: number;
}

export interface AnchorPylon {
  id: string;
  x: number;
  y: number;
  kind: 'pylon' | 'bell';
  ringPulse: number;
}

export interface WindZone {
  x: number;
  y: number;
  w: number;
  h: number;
  forceY: number;
  active: boolean;
}

export interface StageDefinition {
  index: number;
  name: string;
  keyLabel: string;
  rootMidi: number;
  bpm: number;
  platforms: Platform[];
  anchors: AnchorPylon[];
  windZones: WindZone[];
  blast: {
    left: number;
    right: number;
    top: number;
    bottom: number;
  };
  spawn: Vec2;
  enemySpawns: Vec2[];
  isBossChamber: boolean;
}

export interface InputState {
  left: boolean;
  right: boolean;
  up: boolean;
  down: boolean;
  jump: boolean;
  jumpPressed: boolean;
  attackPressed: boolean;
  grapplePressed: boolean;
  bombPressed: boolean;
  shield: boolean;
  shieldPressed: boolean;
  chord1Pressed: boolean;
  chord2Pressed: boolean;
  chord3Pressed: boolean;
  aimX: number; // -1..1
  aimY: number; // -1..1
}

export type AttackKind = 'jab1' | 'jab2' | 'launcher' | 'up_air' | 'pogo_spike';

export interface ActiveHitbox {
  id: number;
  owner: 'player' | 'enemy' | 'echo';
  x: number;
  y: number;
  w: number;
  h: number;
  damage: number;
  baseKb: number;
  kbGrowth: number;
  angleDeg: number;
  isTipper: boolean;
  isMeteor: boolean;
  isOnBeat: boolean;
  beatRating: BeatRating;
  hitIds: Set<number>;
  life: number;
  maxLife: number;
  attackKind: AttackKind;
}

export interface GrappleState {
  active: boolean;
  phase: 'extending' | 'pulling_player' | 'pulling_enemy' | 'retracting';
  x: number;
  y: number;
  vx: number;
  vy: number;
  targetEnemyId: number | null;
  targetAnchorId: string | null;
  timer: number;
}

export interface FighterState {
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  facing: 1 | -1;
  grounded: boolean;
  coyoteFrames: number;
  jumpBufferFrames: number;
  jumpsRemaining: number;
  fastFalling: boolean;
  ledgeGrabCooldown: number;
  onLedge: boolean;
  ledgeSide: 1 | -1;
  ledgeTimer: number;

  // Combat & Smash state
  fracture: number;
  stocks: number;
  maxStocks: number;
  hitstun: number;
  invulnFrames: number;
  dodgeFrames: number;
  dodgeCooldown: number;
  shieldHp: number;
  shieldActive: boolean;
  shieldBrokenFrames: number;
  parryWindowFrames: number;
  parryStreak: number;

  // Attack state
  attackTimer: number;
  attackCooldown: number;
  attackKind: AttackKind | null;
  comboStep: number;
  comboResetTimer: number;
  strikeCount: number; // for Delay Echo every 3rd strike

  // Musical Resonance
  resonance: number; // 0..100 (33 per chord cast)
  grapple: GrappleState;
  bombCooldown: number;
  scarfTrail: Vec2[];
  squashX: number;
  squashY: number;
}

export type EnemyKind = 'imp' | 'knight' | 'archer' | 'golem' | 'boss';

export interface EnemyEntity {
  id: number;
  kind: EnemyKind;
  name: string;
  x: number;
  y: number;
  vx: number;
  vy: number;
  w: number;
  h: number;
  facing: 1 | -1;
  grounded: boolean;
  weight: number;
  fracture: number;
  hp: number; // used primarily for Boss & Armor
  maxHp: number;
  armor: number; // cracked by bombs/tippers
  hitstun: number;
  stunnedFrames: number; // Tempo Guard break!
  aiState: 'idle' | 'chase' | 'telegraph' | 'attack' | 'recover' | 'phase_shift';
  aiTimer: number;
  beatCooldown: number;
  flurryRemaining: number;
  bossPhase: 1 | 2;
  flashFrames: number;
}

export interface RuneBomb {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  fuseFrames: number;
  maxFuse: number;
  kicked: boolean;
  owner: 'player' | 'echo';
}

export interface Projectile {
  id: number;
  x: number;
  y: number;
  vx: number;
  vy: number;
  radius: number;
  damage: number;
  owner: 'enemy' | 'player';
  reflected: boolean;
  life: number;
  color: string;
}

export interface EchoAction {
  delayFrames: number;
  x: number;
  y: number;
  facing: 1 | -1;
  kind: 'slash' | 'bomb' | 'chorus_slash';
  damage: number;
  baseKb: number;
  kbGrowth: number;
  angleDeg: number;
  isMeteor: boolean;
}

export interface Particle {
  x: number;
  y: number;
  vx: number;
  vy: number;
  size: number;
  color: string;
  alpha: number;
  life: number;
  maxLife: number;
  kind: 'spark' | 'ring' | 'note' | 'smoke' | 'smear' | 'blast';
  angle?: number;
  radius?: number;
  maxRadius?: number;
  text?: string;
}

export interface FloatingCallout {
  x: number;
  y: number;
  vy: number;
  text: string;
  color: string;
  life: number;
  maxLife: number;
  scale: number;
}

export interface GhostFrame {
  t: number; // tick index (sampled every 6 ticks = 10Hz)
  x: number;
  y: number;
  f: 1 | -1;
  a: number; // 0 idle, 1 attack, 2 parry, 3 grapple
  c: number; // chamber index
}

export interface ChallengePayload {
  v: 1;
  seed: string;
  mode: GameMode;
  player: string;
  score: number;
  timeMs: number;
  beatPct: number;
  rank: StyleRank;
  frames: GhostFrame[];
}

export interface RunSummary {
  mode: GameMode;
  seed: string;
  victory: boolean;
  score: number;
  timeMs: number;
  chambersCleared: number;
  ringOuts: number;
  onBeatHits: number;
  totalHits: number;
  beatPct: number;
  perfectParries: number;
  maxRank: StyleRank;
  pedals: PedalId[];
  ghostFrames: GhostFrame[];
}

export interface LeaderboardEntry {
  id: string;
  player: string;
  mode: GameMode;
  seed: string;
  score: number;
  timeMs: number;
  chambersCleared: number;
  beatPct: number;
  rank: StyleRank;
  createdAt: number;
  isRival?: boolean;
  challengeCode?: string;
}

export interface UserSettings {
  volume: number; // 0..1
  audioOffsetMs: number; // -120..120
  shakeScale: number; // 0..1
  playerName: string;
  showGhost: boolean;
  muted: boolean;
}

export interface PlayerProfile {
  uid: string | null;
  email: string | null;
  displayName: string;
  photoURL: string | null;
  isCloudSignedIn: boolean;
  unlockedCosmetics: CosmeticId[];
  equippedSkin: 'default' | 'skin_solar' | 'skin_cobalt';
  equippedChime: 'default' | 'chime_celestial';
  founderPass: boolean;
}

export interface HudSnapshot {
  mode: GameMode;
  chamber: number;
  totalChambers: number;
  stageName: string;
  bpm: number;
  keyLabel: string;
  elapsedMs: number;
  score: number;
  fracture: number;
  stocks: number;
  maxStocks: number;
  shieldPct: number;
  resonance: number;
  styleRank: StyleRank;
  styleProgress: number;
  comboHits: number;
  beatStreak: number;
  pedals: PedalId[];
  chainMultiplier: number;
  bossActive: boolean;
  bossName: string;
  bossPhase: 1 | 2;
  bossHpPct: number;
  ghostActive: boolean;
  lastBeatFeedback: string;
  lastHitDebug: string;
  showHitboxes: boolean;
}
