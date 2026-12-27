import type { SoundEngine } from '../audio/SoundEngine';
import { ARENA_HEIGHT, ARENA_WIDTH, type GameEngine } from './gameEngine';
import type { AnchorPylon, EnemyEntity, FighterState, Platform } from './types';

interface CloudLayer {
  x: number;
  y: number;
  w: number;
  h: number;
  speed: number;
  alpha: number;
}

const CLOUDS: CloudLayer[] = [
  { x: 120, y: 120, w: 260, h: 38, speed: 9, alpha: 0.12 },
  { x: 540, y: 90, w: 340, h: 46, speed: 6, alpha: 0.09 },
  { x: 960, y: 165, w: 290, h: 40, speed: 11, alpha: 0.11 },
  { x: 260, y: 585, w: 420, h: 64, speed: 14, alpha: 0.14 },
  { x: 840, y: 615, w: 480, h: 70, speed: 10, alpha: 0.15 },
];

/**
 * Stylized 2.5D Floating Sky-Shrine Canvas Renderer.
 * Matches Sandy Music Lab's signature cobalt-navy + sunlit-gold visual world.
 */
export class GameRenderer {
  private ctx: CanvasRenderingContext2D;

  constructor(private canvas: HTMLCanvasElement) {
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Could not acquire 2D canvas context');
    this.ctx = context;
  }

  resize(cssWidth: number, cssHeight: number): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = Math.max(320, Math.floor(cssWidth * dpr));
    const h = Math.max(240, Math.floor(cssHeight * dpr));
    if (this.canvas.width !== w || this.canvas.height !== h) {
      this.canvas.width = w;
      this.canvas.height = h;
    }
  }

  render(engine: GameEngine, sound: SoundEngine): void {
    const ctx = this.ctx;
    const cw = this.canvas.width;
    const ch = this.canvas.height;
    const beatClock = sound.getBeatClock();
    const isPortrait = ch > cw * 1.05;

    ctx.save();
    // 1. Full-bleed atmospheric sky backdrop
    this.drawSkyBackdrop(ctx, cw, ch, engine);

    // Portrait-first smart framing: zoom cleanly into the player & action so mobile phones
    // fill the full screen instead of shrinking 1280x720 into a tiny letterboxed strip.
    let scale: number;
    let viewCamX = engine.camX;
    let viewCamY = engine.camY;
    let viewZoom = engine.camZoom;

    if (isPortrait) {
      scale = Math.max(cw / 680, ch / 1180);
      viewZoom = Math.max(0.95, Math.min(1.18, engine.camZoom * 1.04));
      // Follow player horizontally with gentle stage bounds, and shift slightly upward
      // so the arena sits cleanly above the mobile thumbstick & action cluster.
      const px = engine.player.x + engine.player.w / 2;
      const py = engine.player.y + engine.player.h / 2;
      viewCamX = Math.max(260, Math.min(ARENA_WIDTH - 260, px * 0.72 + engine.camX * 0.28));
      viewCamY = Math.max(240, Math.min(520, py * 0.55 + 390 * 0.45)) + 55;
    } else {
      scale = Math.min(cw / ARENA_WIDTH, ch / ARENA_HEIGHT);
    }

    // Apply spring camera + directional screen shake
    const shakeMag = engine.screenShake * engine.shakeScale;
    const sx = shakeMag > 0 ? (Math.random() - 0.5) * shakeMag * 2 : 0;
    const sy = shakeMag > 0 ? (Math.random() - 0.5) * shakeMag * 2 : 0;

    ctx.save();
    ctx.translate(cw / 2 + sx * scale, ch / 2 + sy * scale);
    ctx.scale(scale * viewZoom, scale * viewZoom);
    ctx.translate(-viewCamX, -viewCamY);

    // 2. Distant parallax sky-shrines & clouds
    this.drawDistantMonoliths(ctx, engine);

    // 3. Wind updraft ribbons
    this.drawWindZones(ctx, engine);

    // 4. Floating carved stone shrine platforms with beat-reactive gold runes
    for (const plat of engine.stage.platforms) {
      this.drawPlatform(ctx, plat, engine.beatPulse, engine.tick);
    }

    // 5. Sky Pylons & Resonant Shrine Bells
    for (const anchor of engine.stage.anchors) {
      this.drawAnchor(ctx, anchor, engine.beatPulse);
    }

    // 6. Live Rival Ghost (if active in current chamber)
    if (engine.currentGhostPose) {
      this.drawGhost(ctx, engine.currentGhostPose);
    }

    // 7. Rune Bombs
    for (const bomb of engine.bombs) {
      this.drawBomb(ctx, bomb, engine.tick);
    }

    // 8. Projectiles
    for (const pr of engine.projectiles) {
      ctx.save();
      ctx.shadowColor = pr.color;
      ctx.shadowBlur = 16;
      ctx.fillStyle = pr.color;
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath();
      ctx.arc(pr.x, pr.y, pr.radius * 0.45, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    // 9. Enemies & Colossus Warden Boss
    for (const enemy of engine.enemies) {
      this.drawEnemy(ctx, enemy, engine.tick);
    }

    // 10. Hookshot Grapple Chain
    if (engine.player.grapple.active) {
      this.drawGrappleChain(ctx, engine.player);
    }

    // 11. Vale Knight Player
    this.drawPlayer(ctx, engine.player, engine.equippedSkin, engine.beatPulse, engine.tick);

    // 12. Particles & Smear Arcs
    this.drawParticles(ctx, engine);

    // 13. Training Dojo Hitbox Overlay
    if (engine.showHitboxes) {
      this.drawHitboxOverlay(ctx, engine);
    }

    // 14. Floating Combat Callouts
    this.drawCallouts(ctx, engine);

    ctx.restore();

    // 15. Screen-space overlays (Beat Pocket Bar + Offstage indicator + Slow-Mo vignette)
    if (engine.running) {
      if (!isPortrait) {
        ctx.save();
        const offsetX = (cw - ARENA_WIDTH * scale) / 2;
        const offsetY = (ch - ARENA_HEIGHT * scale) / 2;
        ctx.translate(offsetX, offsetY);
        ctx.scale(scale, scale);
        this.drawOffstageBubble(ctx, engine.player);
        ctx.restore();
      }
      this.drawBeatPocketBar(ctx, cw, ch, isPortrait, beatClock.beatPhase, engine.beatPulse, engine.styleRank);
    }

    // Slow-Mo Minor Rift subtle cobalt edge vignette
    if (engine.slowMoFrames > 0) {
      const vig = ctx.createRadialGradient(cw / 2, ch / 2, Math.min(cw, ch) * 0.25, cw / 2, ch / 2, Math.max(cw, ch) * 0.65);
      vig.addColorStop(0, 'rgba(0, 126, 252, 0)');
      vig.addColorStop(1, 'rgba(0, 126, 252, 0.28)');
      ctx.fillStyle = vig;
      ctx.fillRect(0, 0, cw, ch);
    }

    ctx.restore();
  }

  private drawSkyBackdrop(
    ctx: CanvasRenderingContext2D,
    w: number,
    h: number,
    engine: GameEngine,
  ): void {
    const isBoss = engine.stage.isBossChamber;
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    if (isBoss) {
      grad.addColorStop(0, '#040a18');
      grad.addColorStop(0.52, '#0c1f42');
      grad.addColorStop(1, '#1c1830');
    } else {
      grad.addColorStop(0, '#040d1d');
      grad.addColorStop(0.55, '#092045');
      grad.addColorStop(1, '#112f5e');
    }
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    // Sunlit resonant celestial halo behind the sky-shrine
    const cx = w * 0.5;
    const cy = h * 0.36;
    const haloR = Math.min(w, h) * (0.32 + engine.beatPulse * 0.02);
    const halo = ctx.createRadialGradient(cx, cy, haloR * 0.08, cx, cy, haloR);
    halo.addColorStop(0, isBoss ? 'rgba(245, 179, 53, 0.24)' : 'rgba(255, 210, 122, 0.20)');
    halo.addColorStop(0.45, 'rgba(90, 174, 255, 0.08)');
    halo.addColorStop(1, 'rgba(4, 13, 29, 0)');
    ctx.fillStyle = halo;
    ctx.beginPath();
    ctx.arc(cx, cy, haloR, 0, Math.PI * 2);
    ctx.fill();

    // Subtle concentric golden astrolabe rings that pulse on beat
    ctx.save();
    ctx.strokeStyle = `rgba(245, 179, 53, ${0.08 + engine.beatPulse * 0.1})`;
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.arc(cx, cy, haloR * 0.58, 0, Math.PI * 2);
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(cx, cy, haloR * 0.82, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  private drawDistantMonoliths(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    // Silhouetted floating ancient ruins in parallax depth
    const t = engine.tick * 0.012;
    const spires = [
      { x: 140, y: 240, w: 64, h: 170, bob: 0 },
      { x: 1090, y: 215, w: 74, h: 195, bob: 2.1 },
      { x: 340, y: 155, w: 38, h: 95, bob: 1.2 },
      { x: 920, y: 145, w: 42, h: 105, bob: 3.4 },
    ];
    for (const s of spires) {
      const by = s.y + Math.sin(t + s.bob) * 8;
      ctx.fillStyle = 'rgba(7, 26, 56, 0.72)';
      ctx.beginPath();
      ctx.moveTo(s.x, by);
      ctx.lineTo(s.x + s.w, by);
      ctx.lineTo(s.x + s.w * 0.78, by + s.h);
      ctx.lineTo(s.x + s.w * 0.22, by + s.h * 0.86);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = `rgba(245, 179, 53, ${0.15 + engine.beatPulse * 0.15})`;
      ctx.fillRect(s.x + s.w * 0.45, by + 16, 4, s.h * 0.42);
    }

    // Drifting sky cloud ribbons
    for (const cl of CLOUDS) {
      const cx = ((cl.x + engine.tick * cl.speed * 0.03) % (ARENA_WIDTH + 480)) - 240;
      ctx.fillStyle = `rgba(186, 214, 255, ${cl.alpha})`;
      ctx.beginPath();
      ctx.roundRect(cx, cl.y, cl.w, cl.h, cl.h / 2);
      ctx.fill();
    }
  }

  private drawWindZones(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const wz of engine.stage.windZones) {
      if (!wz.active) continue;
      const g = ctx.createLinearGradient(wz.x, wz.y + wz.h, wz.x, wz.y);
      g.addColorStop(0, 'rgba(90, 174, 255, 0.02)');
      g.addColorStop(0.5, 'rgba(90, 174, 255, 0.16)');
      g.addColorStop(1, 'rgba(90, 174, 255, 0.02)');
      ctx.fillStyle = g;
      ctx.fillRect(wz.x, wz.y, wz.w, wz.h);

      ctx.strokeStyle = 'rgba(186, 224, 255, 0.35)';
      ctx.lineWidth = 2;
      for (let i = 0; i < 4; i++) {
        const lx = wz.x + 16 + i * ((wz.w - 32) / 3);
        const phase = ((engine.tick * 5 + i * 75) % wz.h);
        const ly = wz.y + wz.h - phase;
        ctx.beginPath();
        ctx.moveTo(lx, ly);
        ctx.lineTo(lx, Math.max(wz.y, ly - 38));
        ctx.stroke();
      }
    }
  }

  private drawPlatform(
    ctx: CanvasRenderingContext2D,
    plat: Platform,
    beatPulse: number,
    tick: number,
  ): void {
    if (plat.kind === 'crumble' && plat.crumbleTimer < 0) {
      // Faint ghost outline showing bridge will return
      ctx.save();
      ctx.strokeStyle = 'rgba(245, 179, 53, 0.22)';
      ctx.setLineDash([6, 6]);
      ctx.strokeRect(plat.x, plat.y, plat.w, plat.h);
      ctx.restore();
      return;
    }

    const shake = plat.kind === 'crumble' && plat.crumbleTimer > 0 ? Math.sin(tick * 1.4) * 3 : 0;
    const x = plat.x + shake;
    const y = plat.y;

    if (plat.kind === 'solid') {
      // Tapered floating sky-island carved stone underside
      const underGrad = ctx.createLinearGradient(x, y, x, y + plat.h + 56);
      underGrad.addColorStop(0, '#173463');
      underGrad.addColorStop(0.55, '#0c2042');
      underGrad.addColorStop(1, '#040d1d');
      ctx.fillStyle = underGrad;
      ctx.beginPath();
      ctx.moveTo(x, y);
      ctx.lineTo(x + plat.w, y);
      ctx.lineTo(x + plat.w - 28, y + plat.h + 18);
      ctx.lineTo(x + plat.w * 0.72, y + plat.h + 52);
      ctx.lineTo(x + plat.w * 0.28, y + plat.h + 48);
      ctx.lineTo(x + 28, y + plat.h + 18);
      ctx.closePath();
      ctx.fill();

      // Top carved marble/stone deck
      ctx.fillStyle = '#254a84';
      ctx.fillRect(x, y, plat.w, 12);

      // Beat-pulsing golden inlay trim
      ctx.fillStyle = `rgba(245, 179, 53, ${0.65 + beatPulse * 0.35})`;
      ctx.fillRect(x + 8, y + 12, plat.w - 16, 3);

      // Ledge gold markers (visual affordance for Smash ledge grabs!)
      ctx.fillStyle = '#ffd27a';
      ctx.fillRect(x, y, 10, 12);
      ctx.fillRect(x + plat.w - 10, y, 10, 12);

      // Fret-like carved architectural divisions along deck
      ctx.fillStyle = 'rgba(4, 13, 29, 0.32)';
      const segs = Math.max(4, Math.floor(plat.w / 110));
      for (let i = 1; i < segs; i++) {
        ctx.fillRect(x + (plat.w / segs) * i, y + 16, 2, 22);
      }
    } else if (plat.kind === 'pass') {
      ctx.fillStyle = '#1b3d72';
      ctx.beginPath();
      ctx.roundRect(x, y, plat.w, plat.h, 6);
      ctx.fill();
      ctx.fillStyle = `rgba(90, 174, 255, ${0.65 + beatPulse * 0.35})`;
      ctx.fillRect(x + 6, y, plat.w - 12, 4);
    } else {
      // Crumble stone bridge
      ctx.fillStyle = plat.crumbleTimer > 0 ? '#6e3a2d' : '#2a4673';
      ctx.beginPath();
      ctx.roundRect(x, y, plat.w, plat.h, 5);
      ctx.fill();
      ctx.strokeStyle = plat.crumbleTimer > 0 ? '#f97316' : '#ffd27a';
      ctx.lineWidth = 2;
      ctx.stroke();
    }
  }

  private drawAnchor(ctx: CanvasRenderingContext2D, anchor: AnchorPylon, beatPulse: number): void {
    const r = anchor.kind === 'bell' ? 20 : 14;
    ctx.save();
    ctx.translate(anchor.x, anchor.y);

    // Outer resonance ring
    ctx.strokeStyle = `rgba(255, 210, 122, ${0.32 + anchor.ringPulse * 0.6 + beatPulse * 0.25})`;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(0, 0, r + 7 + anchor.ringPulse * 10, 0, Math.PI * 2);
    ctx.stroke();

    if (anchor.kind === 'bell') {
      // Golden Shrine Resonance Bell (pogoable & grappleable!)
      ctx.fillStyle = '#f5b335';
      ctx.beginPath();
      ctx.arc(0, -4, 12, Math.PI, 0);
      ctx.lineTo(15, 11);
      ctx.lineTo(-15, 11);
      ctx.closePath();
      ctx.fill();
      ctx.fillStyle = '#ffd27a';
      ctx.beginPath();
      ctx.arc(0, 12, 4.5, 0, Math.PI * 2);
      ctx.fill();
    } else {
      // Diamond Sky Pylon (Hookshot anchor)
      ctx.rotate(Math.PI / 4);
      ctx.fillStyle = '#0c2246';
      ctx.strokeStyle = '#5aaeff';
      ctx.lineWidth = 2.5;
      ctx.fillRect(-10, -10, 20, 20);
      ctx.strokeRect(-10, -10, 20, 20);
      ctx.fillStyle = '#ffd27a';
      ctx.fillRect(-4, -4, 8, 8);
    }

    ctx.restore();
  }

  private drawGrappleChain(ctx: CanvasRenderingContext2D, player: FighterState): void {
    const sx = player.x + player.w / 2;
    const sy = player.y + player.h * 0.4;
    const gx = player.grapple.x;
    const gy = player.grapple.y;
    const dist = Math.hypot(gx - sx, gy - sy);
    const links = Math.max(4, Math.floor(dist / 16));

    ctx.save();
    ctx.strokeStyle = '#ffd27a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(sx, sy);
    ctx.lineTo(gx, gy);
    ctx.stroke();

    for (let i = 1; i < links; i++) {
      const t = i / links;
      const lx = sx + (gx - sx) * t;
      const ly = sy + (gy - sy) * t;
      ctx.fillStyle = i % 2 === 0 ? '#ffd27a' : '#5aaeff';
      ctx.beginPath();
      ctx.arc(lx, ly, 3.2, 0, Math.PI * 2);
      ctx.fill();
    }

    // Hookshot claw head
    ctx.fillStyle = '#ffd27a';
    ctx.beginPath();
    ctx.arc(gx, gy, 7, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  private drawPlayer(
    ctx: CanvasRenderingContext2D,
    p: FighterState,
    skin: 'default' | 'skin_solar' | 'skin_cobalt',
    beatPulse: number,
    tick: number,
  ): void {
    // Skin palette
    const palette =
      skin === 'skin_solar'
        ? { armor: '#ffd27a', trim: '#f97316', scarf: '#ef4444', blade: '#fff3c4' }
        : skin === 'skin_cobalt'
          ? { armor: '#7dd3fc', trim: '#007efc', scarf: '#38bdf8', blade: '#e0f2fe' }
          : { armor: '#eef4ff', trim: '#f5b335', scarf: '#007efc', blade: '#ffd27a' };

    // Flowing multi-segment cloak / scarf
    ctx.save();
    ctx.strokeStyle = palette.scarf;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < p.scarfTrail.length - 1; i++) {
      ctx.lineWidth = Math.max(2, 9 - i * 1.3);
      ctx.beginPath();
      ctx.moveTo(p.scarfTrail[i].x, p.scarfTrail[i].y);
      ctx.lineTo(p.scarfTrail[i + 1].x, p.scarfTrail[i + 1].y);
      ctx.stroke();
    }
    ctx.restore();

    ctx.save();
    const cx = p.x + p.w / 2;
    const by = p.y + p.h;
    ctx.translate(cx, by);
    ctx.scale(p.squashX * p.facing, p.squashY);

    if (p.invulnFrames > 0 && Math.floor(tick / 3) % 2 === 0) {
      ctx.globalAlpha = 0.55;
    }

    // Boots / stride legs
    const stride = p.grounded && Math.abs(p.vx) > 25 ? Math.sin(tick * 0.42) * 8 : 0;
    ctx.fillStyle = '#0c2246';
    ctx.fillRect(-9 + stride * 0.5, -15, 7, 15);
    ctx.fillRect(2 - stride * 0.5, -15, 7, 15);

    // Armored tunic torso
    ctx.fillStyle = palette.armor;
    ctx.beginPath();
    ctx.roundRect(-12, -40, 24, 28, 6);
    ctx.fill();

    // Golden crest chestplate emblem
    ctx.fillStyle = palette.trim;
    ctx.beginPath();
    ctx.moveTo(0, -36);
    ctx.lineTo(7, -28);
    ctx.lineTo(0, -18);
    ctx.lineTo(-7, -28);
    ctx.closePath();
    ctx.fill();

    // Knight helm + visor + sunlit plume
    ctx.fillStyle = '#0c2246';
    ctx.beginPath();
    ctx.arc(0, -47, 11, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = palette.armor;
    ctx.beginPath();
    ctx.arc(0, -48, 10, Math.PI * 1.05, Math.PI * 2.05);
    ctx.fill();
    // Visor glow
    ctx.fillStyle = '#5aaeff';
    ctx.fillRect(2, -49, 8, 3.5);

    // Resonant Greatsword / Tuning Blade held at side or mid-swing
    ctx.save();
    const swingAngle =
      p.attackTimer > 0
        ? p.attackKind === 'pogo_spike'
          ? 1.55
          : p.attackKind === 'up_air'
            ? -1.45
            : -0.9 + (1 - p.attackTimer / 14) * 2.4
        : -0.55 + Math.sin(tick * 0.1) * 0.04;
    ctx.translate(6, -28);
    ctx.rotate(swingAngle);
    ctx.fillStyle = palette.blade;
    ctx.shadowColor = palette.trim;
    ctx.shadowBlur = 8 + beatPulse * 10;
    ctx.beginPath();
    ctx.moveTo(0, -3);
    ctx.lineTo(36, -5);
    ctx.lineTo(44, 0);
    ctx.lineTo(36, 5);
    ctx.lineTo(0, 3);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = palette.trim;
    ctx.fillRect(-3, -8, 5, 16);
    ctx.restore();

    ctx.restore();

    // Aegis Shield translucent bubble (shrinks as shield HP drains, flashes bright gold during Parry window)
    if (p.shieldActive || p.parryWindowFrames > 0) {
      const r = 20 + (p.shieldHp / 100) * 24;
      const isParry = p.parryWindowFrames > 0;
      ctx.save();
      ctx.fillStyle = isParry ? 'rgba(255, 210, 122, 0.36)' : 'rgba(90, 174, 255, 0.22)';
      ctx.strokeStyle = isParry ? '#ffd27a' : '#5aaeff';
      ctx.lineWidth = isParry ? 3.5 : 2;
      ctx.beginPath();
      ctx.arc(p.x + p.w / 2, p.y + p.h / 2, r, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
      ctx.restore();
    }
  }

  private drawEnemy(ctx: CanvasRenderingContext2D, e: EnemyEntity, tick: number): void {
    const cx = e.x + e.w / 2;
    const cy = e.y + e.h / 2;
    const flash = e.flashFrames > 0;
    const telegraph = e.aiState === 'telegraph';

    ctx.save();
    ctx.translate(cx, cy);

    if (e.kind === 'boss') {
      // METRONOME COLOSSUS — towering geometric sky-construct with swinging pendulum core!
      const bob = Math.sin(tick * 0.08) * 5;
      ctx.translate(0, bob);

      // Outer floating armor ring
      ctx.strokeStyle = e.bossPhase === 2 ? '#f97316' : '#f5b335';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.arc(0, 0, 56, 0, Math.PI * 2);
      ctx.stroke();

      // Construct diamond monolith body
      ctx.fillStyle = flash ? '#ffffff' : telegraph ? '#f97316' : '#132a52';
      ctx.strokeStyle = '#ffd27a';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(0, -54);
      ctx.lineTo(44, 0);
      ctx.lineTo(0, 54);
      ctx.lineTo(-44, 0);
      ctx.closePath();
      ctx.fill();
      ctx.stroke();

      // Swinging golden metronome pendulum arm
      const swing = Math.sin(tick * (e.bossPhase === 2 ? 0.16 : 0.1)) * 0.72;
      ctx.save();
      ctx.rotate(swing);
      ctx.strokeStyle = '#ffd27a';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(0, 22);
      ctx.lineTo(0, -40);
      ctx.stroke();
      ctx.fillStyle = e.bossPhase === 2 ? '#ef4444' : '#5aaeff';
      ctx.beginPath();
      ctx.arc(0, -24, 9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    } else if (e.kind === 'golem') {
      // Hulking Bass Golem with visible armor plates
      ctx.fillStyle = flash ? '#ffffff' : telegraph ? '#f97316' : '#263b5e';
      ctx.beginPath();
      ctx.roundRect(-e.w / 2, -e.h / 2, e.w, e.h, 10);
      ctx.fill();
      ctx.strokeStyle = e.armor > 0 ? '#ffd27a' : '#5aaeff';
      ctx.lineWidth = e.armor > 0 ? 4 : 2;
      ctx.stroke();

      // Visor eye
      ctx.fillStyle = telegraph ? '#ffd27a' : '#ef4444';
      ctx.fillRect(e.facing * 8 - 8, -14, 16, 6);
    } else if (e.kind === 'imp') {
      // Winged Staccato Imp
      const flap = Math.sin(tick * 0.5) * 10;
      ctx.fillStyle = flash ? '#ffffff' : telegraph ? '#ffd27a' : '#e11d48';
      ctx.beginPath();
      ctx.moveTo(-14, 0);
      ctx.lineTo(-26, -12 + flap);
      ctx.lineTo(-8, -8);
      ctx.lineTo(0, -18);
      ctx.lineTo(8, -8);
      ctx.lineTo(26, -12 + flap);
      ctx.lineTo(14, 0);
      ctx.lineTo(0, 16);
      ctx.closePath();
      ctx.fill();
    } else if (e.kind === 'archer') {
      // Floating Resonance Archer
      ctx.fillStyle = flash ? '#ffffff' : telegraph ? '#ffd27a' : '#1d4ed8';
      ctx.beginPath();
      ctx.moveTo(0, -24);
      ctx.lineTo(16, 4);
      ctx.lineTo(0, 24);
      ctx.lineTo(-16, 4);
      ctx.closePath();
      ctx.fill();
      ctx.strokeStyle = '#93c5fd';
      ctx.lineWidth = 2;
      ctx.stroke();
    } else {
      // Sentinel Knight
      ctx.fillStyle = flash ? '#ffffff' : telegraph ? '#f97316' : '#334e7b';
      ctx.beginPath();
      ctx.roundRect(-e.w / 2, -e.h / 2, e.w, e.h, 8);
      ctx.fill();
      ctx.fillStyle = telegraph ? '#ffd27a' : '#f43f5e';
      ctx.fillRect(e.facing * 5 - 6, -16, 12, 4);
    }

    // Telegraph warning exclamation ring
    if (telegraph) {
      ctx.strokeStyle = '#ffd27a';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(0, -e.h / 2 - 14, 7, 0, Math.PI * 2);
      ctx.stroke();
    }

    // Tempo-Break stunned stars
    if (e.stunnedFrames > 0) {
      ctx.fillStyle = '#ffd27a';
      ctx.font = '800 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillText('STUNNED', 0, -e.h / 2 - 22);
    }

    // Smash Fracture % badge above every non-boss enemy
    if (e.kind !== 'boss') {
      const pct = Math.round(e.fracture);
      const labelOffset = (e.id % 2) * 14;
      ctx.font = '800 13px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.fillStyle = pct >= 90 ? '#ef4444' : pct >= 45 ? '#ffd27a' : '#eef4ff';
      ctx.fillText(`${pct}%`, 0, -e.h / 2 - 8 - labelOffset);
      if (e.armor > 0) {
        ctx.fillStyle = '#5aaeff';
        ctx.fillText('◆'.repeat(e.armor), 0, -e.h / 2 - 22 - labelOffset);
      }
    }

    ctx.restore();
  }

  private drawBomb(ctx: CanvasRenderingContext2D, bomb: { x: number; y: number; radius: number; fuseFrames: number; maxFuse: number }, tick: number): void {
    const urgent = bomb.fuseFrames < 42 && Math.floor(tick / 4) % 2 === 0;
    ctx.save();
    ctx.translate(bomb.x, bomb.y);
    ctx.shadowColor = urgent ? '#f97316' : '#5aaeff';
    ctx.shadowBlur = 16;
    ctx.fillStyle = urgent ? '#f97316' : '#007efc';
    ctx.beginPath();
    ctx.arc(0, 0, bomb.radius, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#ffd27a';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Inner rune diamond
    ctx.fillStyle = '#eef4ff';
    ctx.beginPath();
    ctx.moveTo(0, -6);
    ctx.lineTo(6, 0);
    ctx.lineTo(0, 6);
    ctx.lineTo(-6, 0);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  private drawGhost(ctx: CanvasRenderingContext2D, ghost: { x: number; y: number; f: 1 | -1 }): void {
    ctx.save();
    ctx.globalAlpha = 0.38;
    ctx.translate(ghost.x + 17, ghost.y + 54);
    ctx.scale(ghost.f, 1);
    ctx.fillStyle = '#34d399';
    ctx.beginPath();
    ctx.roundRect(-12, -40, 24, 34, 6);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, -47, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.font = '700 10px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.scale(ghost.f, 1);
    ctx.fillText('GHOST', 0, -62);
    ctx.restore();
  }

  private drawParticles(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const pt of engine.particles) {
      ctx.save();
      ctx.globalAlpha = pt.alpha;
      if (pt.kind === 'ring' && pt.radius) {
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 3;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.radius, 0, Math.PI * 2);
        ctx.stroke();
      } else if (pt.kind === 'smear') {
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.angle ?? 0);
        ctx.strokeStyle = pt.color;
        ctx.lineWidth = 8 * pt.alpha;
        ctx.lineCap = 'round';
        ctx.beginPath();
        ctx.arc(0, 0, pt.size, -0.95, 0.95);
        ctx.stroke();
      } else if (pt.kind === 'blast') {
        ctx.translate(pt.x, pt.y);
        ctx.rotate(pt.angle ?? 0);
        const grad = ctx.createLinearGradient(0, 0, 320, 0);
        grad.addColorStop(0, 'rgba(255, 210, 122, 0.95)');
        grad.addColorStop(0.5, 'rgba(90, 174, 255, 0.5)');
        grad.addColorStop(1, 'rgba(90, 174, 255, 0)');
        ctx.fillStyle = grad;
        ctx.beginPath();
        ctx.moveTo(0, -18);
        ctx.lineTo(320, -78);
        ctx.lineTo(320, 78);
        ctx.lineTo(0, 18);
        ctx.closePath();
        ctx.fill();
      } else if (pt.kind === 'note' && pt.text) {
        ctx.fillStyle = pt.color;
        ctx.font = '800 20px "Plus Jakarta Sans", sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText(pt.text, pt.x, pt.y);
      } else {
        ctx.fillStyle = pt.color;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, pt.size, 0, Math.PI * 2);
        ctx.fill();
      }
      ctx.restore();
    }
  }

  private drawHitboxOverlay(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    // Player hurtbox
    ctx.save();
    ctx.strokeStyle = 'rgba(52, 211, 153, 0.85)';
    ctx.lineWidth = 2;
    ctx.strokeRect(engine.player.x, engine.player.y, engine.player.w, engine.player.h);

    // Active attack hitboxes
    for (const hb of engine.hitboxes) {
      ctx.fillStyle = hb.isOnBeat ? 'rgba(245, 179, 53, 0.28)' : 'rgba(90, 174, 255, 0.25)';
      ctx.strokeStyle = hb.isOnBeat ? '#ffd27a' : '#5aaeff';
      ctx.lineWidth = 2;
      ctx.fillRect(hb.x, hb.y, hb.w, hb.h);
      ctx.strokeRect(hb.x, hb.y, hb.w, hb.h);
    }
    ctx.restore();
  }

  private drawCallouts(ctx: CanvasRenderingContext2D, engine: GameEngine): void {
    for (const c of engine.callouts) {
      ctx.save();
      ctx.globalAlpha = Math.min(1, (c.life / c.maxLife) * 1.4);
      ctx.font = `800 ${Math.round(16 * c.scale)}px "JetBrains Mono", monospace`;
      ctx.textAlign = 'center';
      ctx.fillStyle = '#040d1d';
      ctx.fillText(c.text, c.x + 2, c.y + 2);
      ctx.fillStyle = c.color;
      ctx.fillText(c.text, c.x, c.y);
      ctx.restore();
    }
  }

  private drawOffstageBubble(ctx: CanvasRenderingContext2D, p: FighterState): void {
    const px = p.x + p.w / 2;
    const py = p.y + p.h / 2;
    if (px >= 10 && px <= ARENA_WIDTH - 10 && py >= 10 && py <= ARENA_HEIGHT - 10) return;

    const bx = Math.max(46, Math.min(ARENA_WIDTH - 46, px));
    const by = Math.max(46, Math.min(ARENA_HEIGHT - 46, py));
    ctx.save();
    ctx.fillStyle = 'rgba(4, 13, 29, 0.85)';
    ctx.strokeStyle = '#ffd27a';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(bx, by, 26, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.fillStyle = '#ffd27a';
    ctx.font = '800 12px "JetBrains Mono", monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`${Math.round(p.fracture)}%`, bx, by + 4);
    ctx.restore();
  }

  /**
   * Subtle Hi-Fi RUSH-inspired converging golden beat indicator positioned cleanly in screen space.
   */
  private drawBeatPocketBar(
    ctx: CanvasRenderingContext2D,
    cw: number,
    ch: number,
    isPortrait: boolean,
    beatPhase: number,
    beatPulse: number,
    rank: string,
  ): void {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cx = cw / 2;
    const y = isPortrait ? ch * 0.22 : ch - 84 * dpr;
    const trackHalf = (isPortrait ? 86 : 112) * dpr;

    ctx.save();
    ctx.strokeStyle = 'rgba(166, 198, 245, 0.26)';
    ctx.lineWidth = 2 * dpr;
    ctx.beginPath();
    ctx.moveTo(cx - trackHalf, y);
    ctx.lineTo(cx + trackHalf, y);
    ctx.stroke();

    const dist = (1 - beatPhase) * trackHalf;
    const tickAlpha = 0.28 + beatPhase * 0.72;
    ctx.fillStyle = `rgba(255, 210, 122, ${tickAlpha})`;
    ctx.fillRect(cx - dist - 2 * dpr, y - 7 * dpr, 4 * dpr, 14 * dpr);
    ctx.fillRect(cx + dist - 2 * dpr, y - 7 * dpr, 4 * dpr, 14 * dpr);

    const dSize = (8 + beatPulse * 4) * dpr;
    ctx.translate(cx, y);
    ctx.rotate(Math.PI / 4);
    ctx.fillStyle = rank === 'S' || rank === 'SS' || rank === 'SSS' ? '#ffd27a' : '#5aaeff';
    ctx.shadowColor = '#ffd27a';
    ctx.shadowBlur = (10 + beatPulse * 14) * dpr;
    ctx.fillRect(-dSize / 2, -dSize / 2, dSize, dSize);
    ctx.restore();
  }
}
