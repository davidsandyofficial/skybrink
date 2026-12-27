import type { SoundEngine } from '../audio/SoundEngine';
import { calculateKnockback, getStyleRankFromPoints, STYLE_RANKS } from './combat';
import { computeSignalChainStats, PEDAL_CATALOG, type SignalChainStats } from './pedals';
import { SeededRng } from './prng';
import { buildStage } from './stages';
import type {
  ActiveHitbox,
  AttackKind,
  ChallengePayload,
  ChordKind,
  EchoAction,
  EnemyEntity,
  EnemyKind,
  FighterState,
  FloatingCallout,
  GameMode,
  GhostFrame,
  HudSnapshot,
  InputState,
  Particle,
  PedalDefinition,
  PedalId,
  Projectile,
  RuneBomb,
  RunSummary,
  StageDefinition,
  StyleRank,
} from './types';

export const ARENA_WIDTH = 1280;
export const ARENA_HEIGHT = 720;
export const FIXED_DT = 1 / 60;

const GRAVITY = 1720;
const MAX_FALL_SPEED = 920;
const FAST_FALL_SPEED = 1180;
const RUN_ACCEL = 3200;
const AIR_ACCEL = 2150;
const MAX_RUN_SPEED = 410;
const JUMP_VELOCITY = -675;
const DOUBLE_JUMP_VELOCITY = -615;

export interface EngineCallbacks {
  onPedalDraft: (choices: PedalDefinition[], nextChamber: number) => void;
  onRunComplete: (summary: RunSummary) => void;
  onHudUpdate: (snapshot: HudSnapshot) => void;
}

export class GameEngine {
  public mode: GameMode = 'daily';
  public seed = 'SKY-DEMO';
  public stage: StageDefinition;
  public player: FighterState;
  public enemies: EnemyEntity[] = [];
  public hitboxes: ActiveHitbox[] = [];
  public bombs: RuneBomb[] = [];
  public projectiles: Projectile[] = [];
  public echoes: EchoAction[] = [];
  public particles: Particle[] = [];
  public callouts: FloatingCallout[] = [];

  public pedals: PedalId[] = [];
  public chainStats: SignalChainStats = computeSignalChainStats([]);
  public chamber = 1;
  public totalChambers = 7;
  public running = false;
  public paused = false;
  public awaitingDraft = false;
  public attractMode = true;

  public tick = 0;
  public elapsedMs = 0;
  public score = 0;
  public ringOuts = 0;
  public onBeatHits = 0;
  public totalHits = 0;
  public perfectParries = 0;
  public stylePoints = 0;
  public styleRank: StyleRank = 'D';
  public maxRank: StyleRank = 'D';
  public comboHits = 0;
  public comboDecayTimer = 0;
  public beatStreak = 0;

  public hitstopFrames = 0;
  public slowMoFrames = 0;
  public screenShake = 0;
  public shakeScale = 0.85;
  public beatPulse = 0;
  public showHitboxes = false;
  public lastBeatFeedback = '';
  public lastBeatFeedbackTimer = 0;
  public lastHitDebug = 'LAST HIT: —';

  // Camera spring
  public camX = ARENA_WIDTH / 2;
  public camY = ARENA_HEIGHT / 2;
  public camZoom = 1;

  // Ghost Recording & Playback
  public recordedGhost: GhostFrame[] = [];
  public rivalGhost: GhostFrame[] = [];
  public currentGhostPose: GhostFrame | null = null;
  public showGhost = true;
  public reviveUsed = false;

  // Cosmetic skin state
  public equippedSkin: 'default' | 'skin_solar' | 'skin_cobalt' = 'default';

  private nextEntityId = 1;
  private chamberClearDelay = 0;
  private chorusTwinReady = false;
  private hudTickCounter = 0;

  constructor(
    private sound: SoundEngine,
    private callbacks: EngineCallbacks,
  ) {
    this.stage = buildStage('daily', 1, 'SKY-ATTRACT');
    this.player = this.createPlayer(this.stage.spawn.x, this.stage.spawn.y);
    this.sound.onBeat(() => this.onAudioBeat());
  }

  private createPlayer(x: number, y: number): FighterState {
    const scarf: Array<{ x: number; y: number }> = [];
    for (let i = 0; i < 6; i++) scarf.push({ x, y });
    return {
      x,
      y,
      vx: 0,
      vy: 0,
      w: 34,
      h: 54,
      facing: 1,
      grounded: false,
      coyoteFrames: 0,
      jumpBufferFrames: 0,
      jumpsRemaining: 2,
      fastFalling: false,
      ledgeGrabCooldown: 0,
      onLedge: false,
      ledgeSide: 1,
      ledgeTimer: 0,
      fracture: 0,
      stocks: 3,
      maxStocks: 3,
      hitstun: 0,
      invulnFrames: 45,
      dodgeFrames: 0,
      dodgeCooldown: 0,
      shieldHp: 100,
      shieldActive: false,
      shieldBrokenFrames: 0,
      parryWindowFrames: 0,
      parryStreak: 0,
      attackTimer: 0,
      attackCooldown: 0,
      attackKind: null,
      comboStep: 0,
      comboResetTimer: 0,
      strikeCount: 0,
      resonance: 34, // Start with 1 Chord bar ready!
      grapple: {
        active: false,
        phase: 'extending',
        x,
        y,
        vx: 0,
        vy: 0,
        targetEnemyId: null,
        targetAnchorId: null,
        timer: 0,
      },
      bombCooldown: 0,
      scarfTrail: scarf,
      squashX: 1,
      squashY: 1,
    };
  }

  startRun(mode: GameMode, seed: string, challengeGhost?: ChallengePayload | null): void {
    this.attractMode = false;
    this.mode = mode;
    this.seed = seed;
    this.chamber = 1;
    this.totalChambers = mode === 'daily' ? 7 : mode === 'endless' ? 99 : 1;
    this.pedals = [];
    this.chainStats = computeSignalChainStats([]);
    this.tick = 0;
    this.elapsedMs = 0;
    this.score = 0;
    this.ringOuts = 0;
    this.onBeatHits = 0;
    this.totalHits = 0;
    this.perfectParries = 0;
    this.stylePoints = 0;
    this.styleRank = 'D';
    this.maxRank = 'D';
    this.comboHits = 0;
    this.beatStreak = 0;
    this.hitstopFrames = 0;
    this.slowMoFrames = 0;
    this.screenShake = 0;
    this.chamberClearDelay = 0;
    this.awaitingDraft = false;
    this.paused = false;
    this.running = true;
    this.reviveUsed = false;
    this.chorusTwinReady = false;
    this.showHitboxes = mode === 'dojo';

    this.recordedGhost = [];
    this.rivalGhost = challengeGhost ? challengeGhost.frames : [];
    this.currentGhostPose = null;

    this.loadChamber(1, true);
    this.sound.setStyleRank('D');
    this.sound.startTrack(this.stage.bpm, this.stage.rootMidi);
    this.emitHud();
  }

  stopToAttract(): void {
    this.running = false;
    this.paused = false;
    this.awaitingDraft = false;
    this.attractMode = true;
    this.sound.stopTrack();
    this.stage = buildStage('daily', 1, 'SKY-ATTRACT');
    this.player = this.createPlayer(this.stage.spawn.x, this.stage.spawn.y);
    this.enemies = [];
    this.hitboxes = [];
    this.bombs = [];
    this.projectiles = [];
    this.echoes = [];
    this.particles = [];
    this.callouts = [];
  }

  reviveEndless(): void {
    if (this.mode !== 'endless' || this.reviveUsed) return;
    this.reviveUsed = true;
    this.player.stocks = 1;
    this.player.fracture = 0;
    this.player.x = this.stage.spawn.x;
    this.player.y = this.stage.spawn.y - 60;
    this.player.vx = 0;
    this.player.vy = 0;
    this.player.invulnFrames = 120;
    this.running = true;
    this.paused = false;
    this.sound.resume();
    this.spawnCallout(this.player.x, this.player.y - 40, 'ENCORE REVIVE!', '#ffd27a', 1.35);
    this.emitHud();
  }

  loadChamber(chamberNum: number, resetStocks: boolean): void {
    this.chamber = chamberNum;
    this.stage = buildStage(this.mode, chamberNum, this.seed);
    this.hitboxes = [];
    this.bombs = [];
    this.projectiles = [];
    this.echoes = [];
    this.enemies = [];
    this.chamberClearDelay = 0;

    const prevStocks = resetStocks ? (this.mode === 'dojo' ? 99 : 3) : this.player.stocks;
    const prevFracture = resetStocks ? 0 : Math.max(0, Math.round(this.player.fracture * 0.6));
    const prevResonance = resetStocks ? 34 : Math.max(34, this.player.resonance);

    this.player = this.createPlayer(this.stage.spawn.x, this.stage.spawn.y);
    this.player.stocks = prevStocks;
    this.player.maxStocks = this.mode === 'dojo' ? 99 : 3;
    this.player.fracture = prevFracture;
    this.player.resonance = prevResonance;

    this.spawnChamberWave();
    this.sound.setTempo(this.stage.bpm, this.stage.rootMidi);
    this.spawnCallout(ARENA_WIDTH / 2, 220, this.stage.name.toUpperCase(), '#ffd27a', 1.25);
  }

  private spawnChamberWave(): void {
    if (this.mode === 'dojo') {
      this.spawnEnemy('knight', 840, 440);
      return;
    }

    if (this.stage.isBossChamber) {
      this.spawnEnemy('boss', 640, 210);
      return;
    }

    const waveRng = new SeededRng(`${this.seed}-wave-${this.chamber}`);
    const count = Math.min(5, 2 + Math.floor((this.chamber + 1) / 2));
    const pool: EnemyKind[] =
      this.chamber === 1
        ? ['imp', 'knight']
        : this.chamber === 2
          ? ['imp', 'knight', 'archer']
          : ['imp', 'knight', 'archer', 'golem'];

    for (let i = 0; i < count; i++) {
      const sp = this.stage.enemySpawns[i % this.stage.enemySpawns.length];
      const kind = i === 0 && this.chamber >= 3 ? 'golem' : waveRng.pick(pool);
      this.spawnEnemy(kind, sp.x + (i - 1) * 32, sp.y - 30);
    }
  }

  spawnEnemy(kind: EnemyKind, x: number, y: number): EnemyEntity {
    const id = this.nextEntityId++;
    const specs: Record<
      EnemyKind,
      { name: string; w: number; h: number; weight: number; hp: number; armor: number }
    > = {
      imp: { name: 'Staccato Imp', w: 30, h: 36, weight: 78, hp: 100, armor: 0 },
      knight: { name: 'Sentinel Knight', w: 38, h: 56, weight: 108, hp: 100, armor: 0 },
      archer: { name: 'Resonance Archer', w: 32, h: 48, weight: 90, hp: 100, armor: 0 },
      golem: { name: 'Bass Golem', w: 52, h: 66, weight: 168, hp: 100, armor: 3 },
      boss: {
        name: 'Metronome Colossus',
        w: 96,
        h: 108,
        weight: 210,
        hp: 420 + this.chamber * 25,
        armor: 0,
      },
    };
    const s = specs[kind];
    const entity: EnemyEntity = {
      id,
      kind,
      name: s.name,
      x,
      y,
      vx: 0,
      vy: 0,
      w: s.w,
      h: s.h,
      facing: x > this.player.x ? -1 : 1,
      grounded: false,
      weight: s.weight,
      fracture: 0,
      hp: s.hp,
      maxHp: s.hp,
      armor: s.armor,
      hitstun: 0,
      stunnedFrames: 0,
      aiState: 'chase',
      aiTimer: 45 + (id % 3) * 18,
      beatCooldown: 2,
      flurryRemaining: 0,
      bossPhase: 1,
      flashFrames: 0,
    };
    this.enemies.push(entity);
    return entity;
  }

  selectPedal(pedalId: PedalId): void {
    if (!this.awaitingDraft) return;
    if (this.pedals.length < 6 && !this.pedals.includes(pedalId)) {
      this.pedals.push(pedalId);
      this.chainStats = computeSignalChainStats(this.pedals);
      this.sound.playPedalStomp();
    }
    this.awaitingDraft = false;
    this.loadChamber(this.chamber + 1, false);
    this.emitHud();
  }

  swapPedals(idxA: number, idxB: number): void {
    if (
      idxA < 0 ||
      idxB < 0 ||
      idxA >= this.pedals.length ||
      idxB >= this.pedals.length ||
      idxA === idxB
    ) {
      return;
    }
    const tmp = this.pedals[idxA];
    this.pedals[idxA] = this.pedals[idxB];
    this.pedals[idxB] = tmp;
    this.chainStats = computeSignalChainStats(this.pedals);
    this.sound.playPedalStomp();
    this.emitHud();
  }

  rollPedalChoices(salt = 0): PedalDefinition[] {
    const draftRng = new SeededRng(`${this.seed}-draft-${this.chamber}-${salt}`);
    const unowned = PEDAL_CATALOG.filter((p) => !this.pedals.includes(p.id));
    const pool = unowned.length >= 3 ? unowned : [...PEDAL_CATALOG];
    return draftRng.shuffle(pool).slice(0, 3);
  }

  toggleDojoHitboxes(): boolean {
    this.showHitboxes = !this.showHitboxes;
    this.emitHud();
    return this.showHitboxes;
  }

  resetDojoState(): void {
    this.player.fracture = 0;
    this.player.resonance = 100;
    for (const e of this.enemies) {
      e.fracture = 0;
      e.armor = e.kind === 'golem' ? 3 : 0;
    }
    this.emitHud();
  }

  private onAudioBeat(): void {
    this.beatPulse = 1.0;
    // Sync shrine bells gently on downbeat
    for (const a of this.stage.anchors) {
      if (a.kind === 'bell') a.ringPulse = Math.max(a.ringPulse, 0.35);
    }
  }

  /**
   * Advances simulation by 1 fixed 60Hz tick.
   */
  step(input: InputState): void {
    this.beatPulse = Math.max(0, this.beatPulse - 0.055);

    if (this.attractMode) {
      this.stepAttractMode();
      return;
    }
    if (!this.running || this.paused || this.awaitingDraft) {
      this.updateParticles(FIXED_DT);
      return;
    }

    this.tick += 1;
    this.elapsedMs += FIXED_DT * 1000;

    if (this.lastBeatFeedbackTimer > 0) {
      this.lastBeatFeedbackTimer -= 1;
      if (this.lastBeatFeedbackTimer === 0) this.lastBeatFeedback = '';
    }

    // Hitstop dramatic impact freeze
    if (this.hitstopFrames > 0) {
      this.hitstopFrames -= 1;
      this.screenShake *= 0.88;
      this.updateParticles(FIXED_DT * 0.35);
      return;
    }

    const enemyDtScale = this.slowMoFrames > 0 ? 0.34 : 1.0;
    if (this.slowMoFrames > 0) this.slowMoFrames -= 1;

    this.updatePlatforms();
    this.updatePlayer(input);
    this.updateGrapple();
    this.updateEchoes();
    this.updateBombs(FIXED_DT * enemyDtScale);
    this.updateProjectiles(FIXED_DT * enemyDtScale);
    this.updateEnemies(FIXED_DT * enemyDtScale);
    this.resolveHitboxes();
    this.updateStyleDecay();
    this.updateParticles(FIXED_DT);
    this.updateCallouts(FIXED_DT);
    this.updateCamera();
    this.updateGhost();
    this.checkChamberClear();

    this.hudTickCounter += 1;
    if (this.hudTickCounter >= 3) {
      this.hudTickCounter = 0;
      this.emitHud();
    }
  }

  private stepAttractMode(): void {
    this.tick += 1;
    // Gentle ambient idle animation on the title background
    const main = this.stage.platforms[0];
    this.player.x = main.x + main.w * 0.5 + Math.sin(this.tick * 0.015) * 40;
    this.player.y = main.y - this.player.h;
    this.player.facing = Math.cos(this.tick * 0.015) >= 0 ? 1 : -1;
    this.player.grounded = true;
    this.updateScarf();
    if (this.tick % 24 === 0) {
      this.particles.push({
        x: Math.random() * ARENA_WIDTH,
        y: ARENA_HEIGHT + 10,
        vx: (Math.random() - 0.5) * 20,
        vy: -30 - Math.random() * 40,
        size: 2 + Math.random() * 2.5,
        color: Math.random() > 0.4 ? '#ffd27a' : '#5aaeff',
        alpha: 0.75,
        life: 160,
        maxLife: 160,
        kind: 'spark',
      });
    }
    this.updateParticles(FIXED_DT);
  }

  private updatePlatforms(): void {
    for (const p of this.stage.platforms) {
      if (p.kind !== 'crumble') continue;
      if (p.crumbleTimer > 0) {
        p.crumbleTimer -= 1;
        if (p.crumbleTimer === 0) {
          p.crumbleTimer = -280; // Collapsed for ~4.6s
          this.spawnBurst(p.x + p.w / 2, p.y + 8, '#cbd8ee', 14);
        }
      } else if (p.crumbleTimer < 0) {
        p.crumbleTimer += 1;
      }
    }
    for (const a of this.stage.anchors) {
      a.ringPulse = Math.max(0, a.ringPulse - 0.035);
    }
  }

  private updatePlayer(input: InputState): void {
    const p = this.player;
    p.squashX += (1 - p.squashX) * 0.22;
    p.squashY += (1 - p.squashY) * 0.22;

    if (p.invulnFrames > 0) p.invulnFrames -= 1;
    if (p.dodgeCooldown > 0) p.dodgeCooldown -= 1;
    if (p.attackCooldown > 0) p.attackCooldown -= 1;
    if (p.attackTimer > 0) p.attackTimer -= 1;
    if (p.bombCooldown > 0) p.bombCooldown -= 1;
    if (p.ledgeGrabCooldown > 0) p.ledgeGrabCooldown -= 1;
    if (p.parryWindowFrames > 0) p.parryWindowFrames -= 1;
    if (p.comboResetTimer > 0) {
      p.comboResetTimer -= 1;
      if (p.comboResetTimer === 0) p.comboStep = 0;
    }

    // Input buffering for Jump
    if (input.jumpPressed) p.jumpBufferFrames = 7;
    else if (p.jumpBufferFrames > 0) p.jumpBufferFrames -= 1;

    // Ledge hang handling
    if (p.onLedge) {
      p.ledgeTimer += 1;
      p.vx = 0;
      p.vy = 0;
      p.jumpsRemaining = 2;
      if (input.jumpPressed || input.up || p.ledgeTimer > 85) {
        p.onLedge = false;
        p.ledgeGrabCooldown = 24;
        p.vy = JUMP_VELOCITY * 0.92;
        p.vx = p.ledgeSide * 210;
        p.invulnFrames = Math.max(p.invulnFrames, 14);
        p.squashX = 0.82;
        p.squashY = 1.24;
      } else if (input.down) {
        p.onLedge = false;
        p.ledgeGrabCooldown = 24;
      }
      this.updateScarf();
      return;
    }

    // Shield broken dizzy state
    if (p.shieldBrokenFrames > 0) {
      p.shieldBrokenFrames -= 1;
      p.shieldActive = false;
      p.vx *= 0.88;
      p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * FIXED_DT);
      this.moveWithPlatforms(p, false);
      this.updateScarf();
      return;
    }

    // Hitstun with Smash Directional Influence
    if (p.hitstun > 0) {
      p.hitstun -= 1;
      p.shieldActive = false;
      if (input.left) p.vx -= 220 * FIXED_DT;
      if (input.right) p.vx += 220 * FIXED_DT;
      p.vy = Math.min(MAX_FALL_SPEED, p.vy + GRAVITY * 0.85 * FIXED_DT);
      p.vx *= 0.985;
      this.moveWithPlatforms(p, false);
      this.checkPlayerBlastZone();
      this.updateScarf();
      return;
    }

    // Dodge roll / Air dodge i-frames
    if (p.dodgeFrames > 0) {
      p.dodgeFrames -= 1;
      p.vx *= 0.93;
      p.vy *= 0.9;
      this.moveWithPlatforms(p, false);
      this.checkPlayerBlastZone();
      this.updateScarf();
      return;
    }

    // Shield & Rhythm Parry / Dodge Roll
    if (input.shieldPressed && p.dodgeCooldown === 0 && (input.left || input.right)) {
      const dir: 1 | -1 = input.right ? 1 : -1;
      p.facing = dir;
      p.dodgeFrames = 14;
      p.invulnFrames = Math.max(p.invulnFrames, 13);
      p.dodgeCooldown = 28;
      p.vx = dir * 610;
      p.vy = p.grounded ? 0 : -110;
      p.shieldActive = false;
      this.spawnRing(p.x + p.w / 2, p.y + p.h / 2, '#5aaeff', 46);
      if (this.chainStats.hasTremoloDash) {
        this.triggerTremoloPulse();
      }
      this.updateScarf();
      return;
    }

    if (input.shieldPressed) {
      // Fresh tap opens the Sekiro Rhythm Parry window!
      p.parryWindowFrames = 8 + this.chainStats.parryBonusFrames;
    }
    p.shieldActive = input.shield && p.shieldHp > 4 && !p.grapple.active;
    if (p.shieldActive) {
      p.shieldHp = Math.max(0, p.shieldHp - 0.38 / this.chainStats.shieldRegenMult);
      p.vx *= 0.78;
      if (p.shieldHp <= 0) {
        p.shieldBrokenFrames = 90;
        this.spawnCallout(p.x + p.w / 2, p.y - 16, 'SHIELD BREAK!', '#ef4444', 1.2);
      }
    } else {
      p.shieldHp = Math.min(100, p.shieldHp + 0.42 * this.chainStats.shieldRegenMult);
    }

    // Horizontal Movement (skip while grapple is pulling player)
    if (!p.grapple.active || p.grapple.phase !== 'pulling_player') {
      const accel = p.grounded ? RUN_ACCEL : AIR_ACCEL;
      if (!p.shieldActive) {
        if (input.left) {
          p.vx -= accel * FIXED_DT;
          if (p.attackTimer === 0) p.facing = -1;
        } else if (input.right) {
          p.vx += accel * FIXED_DT;
          if (p.attackTimer === 0) p.facing = 1;
        } else {
          p.vx *= p.grounded ? 0.76 : 0.94;
        }
        p.vx = Math.max(-MAX_RUN_SPEED, Math.min(MAX_RUN_SPEED, p.vx));
      }

      // Wind updrafts
      for (const wz of this.stage.windZones) {
        if (
          wz.active &&
          p.x + p.w > wz.x &&
          p.x < wz.x + wz.w &&
          p.y + p.h > wz.y &&
          p.y < wz.y + wz.h
        ) {
          p.vy += wz.forceY * FIXED_DT;
          p.vy = Math.max(-520, p.vy);
        }
      }

      // Gravity + fast fall
      p.fastFalling = !p.grounded && input.down && p.vy > 80;
      const maxFall = p.fastFalling ? FAST_FALL_SPEED : MAX_FALL_SPEED;
      p.vy = Math.min(maxFall, p.vy + GRAVITY * FIXED_DT);
    }

    // Coyote time + Jump execution
    if (p.grounded) {
      p.coyoteFrames = 7;
      p.jumpsRemaining = 2;
    } else if (p.coyoteFrames > 0) {
      p.coyoteFrames -= 1;
    }

    if (p.jumpBufferFrames > 0 && !p.shieldActive) {
      if (p.coyoteFrames > 0) {
        p.vy = JUMP_VELOCITY;
        p.grounded = false;
        p.coyoteFrames = 0;
        p.jumpBufferFrames = 0;
        p.jumpsRemaining = 1;
        p.squashX = 0.82;
        p.squashY = 1.24;
        this.spawnBurst(p.x + p.w / 2, p.y + p.h, '#eef4ff', 5);
      } else if (p.jumpsRemaining > 0) {
        p.vy = DOUBLE_JUMP_VELOCITY;
        p.jumpsRemaining -= 1;
        p.jumpBufferFrames = 0;
        p.squashX = 0.85;
        p.squashY = 1.2;
        this.spawnRing(p.x + p.w / 2, p.y + p.h, '#5aaeff', 32);
      }
    }

    // Variable jump height cut
    if (!input.jump && p.vy < -280) {
      p.vy *= 0.82;
    }

    // Ocarina 3-Note Relic Chords
    if (input.chord1Pressed) this.tryCastChord('fifth');
    if (input.chord2Pressed) this.tryCastChord('minor');
    if (input.chord3Pressed) this.tryCastChord('sus4');

    // Sword Attack (Directional + Down-Air Pogo + On-Beat Resonance)
    if (input.attackPressed && p.attackCooldown === 0 && !p.shieldActive) {
      this.performPlayerAttack(input);
    }

    // Zelda Hookshot Grapple Chain
    if (input.grapplePressed && !p.grapple.active && !p.shieldActive) {
      this.fireGrapple(input);
    }

    // Zelda Rune Bomb (Throw or Remote-Detonate!)
    if (input.bombPressed && !p.shieldActive) {
      this.handleBombAction(input);
    }

    const dropThrough = input.down && input.jumpPressed;
    const wasGrounded = p.grounded;
    this.moveWithPlatforms(p, dropThrough);

    if (!wasGrounded && p.grounded) {
      p.squashX = 1.22;
      p.squashY = 0.82;
      if (this.pedals.includes('octave_drop') && p.fastFalling) {
        this.spawnRing(p.x + p.w / 2, p.y + p.h, '#ffd27a', 90);
      }
    }

    this.checkLedgeGrab(input);
    this.checkPlayerBlastZone();
    this.updateScarf();
  }

  private performPlayerAttack(input: InputState): void {
    const p = this.player;
    const beat = this.sound.judgeBeatTiming();
    const isOnBeat = beat.rating !== 'OFF';

    let kind: AttackKind = 'jab1';
    if (!p.grounded && input.down) {
      kind = 'pogo_spike';
    } else if (input.up) {
      kind = 'up_air';
    } else {
      if (p.comboStep === 0) kind = 'jab1';
      else if (p.comboStep === 1) kind = 'jab2';
      else kind = 'launcher';
      p.comboStep = (p.comboStep + 1) % 3;
      p.comboResetTimer = 34;
    }

    p.attackKind = kind;
    p.attackTimer = kind === 'launcher' ? 16 : 12;
    p.attackCooldown = kind === 'launcher' ? 20 : 13;
    p.strikeCount += 1;

    this.sound.playSlash(isOnBeat, kind === 'pogo_spike');

    if (isOnBeat) {
      this.beatStreak += 1;
      this.lastBeatFeedback =
        beat.rating === 'PERFECT'
          ? `PERFECT RESONANCE · ${this.beatStreak}×`
          : `GREAT POCKET · ${this.beatStreak}×`;
      this.lastBeatFeedbackTimer = 42;
      p.resonance = Math.min(100, p.resonance + (beat.rating === 'PERFECT' ? 6 : 3));
    } else {
      this.beatStreak = 0;
    }

    const scale = this.chainStats.hitboxScale;
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;

    let w = 68 * scale;
    let h = 44 * scale;
    let hx = p.facing === 1 ? cx + 8 : cx - 8 - w;
    let hy = cy - h / 2;
    let damage = 10;
    let baseKb = 24;
    let kbGrowth = 0.92;
    let angleDeg = 32;
    let isMeteor = false;

    if (kind === 'jab2') {
      w = 74 * scale;
      damage = 12;
      baseKb = 28;
      kbGrowth = 1.02;
      angleDeg = 38;
    } else if (kind === 'launcher') {
      w = 88 * scale;
      h = 56 * scale;
      hx = p.facing === 1 ? cx + 6 : cx - 6 - w;
      hy = cy - h / 2 - 4;
      damage = 16;
      baseKb = 44;
      kbGrowth = 1.28;
      angleDeg = 42;
      p.vx += p.facing * 140;
    } else if (kind === 'up_air') {
      w = 76 * scale;
      h = 66 * scale;
      hx = cx - w / 2 + p.facing * 12;
      hy = p.y - h + 14;
      damage = 13;
      baseKb = 36;
      kbGrowth = 1.15;
      angleDeg = 82;
    } else if (kind === 'pogo_spike') {
      w = 62 * scale * (this.chainStats.meteorMult > 1 ? 1.2 : 1);
      h = 68 * scale;
      hx = cx - w / 2;
      hy = p.y + p.h - 14;
      damage = 14;
      baseKb = 38;
      kbGrowth = 1.24;
      angleDeg = -82;
      isMeteor = true;
    }

    this.hitboxes.push({
      id: this.nextEntityId++,
      owner: 'player',
      x: hx,
      y: hy,
      w,
      h,
      damage: damage * this.chainStats.damageMult,
      baseKb,
      kbGrowth,
      angleDeg,
      isTipper: false,
      isMeteor,
      isOnBeat,
      beatRating: beat.rating,
      hitIds: new Set<number>(),
      life: 7,
      maxLife: 7,
      attackKind: kind,
    });

    // Weapon smear arc particle
    this.particles.push({
      x: cx + p.facing * 24,
      y: kind === 'pogo_spike' ? p.y + p.h + 10 : kind === 'up_air' ? p.y - 8 : cy,
      vx: p.facing * 45,
      vy: kind === 'pogo_spike' ? 40 : 0,
      size: w * 0.65,
      color: isOnBeat ? '#ffd27a' : this.equippedSkin === 'skin_cobalt' ? '#5aaeff' : '#eef4ff',
      alpha: 0.9,
      life: 10,
      maxLife: 10,
      kind: 'smear',
      angle: kind === 'pogo_spike' ? Math.PI / 2 : kind === 'up_air' ? -Math.PI / 2 : p.facing === 1 ? 0 : Math.PI,
    });

    // Delay Echo pedal: every 3rd strike schedules a phantom echo 1 beat later!
    const beatFrames = Math.max(20, Math.round((60 / this.stage.bpm) * 60));
    if (this.chainStats.hasDelayEcho && p.strikeCount % 3 === 0) {
      this.echoes.push({
        delayFrames: beatFrames,
        x: cx,
        y: cy,
        facing: p.facing,
        kind: 'slash',
        damage: damage * this.chainStats.damageMult * this.chainStats.delayPower,
        baseKb: baseKb * 0.95,
        kbGrowth: kbGrowth * 1.05,
        angleDeg,
        isMeteor,
      });
    }

    // Chorus Twin pedal: consumes parry-charged twin to double this strike!
    if (this.chorusTwinReady && this.chainStats.hasChorusTwin) {
      this.chorusTwinReady = false;
      this.echoes.push({
        delayFrames: 12,
        x: cx + p.facing * 28,
        y: cy - 6,
        facing: p.facing,
        kind: 'chorus_slash',
        damage: damage * 1.25 * this.chainStats.damageMult,
        baseKb: baseKb * 1.1,
        kbGrowth: kbGrowth * 1.15,
        angleDeg,
        isMeteor,
      });
    }
  }

  private fireGrapple(input: InputState): void {
    const p = this.player;
    const startX = p.x + p.w / 2;
    const startY = p.y + p.h * 0.4;

    let dx = input.aimX;
    let dy = input.aimY;
    if (Math.hypot(dx, dy) < 0.2) {
      dx = p.facing;
      dy = input.up ? -0.65 : -0.18;
    }
    const len = Math.hypot(dx, dy) || 1;
    dx /= len;
    dy /= len;

    // Smart aim-assist cone toward nearest anchor pylon, bell, or enemy within 380px
    let bestScore = Infinity;
    let bestDx = dx;
    let bestDy = dy;
    const candidates: Array<{ x: number; y: number }> = [
      ...this.stage.anchors.map((a) => ({ x: a.x, y: a.y })),
      ...this.enemies.map((e) => ({ x: e.x + e.w / 2, y: e.y + e.h / 2 })),
    ];
    for (const c of candidates) {
      const tx = c.x - startX;
      const ty = c.y - startY;
      const dist = Math.hypot(tx, ty);
      if (dist < 40 || dist > 410) continue;
      const dot = (tx / dist) * dx + (ty / dist) * dy;
      if (dot > 0.84 && dist < bestScore) {
        bestScore = dist;
        bestDx = tx / dist;
        bestDy = ty / dist;
      }
    }

    const speed = 1320 * this.chainStats.hookSpeedMult;
    p.grapple = {
      active: true,
      phase: 'extending',
      x: startX,
      y: startY,
      vx: bestDx * speed,
      vy: bestDy * speed,
      targetEnemyId: null,
      targetAnchorId: null,
      timer: 18,
    };
    this.sound.playGrapple(false);
  }

  private updateGrapple(): void {
    const p = this.player;
    const g = p.grapple;
    if (!g.active) return;

    const px = p.x + p.w / 2;
    const py = p.y + p.h * 0.4;

    if (g.phase === 'extending') {
      g.x += g.vx * FIXED_DT;
      g.y += g.vy * FIXED_DT;
      g.timer -= 1;

      // Check anchor pylons & shrine bells
      for (const a of this.stage.anchors) {
        if (Math.hypot(g.x - a.x, g.y - a.y) < 34) {
          g.phase = 'pulling_player';
          g.targetAnchorId = a.id;
          g.x = a.x;
          g.y = a.y;
          g.timer = 20;
          a.ringPulse = 1;
          this.sound.playGrapple(true);
          if (this.chainStats.hasShimmerHook) {
            p.resonance = Math.min(100, p.resonance + 14);
          }
          this.spawnRing(a.x, a.y, '#ffd27a', 42);
          return;
        }
      }

      // Check enemies
      for (const e of this.enemies) {
        const ex = e.x + e.w / 2;
        const ey = e.y + e.h / 2;
        if (Math.hypot(g.x - ex, g.y - ey) < Math.max(e.w, e.h) * 0.65) {
          g.targetEnemyId = e.id;
          g.timer = 15;
          this.sound.playGrapple(true);
          e.fracture += this.chainStats.hasShimmerHook ? 16 : 6;
          e.hitstun = Math.max(e.hitstun, 18);
          this.spawnBurst(ex, ey, '#ffd27a', 8);
          // Heavyweight/Boss -> zip player to enemy; Light/Mid -> yank enemy toward player!
          g.phase = e.weight >= 145 ? 'pulling_player' : 'pulling_enemy';
          return;
        }
      }

      if (g.timer <= 0) g.phase = 'retracting';
    } else if (g.phase === 'pulling_player') {
      const targetEnemy =
        g.targetEnemyId !== null ? this.enemies.find((e) => e.id === g.targetEnemyId) : null;
      if (targetEnemy) {
        g.x = targetEnemy.x + targetEnemy.w / 2;
        g.y = targetEnemy.y + targetEnemy.h / 2;
      }
      const dx = g.x - px;
      const dy = g.y - py;
      const dist = Math.hypot(dx, dy);
      g.timer -= 1;
      if (dist < 48 || g.timer <= 0) {
        p.vy = -490; // Heroic upward sling boost at end of grapple!
        p.jumpsRemaining = Math.max(1, p.jumpsRemaining);
        g.active = false;
      } else {
        p.vx = (dx / dist) * 1020;
        p.vy = (dy / dist) * 1020;
      }
    } else if (g.phase === 'pulling_enemy') {
      const enemy = this.enemies.find((e) => e.id === g.targetEnemyId);
      g.timer -= 1;
      if (!enemy || g.timer <= 0) {
        g.active = false;
        return;
      }
      const dx = px + p.facing * 52 - (enemy.x + enemy.w / 2);
      const dy = py - 24 - (enemy.y + enemy.h / 2);
      const dist = Math.hypot(dx, dy);
      g.x = enemy.x + enemy.w / 2;
      g.y = enemy.y + enemy.h / 2;
      if (dist < 40) {
        enemy.vx = p.facing * 120;
        enemy.vy = -260;
        g.active = false;
      } else {
        enemy.vx = (dx / dist) * 900;
        enemy.vy = (dy / dist) * 900;
      }
    } else {
      // Retracting
      const dx = px - g.x;
      const dy = py - g.y;
      const dist = Math.hypot(dx, dy);
      if (dist < 42) {
        g.active = false;
      } else {
        g.x += (dx / dist) * 1400 * FIXED_DT;
        g.y += (dy / dist) * 1400 * FIXED_DT;
      }
    }
  }

  private handleBombAction(input: InputState): void {
    const p = this.player;
    // If an active player bomb exists, remote-detonate it!
    const existing = this.bombs.find((b) => b.owner === 'player');
    if (existing) {
      this.detonateBomb(existing);
      this.bombs = this.bombs.filter((b) => b.id !== existing.id);
      return;
    }

    if (p.bombCooldown > 0) return;
    p.bombCooldown = 28;
    const vx = (input.down ? 0 : p.facing * 360) + p.vx * 0.35;
    const vy = input.down ? 80 : -340;
    this.bombs.push({
      id: this.nextEntityId++,
      x: p.x + p.w / 2 + p.facing * 14,
      y: p.y + p.h * 0.35,
      vx,
      vy,
      radius: 15,
      fuseFrames: 135,
      maxFuse: 135,
      kicked: false,
      owner: 'player',
    });
  }

  private detonateBomb(bomb: RuneBomb): void {
    this.sound.playBombExplode();
    this.screenShake = Math.max(this.screenShake, 12);
    this.spawnRing(bomb.x, bomb.y, '#5aaeff', 135);
    this.spawnRing(bomb.x, bomb.y, '#ffd27a', 92);
    this.spawnBurst(bomb.x, bomb.y, '#ffd27a', 20);

    // Enemy damage + stone armor shatter!
    for (const e of this.enemies) {
      const ex = e.x + e.w / 2;
      const ey = e.y + e.h / 2;
      const dist = Math.hypot(ex - bomb.x, ey - bomb.y);
      if (dist < 145) {
        const dir: 1 | -1 = ex >= bomb.x ? 1 : -1;
        if (e.armor > 0) {
          e.armor = 0;
          this.spawnCallout(ex, e.y - 24, 'ARMOR SHATTERED!', '#5aaeff', 1.15);
        }
        const kb = calculateKnockback({
          targetFracture: e.fracture,
          damage: 20 * this.chainStats.damageMult,
          targetWeight: e.weight,
          baseKb: 46,
          kbGrowth: 1.22,
          angleDeg: 52,
          facing: dir,
          isTipper: dist < 68,
          isOnBeat: true,
          beatRating: 'GREAT',
          chainKbMult: this.chainStats.knockbackMult,
        });
        e.fracture += kb.finalDamage;
        e.hp = Math.max(0, e.hp - kb.finalDamage * 1.45);
        e.vx = kb.vx;
        e.vy = kb.vy;
        e.hitstun = kb.hitstunFrames;
        e.flashFrames = 10;
        this.addStyle(55);
      }
    }

    // Zelda Bomb-Jump Recovery for player!
    const px = this.player.x + this.player.w / 2;
    const py = this.player.y + this.player.h / 2;
    const pDist = Math.hypot(px - bomb.x, py - bomb.y);
    if (pDist < 120) {
      this.player.vy = -720;
      this.player.vx += (px - bomb.x) * 3.4;
      this.player.jumpsRemaining = Math.max(1, this.player.jumpsRemaining);
      this.player.fracture += 4; // tiny self-chip like Link in Smash
      this.spawnCallout(px, this.player.y - 18, 'BOMB JUMP!', '#5aaeff', 1.0);
    }

    // Delay Echo pedal repeats player bomb 1 beat later!
    if (bomb.owner === 'player' && this.chainStats.hasDelayEcho) {
      const beatFrames = Math.max(24, Math.round((60 / this.stage.bpm) * 60));
      this.echoes.push({
        delayFrames: beatFrames,
        x: bomb.x,
        y: bomb.y,
        facing: 1,
        kind: 'bomb',
        damage: 16,
        baseKb: 38,
        kbGrowth: 1.1,
        angleDeg: 55,
        isMeteor: false,
      });
    }
  }

  private tryCastChord(kind: ChordKind): void {
    const p = this.player;
    if (p.resonance < 33) return;
    p.resonance = Math.max(0, p.resonance - 33);
    this.sound.playChordFinisher(kind);
    const cx = p.x + p.w / 2;
    const cy = p.y + p.h / 2;

    if (kind === 'fifth') {
      // Power Fifth (I-V-VIII): massive golden knockback shockwave!
      this.screenShake = Math.max(this.screenShake, 15);
      this.hitstopFrames = Math.max(this.hitstopFrames, 5);
      this.spawnRing(cx, cy, '#ffd27a', 240);
      this.spawnCallout(cx, p.y - 26, 'I–V POWER BLAST!', '#ffd27a', 1.35);

      for (const proj of this.projectiles) {
        if (proj.owner === 'enemy' && Math.hypot(proj.x - cx, proj.y - cy) < 250) {
          proj.owner = 'player';
          proj.reflected = true;
          proj.vx = -proj.vx * 2.1;
          proj.vy = -proj.vy * 2.1;
          proj.color = '#ffd27a';
        }
      }

      for (const e of this.enemies) {
        const ex = e.x + e.w / 2;
        const ey = e.y + e.h / 2;
        if (Math.hypot(ex - cx, ey - cy) < 250) {
          const dir: 1 | -1 = ex >= cx ? 1 : -1;
          const kb = calculateKnockback({
            targetFracture: e.fracture,
            damage: 24 * this.chainStats.damageMult,
            targetWeight: e.weight,
            baseKb: 54,
            kbGrowth: 1.36,
            angleDeg: 40,
            facing: dir,
            isTipper: true,
            isOnBeat: true,
            beatRating: 'PERFECT',
            chainKbMult: this.chainStats.knockbackMult,
          });
          e.fracture += kb.finalDamage;
          e.hp = Math.max(0, e.hp - kb.finalDamage * 1.6);
          e.armor = 0;
          e.vx = kb.vx;
          e.vy = kb.vy;
          e.hitstun = kb.hitstunFrames;
          e.flashFrames = 12;
          this.addStyle(75);
        }
      }
    } else if (kind === 'minor') {
      // Minor Rift (I-bIII-V): Zelda Flurry Rush slow-mo on enemies!
      this.slowMoFrames = 170;
      this.spawnRing(cx, cy, '#5aaeff', 220);
      this.spawnCallout(cx, p.y - 26, '♭III RIFT SLOW-MO!', '#5aaeff', 1.25);
      this.addStyle(45);
    } else {
      // Sus4 Gale: restore bridges, cleanse 28% Fracture, updraft boost!
      for (const plat of this.stage.platforms) {
        if (plat.kind === 'crumble') plat.crumbleTimer = 0;
      }
      p.fracture = Math.max(0, Math.round(p.fracture - 28));
      p.vy = Math.min(p.vy, -560);
      p.jumpsRemaining = 2;
      this.spawnRing(cx, cy, '#34d399', 180);
      this.spawnCallout(cx, p.y - 26, 'SUS4 GALE · -28%!', '#34d399', 1.25);
      this.addStyle(40);
    }
  }

  private triggerTremoloPulse(): void {
    const cx = this.player.x + this.player.w / 2;
    const cy = this.player.y + this.player.h / 2;
    this.spawnRing(cx, cy, '#f5b335', 110);
    for (const e of this.enemies) {
      if (Math.hypot(e.x + e.w / 2 - cx, e.y + e.h / 2 - cy) < 115) {
        e.fracture += 8 * this.chainStats.damageMult;
        e.hitstun = Math.max(e.hitstun, 14);
        e.vx += (e.x + e.w / 2 >= cx ? 1 : -1) * 220;
        e.flashFrames = 6;
      }
    }
  }

  private updateEchoes(): void {
    for (let i = this.echoes.length - 1; i >= 0; i--) {
      const ec = this.echoes[i];
      ec.delayFrames -= 1;
      if (ec.delayFrames <= 0) {
        this.echoes.splice(i, 1);
        if (ec.kind === 'bomb') {
          this.detonateBomb({
            id: this.nextEntityId++,
            x: ec.x,
            y: ec.y,
            vx: 0,
            vy: 0,
            radius: 14,
            fuseFrames: 0,
            maxFuse: 1,
            kicked: false,
            owner: 'echo',
          });
        } else {
          this.hitboxes.push({
            id: this.nextEntityId++,
            owner: 'echo',
            x: ec.facing === 1 ? ec.x + 4 : ec.x - 76,
            y: ec.y - 28,
            w: 72,
            h: 56,
            damage: ec.damage,
            baseKb: ec.baseKb,
            kbGrowth: ec.kbGrowth,
            angleDeg: ec.angleDeg,
            isTipper: ec.kind === 'chorus_slash',
            isMeteor: ec.isMeteor,
            isOnBeat: true,
            beatRating: 'GREAT',
            hitIds: new Set<number>(),
            life: 6,
            maxLife: 6,
            attackKind: 'jab2',
          });
          this.spawnRing(ec.x, ec.y, ec.kind === 'chorus_slash' ? '#34d399' : '#5aaeff', 66);
        }
      }
    }
  }

  private updateBombs(dt: number): void {
    for (let i = this.bombs.length - 1; i >= 0; i--) {
      const b = this.bombs[i];
      b.fuseFrames -= 1;
      b.vy = Math.min(MAX_FALL_SPEED, b.vy + GRAVITY * 0.78 * dt);
      b.x += b.vx * dt;
      b.y += b.vy * dt;

      // Bounce off intact platforms
      for (const plat of this.stage.platforms) {
        if (plat.kind === 'crumble' && plat.crumbleTimer < 0) continue;
        if (
          b.vy > 0 &&
          b.x > plat.x &&
          b.x < plat.x + plat.w &&
          b.y + b.radius >= plat.y &&
          b.y + b.radius <= plat.y + 22
        ) {
          b.y = plat.y - b.radius;
          b.vy = -b.vy * 0.48;
          b.vx *= 0.82;
        }
      }

      // Kicked bomb explodes on enemy impact
      let hitEnemy = false;
      if (b.kicked) {
        for (const e of this.enemies) {
          if (Math.hypot(e.x + e.w / 2 - b.x, e.y + e.h / 2 - b.y) < e.w * 0.65 + b.radius) {
            hitEnemy = true;
            break;
          }
        }
      }

      if (hitEnemy || b.fuseFrames <= 0 || b.y > this.stage.blast.bottom) {
        if (b.y <= this.stage.blast.bottom) this.detonateBomb(b);
        this.bombs.splice(i, 1);
      }
    }
  }

  private updateProjectiles(dt: number): void {
    for (let i = this.projectiles.length - 1; i >= 0; i--) {
      const pr = this.projectiles[i];
      pr.life -= 1;
      pr.x += pr.vx * dt;
      pr.y += pr.vy * dt;

      if (pr.owner === 'enemy') {
        const px = this.player.x + this.player.w / 2;
        const py = this.player.y + this.player.h / 2;
        if (Math.hypot(pr.x - px, pr.y - py) < pr.radius + 24) {
          if (this.player.parryWindowFrames > 0) {
            // PERFECT PARRY REFLECT!
            pr.owner = 'player';
            pr.reflected = true;
            pr.vx = -pr.vx * 2.15;
            pr.vy = -pr.vy * 2.15;
            pr.color = '#ffd27a';
            pr.life = 110;
            this.onPerfectParry(px, py);
            continue;
          } else if (this.player.shieldActive) {
            this.player.shieldHp = Math.max(0, this.player.shieldHp - 18);
            this.spawnBurst(pr.x, pr.y, '#5aaeff', 8);
            this.projectiles.splice(i, 1);
            continue;
          } else if (this.player.invulnFrames === 0) {
            this.damagePlayer(pr.damage, pr.vx >= 0 ? 1 : -1, 24, 0.9, 32);
            this.projectiles.splice(i, 1);
            continue;
          }
        }
      } else {
        // Reflected projectile hits enemies for massive knockback!
        for (const e of this.enemies) {
          const ex = e.x + e.w / 2;
          const ey = e.y + e.h / 2;
          if (Math.hypot(pr.x - ex, pr.y - ey) < pr.radius + Math.max(e.w, e.h) * 0.52) {
            const kb = calculateKnockback({
              targetFracture: e.fracture,
              damage: pr.damage * (pr.reflected ? 1.85 : 1.0) * this.chainStats.damageMult,
              targetWeight: e.weight,
              baseKb: pr.reflected ? 56 : 26,
              kbGrowth: pr.reflected ? 1.35 : 0.95,
              angleDeg: 32,
              facing: pr.vx >= 0 ? 1 : -1,
              isTipper: pr.reflected,
              isOnBeat: true,
              beatRating: 'PERFECT',
              chainKbMult: this.chainStats.knockbackMult,
            });
            e.fracture += kb.finalDamage;
            e.hp = Math.max(0, e.hp - kb.finalDamage * 1.5);
            e.vx = kb.vx;
            e.vy = kb.vy;
            e.hitstun = kb.hitstunFrames;
            e.flashFrames = 10;
            this.hitstopFrames = Math.max(this.hitstopFrames, 6);
            this.sound.playHitImpact(kb.magnitude, true, true);
            this.spawnBurst(pr.x, pr.y, '#ffd27a', 14);
            this.addStyle(65);
            this.projectiles.splice(i, 1);
            break;
          }
        }
      }

      if (pr.life <= 0) this.projectiles.splice(i, 1);
    }
  }

  private onPerfectParry(x: number, y: number): void {
    this.perfectParries += 1;
    this.player.parryStreak += 1;
    this.player.parryWindowFrames = 10; // Chain parry grace for multi-hit flurries!
    this.player.shieldHp = Math.min(100, this.player.shieldHp + 22);
    this.player.resonance = Math.min(100, this.player.resonance + 26);
    this.hitstopFrames = Math.max(this.hitstopFrames, 7);
    this.screenShake = Math.max(this.screenShake, 8);
    this.sound.playParryChime(this.player.parryStreak);
    this.spawnRing(x, y, '#ffd27a', 85);
    this.spawnCallout(x, y - 34, `PERFECT PARRY ×${this.player.parryStreak}!`, '#ffd27a', 1.25);
    this.addStyle(95);
    this.score += Math.round(250 * getStyleRankFromPoints(this.stylePoints).multiplier);
    if (this.chainStats.hasChorusTwin) {
      this.chorusTwinReady = true;
    }
  }

  private damagePlayer(
    damage: number,
    dir: 1 | -1,
    baseKb: number,
    kbGrowth: number,
    angleDeg: number,
  ): void {
    const p = this.player;
    const kb = calculateKnockback({
      targetFracture: p.fracture,
      damage,
      targetWeight: 100,
      baseKb,
      kbGrowth,
      angleDeg,
      facing: dir,
      isTipper: false,
      isOnBeat: false,
      beatRating: 'OFF',
      chainKbMult: 1,
    });
    p.fracture += kb.finalDamage;
    p.vx = kb.vx * 0.78;
    p.vy = kb.vy * 0.78;
    p.hitstun = Math.min(34, kb.hitstunFrames);
    p.invulnFrames = 26;
    p.parryStreak = 0;
    this.comboHits = 0;
    this.beatStreak = 0;
    this.stylePoints = Math.max(0, this.stylePoints - 180);
    this.screenShake = Math.max(this.screenShake, 10);
    this.hitstopFrames = Math.max(this.hitstopFrames, 5);
    this.sound.playHitImpact(kb.magnitude, false, false);
    this.spawnBurst(p.x + p.w / 2, p.y + p.h / 2, '#ef4444', 10);
  }

  private updateEnemies(dt: number): void {
    const p = this.player;
    const px = p.x + p.w / 2;
    const py = p.y + p.h / 2;

    for (let i = this.enemies.length - 1; i >= 0; i--) {
      const e = this.enemies[i];
      if (e.flashFrames > 0) e.flashFrames -= 1;

      // Boss phase 2 transition at 50% HP!
      if (e.kind === 'boss' && e.bossPhase === 1 && e.hp <= e.maxHp * 0.5) {
        e.bossPhase = 2;
        this.stage.bpm = Math.min(164, this.stage.bpm + 16);
        this.sound.setTempo(this.stage.bpm, this.stage.rootMidi);
        this.screenShake = 16;
        this.spawnRing(e.x + e.w / 2, e.y + e.h / 2, '#ffd27a', 260);
        this.spawnCallout(ARENA_WIDTH / 2, 180, 'PHASE II · ENCORE TEMPO!', '#ffd27a', 1.45);
      }

      if (e.stunnedFrames > 0) {
        e.stunnedFrames -= 1;
        e.vx *= 0.88;
        if (e.kind !== 'boss') e.vy = Math.min(MAX_FALL_SPEED, e.vy + GRAVITY * dt);
        this.moveWithPlatforms(e, false);
        this.checkEnemyRingOut(i);
        continue;
      }

      if (e.hitstun > 0) {
        e.hitstun -= 1;
        if (e.kind !== 'boss') {
          e.vy = Math.min(MAX_FALL_SPEED, e.vy + GRAVITY * 0.82 * dt);
        } else {
          e.vy *= 0.92;
        }
        e.vx *= 0.985;
        this.moveWithPlatforms(e, false);
        this.checkEnemyRingOut(i);
        continue;
      }

      const ex = e.x + e.w / 2;
      const ey = e.y + e.h / 2;
      const dx = px - ex;
      const dy = py - ey;
      const dist = Math.hypot(dx, dy);
      e.facing = dx >= 0 ? 1 : -1;

      if (e.kind === 'boss') {
        this.updateBossAI(e, px, py, dt);
      } else {
        // Off-stage recovery attempt for non-boss enemies
        const main = this.stage.platforms[0];
        const overAbyss = ex < main.x - 40 || ex > main.x + main.w + 40;
        if (overAbyss && ey > main.y - 30) {
          e.vx += (main.x + main.w / 2 - ex > 0 ? 1 : -1) * 900 * dt;
          if (e.vy > 120 && e.aiTimer % 36 === 0) {
            e.vy = -520; // recovery hop
          }
        }

        e.aiTimer -= 1;
        if (e.aiState === 'telegraph') {
          e.vx *= 0.8;
          if (e.aiTimer <= 0) {
            e.aiState = 'attack';
            e.aiTimer = 10;
            this.executeEnemyAttack(e, dx, dy, dist);
          }
        } else if (e.aiState === 'attack') {
          e.vx *= 0.88;
          if (e.aiTimer <= 0) {
            if (e.flurryRemaining > 0) {
              e.flurryRemaining -= 1;
              e.aiState = 'telegraph';
              e.aiTimer = 18;
            } else {
              e.aiState = 'chase';
              e.aiTimer = e.kind === 'imp' ? 42 : e.kind === 'archer' ? 68 : 54;
            }
          }
        } else {
          // Chase / position
          const preferredDist = e.kind === 'archer' ? 280 : e.kind === 'golem' ? 62 : 54;
          const moveSpeed = e.kind === 'imp' ? 255 : e.kind === 'golem' ? 125 : 185;
          if (dist > preferredDist + 24) {
            e.vx += (dx > 0 ? 1 : -1) * moveSpeed * 5.2 * dt;
          } else if (e.kind === 'archer' && dist < 170) {
            e.vx += (dx > 0 ? -1 : 1) * moveSpeed * 4 * dt;
          } else {
            e.vx *= 0.84;
          }
          e.vx = Math.max(-moveSpeed, Math.min(moveSpeed, e.vx));

          if (e.kind === 'imp') {
            // Winged imp hovers smoothly near player altitude
            const targetY = Math.min(py - 55, 430);
            e.vy += (targetY - ey) * 5 * dt;
            e.vy = Math.max(-240, Math.min(240, e.vy * 0.94));
          } else {
            e.vy = Math.min(MAX_FALL_SPEED, e.vy + GRAVITY * dt);
            if (e.grounded && dy < -90 && e.aiTimer % 45 === 0) {
              e.vy = -590;
            }
          }

          if (e.aiTimer <= 0 && dist < (e.kind === 'archer' ? 460 : 125)) {
            e.aiState = 'telegraph';
            e.aiTimer = e.kind === 'golem' ? 32 : 24;
            e.flurryRemaining = e.kind === 'knight' ? 1 : 0;
          }
        }

        this.moveWithPlatforms(e, false);
      }

      this.checkEnemyRingOut(i);
    }
  }

  private updateBossAI(boss: EnemyEntity, px: number, py: number, dt: number): void {
    const hoverX = ARENA_WIDTH / 2 + Math.sin(this.tick * (boss.bossPhase === 2 ? 0.032 : 0.02)) * 280;
    const hoverY = 215 + Math.cos(this.tick * 0.035) * 42;
    boss.vx += (hoverX - (boss.x + boss.w / 2)) * 3.8 * dt;
    boss.vy += (hoverY - (boss.y + boss.h / 2)) * 3.8 * dt;
    boss.vx *= 0.9;
    boss.vy *= 0.9;
    boss.x += boss.vx * dt;
    boss.y += boss.vy * dt;

    boss.aiTimer -= 1;
    if (boss.aiState === 'telegraph') {
      if (boss.aiTimer <= 0) {
        boss.aiState = 'attack';
        boss.aiTimer = 18;
        const bx = boss.x + boss.w / 2;
        const by = boss.y + boss.h / 2;
        const orbCount = boss.bossPhase === 2 ? 5 : 3;
        const baseAngle = Math.atan2(py - by, px - bx);
        for (let k = 0; k < orbCount; k++) {
          const spread = (k - (orbCount - 1) / 2) * 0.24;
          const speed = boss.bossPhase === 2 ? 430 : 350;
          this.projectiles.push({
            id: this.nextEntityId++,
            x: bx,
            y: by,
            vx: Math.cos(baseAngle + spread) * speed,
            vy: Math.sin(baseAngle + spread) * speed,
            radius: 12,
            damage: 14,
            owner: 'enemy',
            reflected: false,
            life: 165,
            color: '#5aaeff',
          });
        }
        this.spawnRing(bx, by, '#5aaeff', 110);
      }
    } else if (boss.aiState === 'attack') {
      if (boss.aiTimer <= 0) {
        boss.aiState = 'chase';
        boss.aiTimer = boss.bossPhase === 2 ? 78 : 112;
      }
    } else if (boss.aiTimer <= 0) {
      boss.aiState = 'telegraph';
      boss.aiTimer = boss.bossPhase === 2 ? 26 : 34;
    }
  }

  private executeEnemyAttack(e: EnemyEntity, dx: number, dy: number, dist: number): void {
    const ex = e.x + e.w / 2;
    const ey = e.y + e.h / 2;

    if (e.kind === 'archer') {
      const len = dist || 1;
      this.projectiles.push({
        id: this.nextEntityId++,
        x: ex + e.facing * 18,
        y: ey - 4,
        vx: (dx / len) * 420,
        vy: (dy / len) * 420,
        radius: 9,
        damage: 11,
        owner: 'enemy',
        reflected: false,
        life: 150,
        color: '#5aaeff',
      });
      return;
    }

    // Melee strike lunge
    e.vx = e.facing * (e.kind === 'imp' ? 360 : 250);
    const p = this.player;
    const px = p.x + p.w / 2;
    const py = p.y + p.h / 2;
    const reach = e.kind === 'golem' ? 92 : 74;

    if (Math.hypot(px - ex, py - ey) < reach) {
      if (p.parryWindowFrames > 0) {
        // PERFECT RHYTHM PARRY — shatter enemy Tempo Guard!
        e.stunnedFrames = 96;
        e.vx = -e.facing * 260;
        e.vy = -180;
        e.fracture += 15;
        this.onPerfectParry(px, py);
        this.spawnCallout(ex, e.y - 24, 'TEMPO BREAK!', '#ffd27a', 1.15);
      } else if (p.shieldActive) {
        p.shieldHp = Math.max(0, p.shieldHp - (e.kind === 'golem' ? 28 : 16));
        p.vx += e.facing * 200;
        this.spawnBurst(px, py, '#5aaeff', 8);
      } else if (p.invulnFrames === 0) {
        this.damagePlayer(
          e.kind === 'golem' ? 18 : 11,
          e.facing,
          e.kind === 'golem' ? 42 : 24,
          e.kind === 'golem' ? 1.15 : 0.9,
          36,
        );
      }
    }
  }

  private resolveHitboxes(): void {
    const p = this.player;
    for (let i = this.hitboxes.length - 1; i >= 0; i--) {
      const hb = this.hitboxes[i];
      hb.life -= 1;

      if (hb.owner === 'player' || hb.owner === 'echo') {
        // 1. Slash active Rune Bombs to rocket them across the arena!
        for (const b of this.bombs) {
          if (
            b.x + b.radius > hb.x &&
            b.x - b.radius < hb.x + hb.w &&
            b.y + b.radius > hb.y &&
            b.y - b.radius < hb.y + hb.h
          ) {
            b.vx = p.facing * 720;
            b.vy = hb.isMeteor ? 420 : -180;
            b.kicked = true;
            this.spawnBurst(b.x, b.y, '#ffd27a', 8);
            if (hb.isMeteor && hb.owner === 'player') {
              p.vy = -590;
              p.jumpsRemaining = Math.max(1, p.jumpsRemaining);
            }
          }
        }

        // 2. Pogo / Slash Resonant Shrine Bells!
        for (const a of this.stage.anchors) {
          if (
            a.kind === 'bell' &&
            a.x + 22 > hb.x &&
            a.x - 22 < hb.x + hb.w &&
            a.y + 22 > hb.y &&
            a.y - 22 < hb.y + hb.h &&
            a.ringPulse < 0.75
          ) {
            a.ringPulse = 1.0;
            this.sound.playParryChime(3);
            this.spawnRing(a.x, a.y, '#ffd27a', 150);
            p.resonance = Math.min(100, p.resonance + 12);
            if (hb.isMeteor && hb.owner === 'player') {
              p.vy = -640;
              p.jumpsRemaining = 2;
              this.spawnCallout(a.x, a.y - 26, 'BELL BOUNCE!', '#ffd27a', 1.05);
            }
            // Bell shockwave chips nearby foes
            for (const e of this.enemies) {
              if (Math.hypot(e.x + e.w / 2 - a.x, e.y + e.h / 2 - a.y) < 155) {
                e.fracture += 10;
                e.vy = -260;
              }
            }
          }
        }

        // 3. Enemy impacts
        for (const e of this.enemies) {
          if (hb.hitIds.has(e.id)) continue;
          if (
            e.x + e.w > hb.x &&
            e.x < hb.x + hb.w &&
            e.y + e.h > hb.y &&
            e.y < hb.y + hb.h
          ) {
            hb.hitIds.add(e.id);
            const ex = e.x + e.w / 2;
            const ey = e.y + e.h / 2;

            // Tipper sweet-spot: outer 35% of horizontal hitbox or direct pogo strike
            const tipperEdge = p.facing === 1 ? hb.x + hb.w * 0.65 : hb.x + hb.w * 0.35;
            const isTipper =
              hb.isTipper ||
              hb.isMeteor ||
              (p.facing === 1 ? ex >= tipperEdge : ex <= tipperEdge);

            let dmg = hb.damage;
            if (e.armor > 0) {
              if (isTipper || hb.isOnBeat) {
                e.armor -= 1;
                this.spawnCallout(ex, e.y - 20, e.armor === 0 ? 'ARMOR BROKEN!' : 'CRACK!', '#5aaeff', 1.0);
              }
              dmg *= 0.55;
            }
            if (e.stunnedFrames > 0) {
              dmg *= 1.35;
            }

            const kb = calculateKnockback({
              targetFracture: e.fracture,
              damage: dmg,
              targetWeight: e.weight,
              baseKb: hb.baseKb,
              kbGrowth: hb.kbGrowth,
              angleDeg: hb.angleDeg,
              facing: ex >= p.x + p.w / 2 ? 1 : -1,
              isTipper,
              isOnBeat: hb.isOnBeat,
              beatRating: hb.beatRating,
              chainKbMult: this.chainStats.knockbackMult,
              isMeteor: hb.isMeteor,
              meteorMult: this.chainStats.meteorMult,
            });

            e.fracture += kb.finalDamage;
            e.hp = Math.max(0, e.hp - kb.finalDamage * (e.kind === 'boss' ? 1.15 : 1.0));
            const bossDamp = e.kind === 'boss' ? 0.25 : 1.0;
            e.vx = kb.vx * bossDamp;
            e.vy = kb.vy * bossDamp;
            e.hitstun = e.kind === 'boss' ? 6 : kb.hitstunFrames;
            e.flashFrames = 8;

            // Hollow Knight Down-Air Fret Pogo bounce!
            if (hb.isMeteor && hb.owner === 'player') {
              p.vy = -585;
              p.jumpsRemaining = Math.max(1, p.jumpsRemaining);
              this.spawnCallout(ex, ey - 24, 'METEOR POGO!', '#ffd27a', 1.1);
            }

            this.totalHits += 1;
            if (hb.isOnBeat) this.onBeatHits += 1;
            this.comboHits += 1;
            this.comboDecayTimer = 140;
            p.resonance = Math.min(100, p.resonance + (hb.isOnBeat ? 8 : 4));

            this.hitstopFrames = Math.max(this.hitstopFrames, kb.hitstopFrames);
            this.screenShake = Math.max(this.screenShake, Math.min(14, kb.magnitude / 95));
            this.sound.playHitImpact(kb.magnitude, isTipper, hb.isOnBeat);

            const styleGain = 32 + (hb.isOnBeat ? 26 : 0) + (isTipper ? 18 : 0) + (hb.isMeteor ? 22 : 0);
            this.addStyle(styleGain);
            this.score += Math.round(
              (45 + kb.finalDamage * 4) * getStyleRankFromPoints(this.stylePoints).multiplier,
            );

            this.lastHitDebug = `LAST HIT: ${kb.finalDamage.toFixed(1)}% · KB ${Math.round(kb.magnitude)} · ${hb.beatRating}${isTipper ? ' · TIPPER' : ''}`;

            this.spawnBurst(ex, ey, isTipper ? '#ffd27a' : '#eef4ff', isTipper ? 12 : 7);
            if (hb.isOnBeat) {
              this.particles.push({
                x: ex,
                y: ey - 14,
                vx: (Math.random() - 0.5) * 40,
                vy: -95,
                size: 16,
                color: '#ffd27a',
                alpha: 1,
                life: 36,
                maxLife: 36,
                kind: 'note',
                text: '♪',
              });
            }
          }
        }
      }

      if (hb.life <= 0) this.hitboxes.splice(i, 1);
    }
  }

  private checkEnemyRingOut(enemyIdx: number): void {
    const e = this.enemies[enemyIdx];
    if (!e) return;
    const b = this.stage.blast;
    const outOfBounds =
      e.x + e.w < b.left || e.x > b.right || e.y + e.h < b.top || e.y > b.bottom;
    const bossDefeated = e.kind === 'boss' && e.hp <= 0;

    if (!outOfBounds && !bossDefeated) return;

    const bx = Math.max(40, Math.min(ARENA_WIDTH - 40, e.x + e.w / 2));
    const by = Math.max(40, Math.min(ARENA_HEIGHT - 40, e.y + e.h / 2));

    this.enemies.splice(enemyIdx, 1);
    this.ringOuts += 1;
    this.sound.playRingOut(true);
    this.screenShake = Math.max(this.screenShake, bossDefeated ? 20 : 14);
    this.hitstopFrames = Math.max(this.hitstopFrames, bossDefeated ? 12 : 6);

    // Dramatic Smash blast beam!
    this.particles.push({
      x: bx,
      y: by,
      vx: 0,
      vy: 0,
      size: 220,
      color: '#ffd27a',
      alpha: 1,
      life: 26,
      maxLife: 26,
      kind: 'blast',
      angle: Math.atan2(ARENA_HEIGHT / 2 - by, ARENA_WIDTH / 2 - bx),
    });
    this.spawnRing(bx, by, '#ffd27a', 170);
    this.spawnCallout(
      bx,
      by,
      bossDefeated ? 'COLOSSUS SHATTERED!' : 'RING-OUT KO!',
      '#ffd27a',
      bossDefeated ? 1.5 : 1.25,
    );

    const mult = getStyleRankFromPoints(this.stylePoints).multiplier;
    this.score += Math.round((bossDefeated ? 2400 : 450) * mult);
    this.addStyle(bossDefeated ? 220 : 110);
    this.player.resonance = Math.min(100, this.player.resonance + 22);

    // Reverb Nova pedal: pull nearby enemies toward the ring-out edge!
    if (this.chainStats.hasReverbNova) {
      this.spawnRing(bx, by, '#38bdf8', this.chainStats.reverbRadius);
      for (const other of this.enemies) {
        const ox = other.x + other.w / 2;
        const oy = other.y + other.h / 2;
        const dist = Math.hypot(bx - ox, by - oy);
        if (dist < this.chainStats.reverbRadius + 160 && dist > 1) {
          other.fracture += 18;
          other.vx += ((bx - ox) / dist) * 460;
          other.vy += ((by - oy) / dist) * 320 - 120;
          other.hitstun = Math.max(other.hitstun, 20);
        }
      }
    }

    // In Training Dojo, auto-respawn a fresh sparring partner
    if (this.mode === 'dojo' && this.enemies.length === 0) {
      this.spawnEnemy('knight', 840, 400);
    }
  }

  private checkPlayerBlastZone(): void {
    const p = this.player;
    const b = this.stage.blast;
    if (p.x + p.w < b.left || p.x > b.right || p.y + p.h < b.top || p.y > b.bottom) {
      this.sound.playRingOut(false);
      this.screenShake = 16;
      this.stylePoints = Math.max(0, this.stylePoints - 350);
      this.comboHits = 0;
      this.beatStreak = 0;

      if (this.mode !== 'dojo') {
        p.stocks -= 1;
      }

      if (p.stocks <= 0) {
        this.finishRun(false);
        return;
      }

      // Respawn on angel-stone platform drop-in
      p.x = this.stage.spawn.x;
      p.y = this.stage.spawn.y - 110;
      p.vx = 0;
      p.vy = 0;
      p.fracture = 0;
      p.hitstun = 0;
      p.invulnFrames = 110;
      p.jumpsRemaining = 2;
      p.grapple.active = false;
      this.spawnRing(p.x + p.w / 2, p.y + p.h / 2, '#5aaeff', 90);
      this.spawnCallout(p.x + p.w / 2, p.y - 20, `${p.stocks} STOCKS LEFT`, '#ef4444', 1.15);
    }
  }

  private checkChamberClear(): void {
    if (this.mode === 'dojo') return;
    if (this.enemies.length > 0) return;

    if (this.chamberClearDelay === 0) {
      this.chamberClearDelay = 68;
      this.spawnCallout(ARENA_WIDTH / 2, 240, 'CHAMBER CLEARED!', '#34d399', 1.35);
      this.score += Math.round(500 * getStyleRankFromPoints(this.stylePoints).multiplier);
      return;
    }

    this.chamberClearDelay -= 1;
    if (this.chamberClearDelay > 0) return;

    if (this.mode === 'daily' && this.chamber >= this.totalChambers) {
      this.finishRun(true);
      return;
    }

    // Trigger Guitar Pedalboard Draft!
    const shouldDraft =
      this.pedals.length < 6 && (this.mode === 'daily' || this.chamber % 2 === 1);
    if (shouldDraft) {
      this.awaitingDraft = true;
      const choices = this.rollPedalChoices(0);
      this.callbacks.onPedalDraft(choices, this.chamber + 1);
      this.emitHud();
    } else {
      this.loadChamber(this.chamber + 1, false);
      this.emitHud();
    }
  }

  private finishRun(victory: boolean): void {
    this.running = false;
    this.sound.stopTrack();
    const beatPct = this.totalHits > 0 ? Math.round((this.onBeatHits / this.totalHits) * 100) : 0;
    const summary: RunSummary = {
      mode: this.mode,
      seed: this.seed,
      victory,
      score: this.score,
      timeMs: Math.round(this.elapsedMs),
      chambersCleared: victory ? this.chamber : Math.max(0, this.chamber - 1),
      ringOuts: this.ringOuts,
      onBeatHits: this.onBeatHits,
      totalHits: this.totalHits,
      beatPct,
      perfectParries: this.perfectParries,
      maxRank: this.maxRank,
      pedals: [...this.pedals],
      ghostFrames: this.recordedGhost.slice(0, 1200),
    };
    this.emitHud();
    this.callbacks.onRunComplete(summary);
  }

  private moveWithPlatforms(
    ent: { x: number; y: number; vx: number; vy: number; w: number; h: number; grounded: boolean },
    dropThrough: boolean,
  ): void {
    const prevBottom = ent.y + ent.h;
    ent.x += ent.vx * FIXED_DT;
    ent.y += ent.vy * FIXED_DT;
    ent.grounded = false;

    for (const plat of this.stage.platforms) {
      if (plat.kind === 'crumble' && plat.crumbleTimer < 0) continue;
      if (plat.kind === 'pass' && dropThrough) continue;

      const withinX = ent.x + ent.w - 4 > plat.x && ent.x + 4 < plat.x + plat.w;
      if (withinX && ent.vy >= 0 && prevBottom <= plat.y + 12 && ent.y + ent.h >= plat.y) {
        ent.y = plat.y - ent.h;
        ent.vy = 0;
        ent.grounded = true;
        if (plat.kind === 'crumble' && plat.crumbleTimer === 0) {
          plat.crumbleTimer = plat.maxCrumble;
        }
      }
    }
  }

  private checkLedgeGrab(input: InputState): void {
    const p = this.player;
    if (p.grounded || p.vy < 0 || p.ledgeGrabCooldown > 0 || input.down || p.grapple.active) return;

    for (const plat of this.stage.platforms) {
      if (plat.kind !== 'solid') continue;
      // Left ledge
      if (
        Math.abs(p.x + p.w - plat.x) < 22 &&
        Math.abs(p.y - plat.y) < 34 &&
        p.facing === 1
      ) {
        p.onLedge = true;
        p.ledgeSide = 1;
        p.ledgeTimer = 0;
        p.x = plat.x - p.w + 4;
        p.y = plat.y + 4;
        p.invulnFrames = Math.max(p.invulnFrames, 18);
        return;
      }
      // Right ledge
      if (
        Math.abs(p.x - (plat.x + plat.w)) < 22 &&
        Math.abs(p.y - plat.y) < 34 &&
        p.facing === -1
      ) {
        p.onLedge = true;
        p.ledgeSide = -1;
        p.ledgeTimer = 0;
        p.x = plat.x + plat.w - 4;
        p.y = plat.y + 4;
        p.invulnFrames = Math.max(p.invulnFrames, 18);
        return;
      }
    }
  }

  private addStyle(pts: number): void {
    this.stylePoints = Math.min(1720, this.stylePoints + pts);
    const { rank } = getStyleRankFromPoints(this.stylePoints);
    if (rank !== this.styleRank) {
      this.styleRank = rank;
      this.sound.setStyleRank(rank);
      if (STYLE_RANKS.indexOf(rank) > STYLE_RANKS.indexOf(this.maxRank)) {
        this.maxRank = rank;
      }
    }
  }

  private updateStyleDecay(): void {
    if (this.comboDecayTimer > 0) {
      this.comboDecayTimer -= 1;
      if (this.comboDecayTimer === 0) this.comboHits = 0;
    }
    if (this.stylePoints > 0) {
      this.stylePoints = Math.max(0, this.stylePoints - (this.comboHits > 0 ? 0.32 : 0.88));
      const { rank } = getStyleRankFromPoints(this.stylePoints);
      if (rank !== this.styleRank) {
        this.styleRank = rank;
        this.sound.setStyleRank(rank);
      }
    }
  }

  private updateScarf(): void {
    const p = this.player;
    const anchorX = p.x + p.w / 2 - p.facing * 6;
    const anchorY = p.y + 18;
    p.scarfTrail[0] = { x: anchorX, y: anchorY };
    for (let i = 1; i < p.scarfTrail.length; i++) {
      const prev = p.scarfTrail[i - 1];
      const curr = p.scarfTrail[i];
      const targetX = prev.x - p.facing * 8 - p.vx * 0.012;
      const targetY = prev.y + 2 + Math.sin(this.tick * 0.24 + i * 0.8) * 2.2;
      curr.x += (targetX - curr.x) * 0.48;
      curr.y += (targetY - curr.y) * 0.48;
    }
  }

  private updateCamera(): void {
    const p = this.player;
    let sumX = p.x + p.w / 2;
    let sumY = p.y + p.h / 2;
    let count = 1;
    let maxSpread = 320;

    for (const e of this.enemies) {
      const ex = e.x + e.w / 2;
      const ey = e.y + e.h / 2;
      sumX += ex;
      sumY += ey;
      count += 1;
      maxSpread = Math.max(maxSpread, Math.hypot(ex - (p.x + p.w / 2), ey - (p.y + p.h / 2)));
    }

    const targetX = ARENA_WIDTH / 2 + ((sumX / count - ARENA_WIDTH / 2) * 0.22);
    const targetY = ARENA_HEIGHT / 2 + ((sumY / count - ARENA_HEIGHT / 2) * 0.16);
    const targetZoom = Math.max(0.86, Math.min(1.06, 1.08 - (maxSpread - 320) / 2600));

    this.camX += (targetX - this.camX) * 0.1;
    this.camY += (targetY - this.camY) * 0.1;
    this.camZoom += (targetZoom - this.camZoom) * 0.08;
    this.screenShake *= 0.84;
    if (this.screenShake < 0.25) this.screenShake = 0;
  }

  private updateGhost(): void {
    if (this.tick % 6 === 0 && this.recordedGhost.length < 1500) {
      const p = this.player;
      const action = p.attackTimer > 0 ? 1 : p.parryWindowFrames > 0 ? 2 : p.grapple.active ? 3 : 0;
      this.recordedGhost.push({
        t: this.tick,
        x: Math.round(p.x),
        y: Math.round(p.y),
        f: p.facing,
        a: action,
        c: this.chamber,
      });
    }

    if (this.showGhost && this.rivalGhost.length > 0) {
      const idx = Math.floor(this.tick / 6);
      const frame = this.rivalGhost[Math.min(idx, this.rivalGhost.length - 1)];
      this.currentGhostPose = frame && frame.c === this.chamber ? frame : null;
    } else {
      this.currentGhostPose = null;
    }
  }

  private spawnBurst(x: number, y: number, color: string, count: number): void {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2;
      const spd = 90 + Math.random() * 290;
      this.particles.push({
        x,
        y,
        vx: Math.cos(a) * spd,
        vy: Math.sin(a) * spd,
        size: 2.5 + Math.random() * 4,
        color,
        alpha: 1,
        life: 16 + Math.floor(Math.random() * 14),
        maxLife: 30,
        kind: 'spark',
      });
    }
  }

  private spawnRing(x: number, y: number, color: string, maxRadius: number): void {
    this.particles.push({
      x,
      y,
      vx: 0,
      vy: 0,
      size: 3,
      color,
      alpha: 0.92,
      life: 18,
      maxLife: 18,
      kind: 'ring',
      radius: 10,
      maxRadius,
    });
  }

  private spawnCallout(x: number, y: number, text: string, color: string, scale = 1): void {
    this.callouts.push({
      x,
      y,
      vy: -52,
      text,
      color,
      life: 52,
      maxLife: 52,
      scale,
    });
  }

  private updateParticles(dt: number): void {
    for (let i = this.particles.length - 1; i >= 0; i--) {
      const pt = this.particles[i];
      pt.life -= 1;
      pt.x += pt.vx * dt;
      pt.y += pt.vy * dt;
      pt.alpha = Math.max(0, pt.life / pt.maxLife);
      if (pt.kind === 'ring' && pt.maxRadius) {
        pt.radius = pt.maxRadius * (1 - pt.life / pt.maxLife);
      }
      if (pt.life <= 0) this.particles.splice(i, 1);
    }
  }

  private updateCallouts(dt: number): void {
    for (let i = this.callouts.length - 1; i >= 0; i--) {
      const c = this.callouts[i];
      c.life -= 1;
      c.y += c.vy * dt;
      c.vy *= 0.94;
      if (c.life <= 0) this.callouts.splice(i, 1);
    }
  }

  emitHud(): void {
    const style = getStyleRankFromPoints(this.stylePoints);
    const boss = this.enemies.find((e) => e.kind === 'boss');
    this.callbacks.onHudUpdate({
      mode: this.mode,
      chamber: this.chamber,
      totalChambers: this.totalChambers,
      stageName: this.stage.name,
      bpm: this.stage.bpm,
      keyLabel: this.stage.keyLabel,
      elapsedMs: this.elapsedMs,
      score: this.score,
      fracture: Math.round(this.player.fracture),
      stocks: this.player.stocks,
      maxStocks: this.player.maxStocks,
      shieldPct: Math.round(this.player.shieldHp),
      resonance: Math.round(this.player.resonance),
      styleRank: style.rank,
      styleProgress: Math.round(style.progress * 100),
      comboHits: this.comboHits,
      beatStreak: this.beatStreak,
      pedals: [...this.pedals],
      chainMultiplier: this.chainStats.multiplier,
      bossActive: Boolean(boss),
      bossName: boss?.name ?? '',
      bossPhase: boss?.bossPhase ?? 1,
      bossHpPct: boss ? Math.round((boss.hp / boss.maxHp) * 100) : 0,
      ghostActive: this.currentGhostPose !== null,
      lastBeatFeedback: this.lastBeatFeedback,
      lastHitDebug: this.lastHitDebug,
      showHitboxes: this.showHitboxes,
    });
  }
}
