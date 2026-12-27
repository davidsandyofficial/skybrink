import { SoundEngine } from '../audio/SoundEngine';
import { getSiteConfig } from '../config/siteConfig';
import { ARENA_HEIGHT, ARENA_WIDTH, FIXED_DT, GameEngine } from '../engine/gameEngine';
import { computeSignalChainStats, PEDAL_BY_ID } from '../engine/pedals';
import { getDailySetlistSeed } from '../engine/prng';
import { GameRenderer } from '../engine/renderer';
import { ThreeGameRenderer } from '../engine/threeRenderer';
import type {
  ChallengePayload,
  GameMode,
  HudSnapshot,
  InputState,
  PedalDefinition,
  PlayerProfile,
  RunSummary,
  UserSettings,
} from '../engine/types';
import { decodeChallenge, encodeChallenge } from '../services/challengeCodec';
import { buildChallengeShareUrl, CloudSyncService } from '../services/cloudSync';
import {
  equipCosmetic,
  getStoreCatalog,
  initiatePurchase,
  isStoreInLiveStripeMode,
  mountLobbyAdSlot,
  processCheckoutReturnUrl,
} from '../services/monetization';
import {
  loadBestDaily,
  loadBestEndless,
  loadProfile,
  loadSettings,
  saveBestDaily,
  saveBestEndless,
  saveSettings,
} from '../services/storage';

interface ActiveRenderer {
  resize: (w: number, h: number) => void;
  render: (engine: GameEngine, sound: SoundEngine) => void;
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function formatTime(ms: number): string {
  const totalSec = Math.max(0, ms / 1000);
  const mins = Math.floor(totalSec / 60);
  const secs = Math.floor(totalSec % 60);
  const tenths = Math.floor((totalSec - Math.floor(totalSec)) * 10);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}.${tenths}`;
}

export class AppController {
  private sound = new SoundEngine();
  private cloud = new CloudSyncService();
  private engine: GameEngine;
  private renderer: ActiveRenderer;

  private settings: UserSettings;
  private profile: PlayerProfile;
  private dailySeed = getDailySetlistSeed();
  private loadedChallenge: ChallengePayload | null = null;
  private lastRunSummary: RunSummary | null = null;
  private lastChallengeCode: string | null = null;
  private activeLbTab: 'daily' | 'endless' = 'daily';
  private draftRerollCount = 0;
  private selectedBoardSlot: number | null = null;

  // Input state
  private keys = new Set<string>();
  private touchActive = new Set<string>();
  private activeTouchPointers = new Map<number, string>();
  private stickPointerId: number | null = null;
  private stickAxis = { x: 0, y: 0 };
  private queuedPresses = new Set<string>();
  private pointerWorld = { x: ARENA_WIDTH / 2, y: ARENA_HEIGHT / 2, active: false };
  private prevGamepadButtons: boolean[] = [];

  // RAF loop
  private rafId: number | null = null;
  private lastFrameTime = 0;
  private accumulator = 0;
  private hiddenByBrowser = false;

  // DOM Elements
  private canvas: HTMLCanvasElement;
  private stageShell: HTMLElement;
  private hudLayer: HTMLElement;
  private titleOverlay: HTMLElement;
  private pedalOverlay: HTMLElement;
  private pauseOverlay: HTMLElement;
  private summaryOverlay: HTMLElement;
  private touchControls: HTMLElement;

  constructor() {
    this.settings = loadSettings();
    processCheckoutReturnUrl();
    this.profile = loadProfile();

    this.canvas = document.getElementById('game-canvas') as HTMLCanvasElement;
    const hudCanvas = document.getElementById('hud-canvas') as HTMLCanvasElement;
    this.stageShell = document.getElementById('stage-shell') as HTMLElement;
    this.hudLayer = document.getElementById('hud-layer') as HTMLElement;
    this.titleOverlay = document.getElementById('title-overlay') as HTMLElement;
    this.pedalOverlay = document.getElementById('pedal-overlay') as HTMLElement;
    this.pauseOverlay = document.getElementById('pause-overlay') as HTMLElement;
    this.summaryOverlay = document.getElementById('summary-overlay') as HTMLElement;
    this.touchControls = document.getElementById('touch-controls') as HTMLElement;

    try {
      this.renderer = new ThreeGameRenderer(this.canvas, hudCanvas);
    } catch {
      this.renderer = new GameRenderer(this.canvas);
    }
    this.engine = new GameEngine(this.sound, {
      onPedalDraft: (choices, nextChamber) => this.openPedalDraft(choices, nextChamber),
      onRunComplete: (summary) => void this.handleRunComplete(summary),
      onHudUpdate: (snap) => this.renderHud(snap),
    });

    this.applySettingsAndProfile();
    this.parseUrlParams();
    this.bindUiEvents();
    this.bindInputEvents();
    this.setupDialogFallbacks();
    this.setupBackgroundPause();
    this.refreshTitleCards();
    this.handleResize();
    this.startLoop();
  }

  private applySettingsAndProfile(): void {
    const prefersReducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    this.sound.setVolume(this.settings.volume);
    this.sound.setMuted(this.settings.muted);
    this.sound.setAudioOffsetMs(this.settings.audioOffsetMs);
    this.sound.setChimePack(this.profile.equippedChime);

    this.engine.shakeScale = prefersReducedMotion ? 0 : this.settings.shakeScale;
    this.engine.showGhost = this.settings.showGhost;
    this.engine.equippedSkin = this.profile.equippedSkin;

    const muteLabel = document.getElementById('mute-icon');
    if (muteLabel) muteLabel.textContent = this.settings.muted ? 'MUTED' : 'SFX ON';

    const authLabel = document.getElementById('auth-label');
    if (authLabel) {
      authLabel.textContent = this.profile.displayName || 'Sign In';
    }

    const founderNav = document.getElementById('founder-badge-nav');
    if (founderNav) founderNav.hidden = !this.profile.founderPass;

    const adSlot = document.getElementById('lobby-ad-slot');
    if (adSlot) mountLobbyAdSlot(adSlot, this.profile);
  }

  private parseUrlParams(): void {
    const params = new URLSearchParams(window.location.search);
    if (params.get('embed') === '1') {
      document.body.classList.add('embed-mode');
    }
    const chToken = params.get('challenge');
    if (chToken) {
      const decoded = decodeChallenge(chToken);
      if (decoded) {
        this.loadedChallenge = decoded;
        const banner = document.getElementById('challenge-banner');
        const title = document.getElementById('challenge-banner-title');
        const meta = document.getElementById('challenge-banner-meta');
        if (banner && title && meta) {
          banner.hidden = false;
          title.textContent = `CHALLENGE VS ${decoded.player.toUpperCase()}`;
          meta.textContent = `${decoded.score.toLocaleString()} PTS · ${formatTime(decoded.timeMs)} · ${decoded.beatPct}% On-Beat (${decoded.rank})`;
        }
      }
    }
  }

  private refreshTitleCards(): void {
    const seedEl = document.getElementById('daily-seed-label');
    if (seedEl) seedEl.textContent = this.dailySeed;

    const dailyBest = loadBestDaily(this.dailySeed);
    const dailyBestEl = document.getElementById('daily-best-label');
    if (dailyBestEl) {
      dailyBestEl.textContent = dailyBest
        ? `Best: ${dailyBest.score.toLocaleString()} pts (${formatTime(dailyBest.timeMs)})`
        : 'Best: Unplayed today';
    }

    const endBest = loadBestEndless();
    const endBestEl = document.getElementById('endless-best-label');
    if (endBestEl) {
      endBestEl.textContent = endBest
        ? `Best: Wave ${endBest.wave} · ${endBest.score.toLocaleString()} pts`
        : 'Best Wave: —';
    }
  }

  private startMode(mode: GameMode, challenge?: ChallengePayload | null): void {
    this.sound.unlock();
    const useSeed = challenge?.seed || (mode === 'daily' ? this.dailySeed : `CRUCIBLE-${Date.now()}`);
    this.draftRerollCount = 0;

    this.titleOverlay.hidden = true;
    this.pedalOverlay.hidden = true;
    this.pauseOverlay.hidden = true;
    this.summaryOverlay.hidden = true;
    this.hudLayer.hidden = false;

    const dojoBar = document.getElementById('dojo-toolbar');
    if (dojoBar) dojoBar.hidden = mode !== 'dojo';

    this.syncTouchControlsVisibility(true);

    this.engine.startRun(mode, useSeed, challenge ?? null);
  }

  private isTouchEnvironment(): boolean {
    return (
      window.matchMedia('(pointer: coarse)').matches ||
      'ontouchstart' in window ||
      navigator.maxTouchPoints > 0 ||
      window.innerWidth <= 900
    );
  }

  private syncTouchControlsVisibility(inMatch: boolean): void {
    this.touchControls.hidden = !(inMatch && this.isTouchEnvironment());
  }

  private openPedalDraft(choices: PedalDefinition[], nextChamber: number): void {
    this.pedalOverlay.hidden = false;
    this.selectedBoardSlot = null;

    const nextEl = document.getElementById('draft-chamber-next');
    if (nextEl) {
      nextEl.textContent =
        this.engine.mode === 'daily'
          ? `NEXT: CHAMBER ${nextChamber} / 7`
          : `NEXT: WAVE ${nextChamber}`;
    }

    // Opt-in Rewarded Reroll strictly in Endless mode (never ranked Daily Setlist!)
    const rerollBtn = document.getElementById('btn-reroll-pedals') as HTMLButtonElement | null;
    if (rerollBtn) {
      rerollBtn.hidden = this.engine.mode !== 'endless' || this.draftRerollCount >= 1;
    }

    const choicesHost = document.getElementById('pedal-choices');
    if (choicesHost) {
      choicesHost.innerHTML = choices
        .map(
          (p) => `
          <button type="button" class="pedal-choice" data-pedal-id="${p.id}">
            <div class="pedal-stomp-top">
              <span class="pedal-type">${p.category} · ${p.shortLabel}</span>
              <span class="pedal-led" style="background:${p.color};box-shadow:0 0 10px ${p.color}"></span>
            </div>
            <h3 class="pedal-name">${escapeHtml(p.name)}</h3>
            <p class="pedal-desc">${escapeHtml(p.description)}</p>
            <div class="pedal-synergy">${escapeHtml(p.synergyHint)}</div>
          </button>`,
        )
        .join('');

      choicesHost.querySelectorAll<HTMLButtonElement>('.pedal-choice').forEach((btn) => {
        btn.addEventListener('click', () => {
          const id = btn.dataset.pedalId as PedalDefinition['id'];
          this.pedalOverlay.hidden = true;
          this.engine.selectPedal(id);
        });
      });
    }

    this.renderDraftBoardSlots();
  }

  private renderDraftBoardSlots(): void {
    const slotsHost = document.getElementById('draft-board-slots');
    const bonusEl = document.getElementById('draft-chain-bonus');
    if (!slotsHost) return;

    const stats = computeSignalChainStats(this.engine.pedals);
    if (bonusEl) {
      bonusEl.textContent = `Chain Resonance ×${stats.multiplier.toFixed(2)} (${stats.harmonicLinks} harmonic links)`;
    }

    const cells: string[] = [];
    for (let i = 0; i < 6; i++) {
      const id = this.engine.pedals[i];
      if (id) {
        const def = PEDAL_BY_ID[id];
        const sel = this.selectedBoardSlot === i ? ' selected' : '';
        cells.push(`
          <button type="button" class="board-slot filled${sel}" data-slot="${i}">
            <span style="color:${def.color}">#${i + 1} ${def.category}</span>
            <strong>${escapeHtml(def.name)}</strong>
          </button>`);
      } else {
        cells.push(`<div class="board-slot"><span>SLOT #${i + 1}</span><span>Empty</span></div>`);
      }
    }
    slotsHost.innerHTML = cells.join('');

    slotsHost.querySelectorAll<HTMLButtonElement>('.board-slot.filled').forEach((btn) => {
      btn.addEventListener('click', () => {
        const idx = Number(btn.dataset.slot);
        if (this.selectedBoardSlot === null) {
          this.selectedBoardSlot = idx;
        } else {
          this.engine.swapPedals(this.selectedBoardSlot, idx);
          this.selectedBoardSlot = null;
        }
        this.renderDraftBoardSlots();
      });
    });
  }

  private async handleRunComplete(summary: RunSummary): Promise<void> {
    this.lastRunSummary = summary;
    this.touchControls.hidden = true;
    this.pedalOverlay.hidden = true;
    this.summaryOverlay.hidden = false;

    if (summary.mode === 'daily') {
      saveBestDaily(summary.seed, summary.score, summary.timeMs);
    } else if (summary.mode === 'endless') {
      saveBestEndless(summary.chambersCleared + 1, summary.score);
    }

    const entry = await this.cloud.submitRun(summary, this.settings.playerName || 'ValeKnight');
    this.lastChallengeCode =
      entry.challengeCode ??
      encodeChallenge({
        v: 1,
        seed: summary.seed,
        mode: summary.mode,
        player: this.settings.playerName || 'ValeKnight',
        score: summary.score,
        timeMs: summary.timeMs,
        beatPct: summary.beatPct,
        rank: summary.maxRank,
        frames: summary.ghostFrames,
      });

    const kicker = document.getElementById('summary-kicker');
    const title = document.getElementById('summary-title');
    const medal = document.getElementById('summary-medal');
    if (kicker) kicker.textContent = summary.mode === 'daily' ? `DAILY SETLIST · ${summary.seed}` : 'TEMPO CRUCIBLE';
    if (title) title.textContent = summary.victory ? 'Sky-Shrine Conquered!' : 'Knocked Into the Abyss';
    if (medal) medal.textContent = summary.maxRank;

    const setText = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };
    setText('sum-score', summary.score.toLocaleString());
    setText('sum-time', formatTime(summary.timeMs));
    setText('sum-kos', String(summary.ringOuts));
    setText('sum-beat', `${summary.beatPct}%`);
    setText('sum-parries', String(summary.perfectParries));
    setText('sum-rank', summary.maxRank);

    // Rewarded Ad Revive strictly for Endless mode, once per run
    const reviveBar = document.getElementById('summary-revive-bar');
    if (reviveBar) {
      reviveBar.hidden = !(summary.mode === 'endless' && !summary.victory && !this.engine.reviveUsed);
    }

    const toast = document.getElementById('share-toast');
    if (toast) toast.textContent = '';
    this.refreshTitleCards();
  }

  private renderHud(snap: HudSnapshot): void {
    const set = (id: string, val: string) => {
      const el = document.getElementById(id);
      if (el) el.textContent = val;
    };

    set(
      'hud-mode-label',
      snap.mode === 'daily' ? 'DAILY SETLIST' : snap.mode === 'endless' ? 'TEMPO CRUCIBLE' : 'TRAINING DOJO',
    );
    set(
      'hud-chamber',
      snap.mode === 'daily'
        ? `Chamber ${snap.chamber} / ${snap.totalChambers}`
        : snap.mode === 'endless'
          ? `Wave ${snap.chamber}`
          : 'Dojo Lab',
    );
    set('hud-bpm', `${snap.bpm} BPM · ${snap.keyLabel}`);
    set('hud-timer', formatTime(snap.elapsedMs));
    set('hud-score', `${snap.score.toLocaleString()} PTS`);
    set('hud-combo', `${snap.comboHits} HIT · ${snap.beatStreak} BEAT`);
    set('hud-beat-feedback', snap.lastBeatFeedback);
    set('hud-chain-mult', `×${snap.chainMultiplier.toFixed(2)}`);
    set('dojo-frame-readout', snap.lastHitDebug);

    const ghostBadge = document.getElementById('hud-ghost-badge');
    if (ghostBadge) ghostBadge.hidden = !snap.ghostActive;

    const gradeEl = document.getElementById('hud-style-grade');
    if (gradeEl) {
      gradeEl.textContent = snap.styleRank;
      gradeEl.dataset.rank = snap.styleRank;
    }
    const styleFill = document.getElementById('hud-style-fill');
    if (styleFill) styleFill.style.width = `${snap.styleProgress}%`;

    const fracEl = document.getElementById('hud-fracture');
    if (fracEl) {
      fracEl.textContent = `${snap.fracture}%`;
      fracEl.classList.toggle('warn', snap.fracture >= 60 && snap.fracture < 110);
      fracEl.classList.toggle('danger', snap.fracture >= 110);
    }

    const shieldFill = document.getElementById('hud-shield-fill');
    if (shieldFill) shieldFill.style.width = `${snap.shieldPct}%`;

    const resFill = document.getElementById('hud-resonance-fill');
    if (resFill) resFill.style.width = `${snap.resonance}%`;

    const stocksHost = document.getElementById('hud-stocks');
    if (stocksHost) {
      const maxShown = Math.min(3, snap.maxStocks);
      const pips: string[] = [];
      for (let i = 0; i < maxShown; i++) {
        pips.push(`<span class="stock-pip${i >= snap.stocks ? ' lost' : ''}"></span>`);
      }
      stocksHost.innerHTML = pips.join('');
    }

    // Chord buttons readiness (>= 33 Resonance)
    const chordReady = snap.resonance >= 33;
    for (const id of ['chord-1', 'chord-2', 'chord-3']) {
      document.getElementById(id)?.classList.toggle('ready', chordReady);
    }

    // Active pedal strip
    const pedalStrip = document.getElementById('hud-pedal-strip');
    if (pedalStrip) {
      if (snap.pedals.length === 0) {
        pedalStrip.innerHTML = '<span class="pedal-empty">Draft pedals after clearing chambers</span>';
      } else {
        pedalStrip.innerHTML = snap.pedals
          .map((id) => {
            const def = PEDAL_BY_ID[id];
            return `<span class="pedal-chip" style="border-color:${def.color}">${def.shortLabel}</span>`;
          })
          .join('');
      }
    }

    // Boss Bar
    const bossBar = document.getElementById('hud-boss-bar');
    if (bossBar) {
      bossBar.hidden = !snap.bossActive;
      if (snap.bossActive) {
        set('boss-name', snap.bossName.toUpperCase());
        set('boss-phase', `PHASE ${snap.bossPhase === 2 ? 'II · ENCORE' : 'I'} · ${snap.bpm} BPM`);
        const fill = document.getElementById('boss-hp-fill');
        if (fill) fill.style.width = `${snap.bossHpPct}%`;
      }
    }
  }

  private async openLeaderboardModal(): Promise<void> {
    const dialog = document.getElementById('dialog-leaderboard') as HTMLDialogElement;
    dialog.showModal();
    await this.renderLeaderboardRows();
  }

  private async renderLeaderboardRows(): Promise<void> {
    const rowsEl = document.getElementById('lb-rows');
    const statusEl = document.getElementById('lb-sync-status');
    if (!rowsEl) return;

    const { entries, source } = await this.cloud.fetchLeaderboard(this.activeLbTab, this.dailySeed);
    if (statusEl) {
      statusEl.textContent =
        source === 'cloud'
          ? `Connected to live Firestore global rankings · Seed ${this.dailySeed}`
          : `Local + Seeded Rival Ghosts (${this.dailySeed}) · Add Firebase keys in GitHub Secrets for global cross-device sync.`;
    }

    rowsEl.innerHTML = entries
      .map(
        (e, i) => `
        <tr>
          <td class="num">${i + 1}</td>
          <td><strong>${escapeHtml(e.player)}</strong>${e.isRival ? ' <span class="mini-pill">RIVAL</span>' : ''}</td>
          <td class="num">${e.score.toLocaleString()}</td>
          <td class="num">${this.activeLbTab === 'daily' ? formatTime(e.timeMs) : `Wave ${e.chambersCleared}`}</td>
          <td class="num">${e.beatPct}% (${e.rank})</td>
          <td>${
            e.challengeCode
              ? `<button type="button" class="hud-mini-btn lb-race-btn" data-code="${escapeHtml(e.challengeCode)}">RACE</button>`
              : '—'
          }</td>
        </tr>`,
      )
      .join('');

    rowsEl.querySelectorAll<HTMLButtonElement>('.lb-race-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const payload = decodeChallenge(btn.dataset.code || '');
        if (payload) {
          (document.getElementById('dialog-leaderboard') as HTMLDialogElement).close();
          this.startMode(payload.mode, payload);
        }
      });
    });
  }

  private openStoreModal(): void {
    const dialog = document.getElementById('dialog-store') as HTMLDialogElement;
    const noteEl = document.getElementById('store-mode-note');
    const gridEl = document.getElementById('store-grid');
    if (!gridEl) return;

    const liveStripe = isStoreInLiveStripeMode();
    if (noteEl) {
      noteEl.textContent = liveStripe
        ? 'Live Stripe Checkout connected. Cosmetics unlock immediately upon return and never alter gameplay balance.'
        : 'Sandbox Preview Mode (configure VITE_STRIPE_LINK_* in GitHub Secrets to accept live payments). Click any item to test-unlock and equip cosmetics now.';
    }

    const catalog = getStoreCatalog();
    gridEl.innerHTML = catalog
      .map((item) => {
        const owned = this.profile.unlockedCosmetics.includes(item.id);
        const equipped =
          (item.id === 'skin_solar' && this.profile.equippedSkin === 'skin_solar') ||
          (item.id === 'skin_cobalt' && this.profile.equippedSkin === 'skin_cobalt') ||
          (item.id === 'chime_celestial' && this.profile.equippedChime === 'chime_celestial') ||
          (item.id === 'founder_pass' && this.profile.founderPass);
        const btnText = !owned
          ? liveStripe
            ? `Unlock ${item.priceLabel}`
            : `Test Unlock (${item.priceLabel})`
          : item.id === 'founder_pass'
            ? 'Active · Ads Disabled'
            : equipped
              ? 'Equipped (Click to Unequip)'
              : 'Equip';

        return `
          <div class="store-item${item.featured ? ' featured' : ''}">
            <div class="store-item-head">
              <strong>${escapeHtml(item.name)}</strong>
              <span class="store-price">${item.priceLabel}</span>
            </div>
            <p class="store-desc">${escapeHtml(item.description)}</p>
            <button type="button" class="btn ${owned ? 'btn-subtle' : 'btn-gold'} store-action-btn" data-sku="${item.id}">
              ${btnText}
            </button>
          </div>`;
      })
      .join('');

    gridEl.querySelectorAll<HTMLButtonElement>('.store-action-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        const sku = btn.dataset.sku as (typeof catalog)[number]['id'];
        const item = catalog.find((c) => c.id === sku);
        if (!item) return;

        if (this.profile.unlockedCosmetics.includes(sku)) {
          this.profile = equipCosmetic(sku);
        } else {
          const res = initiatePurchase(item);
          this.profile = res.profile;
        }
        this.applySettingsAndProfile();
        this.openStoreModal();
      });
    });

    if (!dialog.open) dialog.showModal();
  }

  private openSettingsModal(): void {
    const dialog = document.getElementById('dialog-settings') as HTMLDialogElement;
    const vol = document.getElementById('set-volume') as HTMLInputElement;
    const off = document.getElementById('set-offset') as HTMLInputElement;
    const shk = document.getElementById('set-shake') as HTMLInputElement;
    const nam = document.getElementById('set-name') as HTMLInputElement;
    const gho = document.getElementById('set-ghost') as HTMLInputElement;

    vol.value = String(Math.round(this.settings.volume * 100));
    off.value = String(this.settings.audioOffsetMs);
    shk.value = String(Math.round(this.settings.shakeScale * 100));
    nam.value = this.settings.playerName;
    gho.checked = this.settings.showGhost;

    const syncLabels = () => {
      const v1 = document.getElementById('set-volume-val');
      const v2 = document.getElementById('set-offset-val');
      const v3 = document.getElementById('set-shake-val');
      if (v1) v1.textContent = `${vol.value}%`;
      if (v2) v2.textContent = `${Number(off.value) > 0 ? '+' : ''}${off.value} ms`;
      if (v3) v3.textContent = `${shk.value}%`;
    };
    vol.oninput = syncLabels;
    off.oninput = syncLabels;
    shk.oninput = syncLabels;
    syncLabels();

    dialog.showModal();
  }

  private openEmbedModal(): void {
    const dialog = document.getElementById('dialog-embed') as HTMLDialogElement;
    const codeBox = document.getElementById('embed-code-block');
    const cfg = getSiteConfig();
    const snippet = `<!-- Paste into a WordPress Custom HTML block on sandymusiclab.com/skybrink/ -->
<div class="skybrink-embed-wrap" style="width:100%;max-width:1280px;margin:0 auto;">
  <iframe
    src="${cfg.gamePath.includes('github.io') ? cfg.gamePath : 'https://davidsandyofficial.github.io/skybrink/'}?embed=1"
    title="SKYBRINK — Musical Sky-Shrine Platform Fighter"
    style="width:100%;height:min(82vh,760px);border:0;border-radius:16px;background:#040d1d;display:block;"
    allow="fullscreen; gamepad; autoplay"
    loading="lazy"
  ></iframe>
</div>`;
    if (codeBox) codeBox.textContent = snippet;
    dialog.showModal();
  }

  private openAuthModal(): void {
    const dialog = document.getElementById('dialog-auth') as HTMLDialogElement;
    const body = document.getElementById('auth-body');
    if (!body) return;

    const cloudReady = this.cloud.isCloudEnabled();
    body.innerHTML = `
      <p><strong>Current Callsign:</strong> ${escapeHtml(this.profile.displayName)}</p>
      <p>${
        cloudReady
          ? 'Firebase cloud leaderboard sync is active for this deployment.'
          : 'Running in GitHub / WPX standalone mode. Your career records and unlocked cosmetics persist locally, and you can connect Firebase Auth + Firestore anytime via GitHub Secrets.'
      }</p>
      <label class="setting-row">
        <span>Update Callsign</span>
        <input id="auth-callsign-input" class="text-input" type="text" maxlength="18" value="${escapeHtml(this.profile.displayName)}" />
      </label>
      <div class="dialog-footer">
        <button id="btn-auth-save" class="btn btn-gold" type="button">Save Profile</button>
      </div>`;

    document.getElementById('btn-auth-save')?.addEventListener('click', async () => {
      const input = document.getElementById('auth-callsign-input') as HTMLInputElement | null;
      const name = input?.value.trim() || 'ValeKnight';
      this.profile = await this.cloud.signInLocalOrCloud(name);
      this.settings.playerName = this.profile.displayName;
      saveSettings(this.settings);
      this.applySettingsAndProfile();
      dialog.close();
    });

    dialog.showModal();
  }

  private bindUiEvents(): void {
    // Mode launch buttons
    document.getElementById('btn-start-daily')?.addEventListener('click', () => this.startMode('daily'));
    document.getElementById('btn-start-endless')?.addEventListener('click', () => this.startMode('endless'));
    document.getElementById('btn-start-dojo')?.addEventListener('click', () => this.startMode('dojo'));
    document.getElementById('btn-play-challenge')?.addEventListener('click', () => {
      if (this.loadedChallenge) {
        this.startMode(this.loadedChallenge.mode, this.loadedChallenge);
      }
    });

    // Top nav modal triggers
    document.getElementById('btn-leaderboard')?.addEventListener('click', () => void this.openLeaderboardModal());
    document.getElementById('btn-store')?.addEventListener('click', () => this.openStoreModal());
    document.getElementById('btn-settings')?.addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-embed-info')?.addEventListener('click', () => this.openEmbedModal());
    document.getElementById('btn-auth')?.addEventListener('click', () => this.openAuthModal());

    // HUD controls
    document.getElementById('btn-mute')?.addEventListener('click', () => this.toggleMute());
    document.getElementById('btn-pause')?.addEventListener('click', () => this.togglePause());
    document.getElementById('btn-fullscreen')?.addEventListener('click', () => void this.toggleFullscreen());

    // Chord buttons clickable
    document.getElementById('chord-1')?.addEventListener('click', () => this.queuedPresses.add('chord1'));
    document.getElementById('chord-2')?.addEventListener('click', () => this.queuedPresses.add('chord2'));
    document.getElementById('chord-3')?.addEventListener('click', () => this.queuedPresses.add('chord3'));

    // Dojo toolbar
    document.getElementById('dojo-toggle-hitboxes')?.addEventListener('click', (e) => {
      const on = this.engine.toggleDojoHitboxes();
      (e.currentTarget as HTMLElement).textContent = `HITBOXES: ${on ? 'ON' : 'OFF'}`;
    });
    document.getElementById('dojo-spawn-imp')?.addEventListener('click', () => this.engine.spawnEnemy('imp', 860, 320));
    document.getElementById('dojo-spawn-knight')?.addEventListener('click', () => this.engine.spawnEnemy('knight', 860, 420));
    document.getElementById('dojo-spawn-golem')?.addEventListener('click', () => this.engine.spawnEnemy('golem', 860, 400));
    document.getElementById('dojo-reset-pct')?.addEventListener('click', () => this.engine.resetDojoState());

    // Pedal reroll (Endless Rewarded Ad flow)
    document.getElementById('btn-reroll-pedals')?.addEventListener('click', () => {
      this.draftRerollCount += 1;
      const fresh = this.engine.rollPedalChoices(this.draftRerollCount);
      this.openPedalDraft(fresh, this.engine.chamber + 1);
    });

    // Pause overlay buttons
    document.getElementById('btn-resume')?.addEventListener('click', () => this.togglePause(false));
    document.getElementById('btn-restart')?.addEventListener('click', () => this.startMode(this.engine.mode));
    document.getElementById('btn-pause-settings')?.addEventListener('click', () => this.openSettingsModal());
    document.getElementById('btn-quit-menu')?.addEventListener('click', () => this.returnToTitle());

    // Summary buttons
    document.getElementById('btn-play-again')?.addEventListener('click', () => {
      this.startMode(this.lastRunSummary?.mode ?? 'daily');
    });
    document.getElementById('btn-revive-ad')?.addEventListener('click', () => {
      this.summaryOverlay.hidden = true;
      this.engine.reviveEndless();
    });
    document.getElementById('btn-share-ghost')?.addEventListener('click', async () => {
      if (!this.lastChallengeCode) return;
      const url = buildChallengeShareUrl(this.lastChallengeCode);
      const toast = document.getElementById('share-toast');
      try {
        await navigator.clipboard.writeText(url);
        if (toast) toast.textContent = 'Ghost challenge URL copied! Send it to friends to race your replay.';
      } catch {
        if (toast) toast.textContent = url;
      }
    });
    document.getElementById('btn-summary-board')?.addEventListener('click', () => void this.openLeaderboardModal());
    document.getElementById('btn-summary-menu')?.addEventListener('click', () => this.returnToTitle());

    // Leaderboard tabs
    document.getElementById('tab-lb-daily')?.addEventListener('click', () => {
      this.activeLbTab = 'daily';
      document.getElementById('tab-lb-daily')?.classList.add('is-active');
      document.getElementById('tab-lb-endless')?.classList.remove('is-active');
      void this.renderLeaderboardRows();
    });
    document.getElementById('tab-lb-endless')?.addEventListener('click', () => {
      this.activeLbTab = 'endless';
      document.getElementById('tab-lb-endless')?.classList.add('is-active');
      document.getElementById('tab-lb-daily')?.classList.remove('is-active');
      void this.renderLeaderboardRows();
    });

    // Settings save
    document.getElementById('btn-save-settings')?.addEventListener('click', () => {
      const vol = Number((document.getElementById('set-volume') as HTMLInputElement).value) / 100;
      const off = Number((document.getElementById('set-offset') as HTMLInputElement).value);
      const shk = Number((document.getElementById('set-shake') as HTMLInputElement).value) / 100;
      const nam = (document.getElementById('set-name') as HTMLInputElement).value.trim() || 'ValeKnight';
      const gho = (document.getElementById('set-ghost') as HTMLInputElement).checked;

      this.settings = { ...this.settings, volume: vol, audioOffsetMs: off, shakeScale: shk, playerName: nam, showGhost: gho };
      this.profile.displayName = nam;
      saveSettings(this.settings);
      this.applySettingsAndProfile();
      (document.getElementById('dialog-settings') as HTMLDialogElement).close();
    });

    // Copy WPX Embed Snippet
    document.getElementById('btn-copy-embed')?.addEventListener('click', async (e) => {
      const code = document.getElementById('embed-code-block')?.textContent || '';
      const btn = e.currentTarget as HTMLButtonElement;
      try {
        await navigator.clipboard.writeText(code);
        btn.textContent = 'Copied WordPress Snippet!';
        window.setTimeout(() => {
          btn.textContent = 'Copy WordPress Embed Snippet';
        }, 2000);
      } catch {
        btn.textContent = 'Select & Copy Code Above';
      }
    });
  }

  private returnToTitle(): void {
    this.engine.stopToAttract();
    this.hudLayer.hidden = true;
    this.pedalOverlay.hidden = true;
    this.pauseOverlay.hidden = true;
    this.summaryOverlay.hidden = true;
    this.touchControls.hidden = true;
    this.titleOverlay.hidden = false;
    this.refreshTitleCards();
  }

  private toggleMute(): void {
    this.settings.muted = !this.settings.muted;
    saveSettings(this.settings);
    this.applySettingsAndProfile();
  }

  private togglePause(force?: boolean): void {
    if (!this.engine.running || this.engine.awaitingDraft) return;
    const next = typeof force === 'boolean' ? force : !this.engine.paused;
    this.engine.paused = next;
    this.pauseOverlay.hidden = !next;
    if (next) this.sound.pause();
    else this.sound.resume();
  }

  private async toggleFullscreen(): Promise<void> {
    try {
      if (!document.fullscreenElement) {
        await this.stageShell.requestFullscreen();
      } else {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen unavailable in restricted iframe
    }
  }

  private bindInputEvents(): void {
    window.addEventListener('keydown', (e) => {
      // Ignore shortcuts while typing in inputs or when a modal dialog is open
      if (
        document.activeElement instanceof HTMLInputElement ||
        document.activeElement instanceof HTMLTextAreaElement ||
        document.querySelector('dialog[open]')
      ) {
        return;
      }

      const code = e.code;
      if (['Space', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(code)) {
        e.preventDefault();
      }

      if (!this.keys.has(code)) {
        if (code === 'Escape') {
          this.togglePause();
          return;
        }
        if (code === 'KeyM') {
          this.toggleMute();
          return;
        }
        if (code === 'KeyF' && this.engine.running) {
          void this.toggleFullscreen();
          return;
        }
        if (code === 'Space' || code === 'KeyW' || code === 'ArrowUp') this.queuedPresses.add('jump');
        if (code === 'KeyJ' || code === 'KeyZ') this.queuedPresses.add('attack');
        if (code === 'KeyK' || code === 'KeyX') this.queuedPresses.add('grapple');
        if (code === 'KeyL' || code === 'KeyC') this.queuedPresses.add('bomb');
        if (code === 'ShiftLeft' || code === 'ShiftRight' || code === 'KeyE') {
          this.queuedPresses.add('shield');
        }
        if (code === 'Digit1') this.queuedPresses.add('chord1');
        if (code === 'Digit2') this.queuedPresses.add('chord2');
        if (code === 'Digit3') this.queuedPresses.add('chord3');
      }

      this.keys.add(code);
    });

    window.addEventListener('keyup', (e) => {
      this.keys.delete(e.code);
    });

    window.addEventListener('blur', () => {
      this.keys.clear();
      this.touchActive.clear();
      this.activeTouchPointers.clear();
      this.resetVirtualStick();
    });

    // Global first-touch audio unlock for iOS Safari & Chrome Mobile
    const unlockOnce = () => {
      this.sound.unlock();
    };
    window.addEventListener('touchstart', unlockOnce, { passive: true, once: true });

    // Mouse Slash (Left Click) & Hookshot (Right Click)
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    this.canvas.addEventListener('pointermove', (e) => {
      if (e.pointerType === 'touch') return;
      const rect = this.canvas.getBoundingClientRect();
      const scale = Math.min(rect.width / ARENA_WIDTH, rect.height / ARENA_HEIGHT);
      const ox = (rect.width - ARENA_WIDTH * scale) / 2;
      const oy = (rect.height - ARENA_HEIGHT * scale) / 2;
      this.pointerWorld.x = (e.clientX - rect.left - ox) / scale;
      this.pointerWorld.y = (e.clientY - rect.top - oy) / scale;
      this.pointerWorld.active = true;
    });
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.engine.running || this.engine.paused || this.engine.awaitingDraft) return;
      if (e.pointerType === 'touch') return;
      this.sound.unlock();
      if (e.button === 0) this.queuedPresses.add('attack');
      else if (e.button === 2) this.queuedPresses.add('grapple');
    });

    // Mobile-First Virtual Analog Thumbstick (continuous multi-touch pointer capture)
    const stickZone = document.getElementById('touch-stick-zone');
    const stickKnob = document.getElementById('touch-stick-knob');
    if (stickZone && stickKnob) {
      const updateStickFromEvent = (e: PointerEvent) => {
        const rect = stickZone.getBoundingClientRect();
        const cx = rect.left + rect.width / 2;
        const cy = rect.top + rect.height / 2;
        const maxR = Math.min(rect.width, rect.height) * 0.36;
        const dx = e.clientX - cx;
        const dy = e.clientY - cy;
        const dist = Math.hypot(dx, dy);
        const clamped = Math.min(maxR, dist);
        const angle = Math.atan2(dy, dx);
        const kx = dist > 2 ? Math.cos(angle) * clamped : 0;
        const ky = dist > 2 ? Math.sin(angle) * clamped : 0;
        stickKnob.style.transform = `translate3d(${kx.toFixed(1)}px, ${ky.toFixed(1)}px, 0)`;
        this.stickAxis.x = maxR > 0 ? kx / maxR : 0;
        this.stickAxis.y = maxR > 0 ? ky / maxR : 0;
      };

      stickZone.addEventListener('pointerdown', (e) => {
        if (this.stickPointerId !== null) return;
        e.preventDefault();
        this.sound.unlock();
        this.stickPointerId = e.pointerId;
        try {
          stickZone.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic pointer events without capture
        }
        stickZone.classList.add('is-active');
        updateStickFromEvent(e);
      });

      stickZone.addEventListener('pointermove', (e) => {
        if (e.pointerId !== this.stickPointerId) return;
        e.preventDefault();
        updateStickFromEvent(e);
      });

      const releaseStick = (e: PointerEvent) => {
        if (e.pointerId !== this.stickPointerId) return;
        e.preventDefault();
        this.resetVirtualStick();
      };
      stickZone.addEventListener('pointerup', releaseStick);
      stickZone.addEventListener('pointercancel', releaseStick);
    }

    // Mobile-First Multi-Touch Action Buttons (tracked per pointerId with haptic pulse)
    this.touchControls.querySelectorAll<HTMLButtonElement>('.touch-pad').forEach((btn) => {
      const action = btn.dataset.action || '';
      const down = (e: PointerEvent) => {
        e.preventDefault();
        this.sound.unlock();
        try {
          btn.setPointerCapture(e.pointerId);
        } catch {
          // Ignore synthetic events
        }
        this.activeTouchPointers.set(e.pointerId, action);
        this.touchActive.add(action);
        this.queuedPresses.add(action);
        btn.classList.add('is-pressed');
        if (typeof navigator.vibrate === 'function') {
          navigator.vibrate(action === 'attack' ? 10 : 6);
        }
      };
      const up = (e: PointerEvent) => {
        e.preventDefault();
        if (this.activeTouchPointers.get(e.pointerId) === action) {
          this.activeTouchPointers.delete(e.pointerId);
        }
        const stillHeld = Array.from(this.activeTouchPointers.values()).includes(action);
        if (!stillHeld) {
          this.touchActive.delete(action);
          btn.classList.remove('is-pressed');
        }
      };
      btn.addEventListener('pointerdown', down);
      btn.addEventListener('pointerup', up);
      btn.addEventListener('pointercancel', up);
    });

    window.addEventListener('resize', () => {
      this.handleResize();
      if (this.engine.running) {
        this.syncTouchControlsVisibility(true);
      }
    });
  }

  private resetVirtualStick(): void {
    this.stickPointerId = null;
    this.stickAxis.x = 0;
    this.stickAxis.y = 0;
    const stickZone = document.getElementById('touch-stick-zone');
    const stickKnob = document.getElementById('touch-stick-knob');
    if (stickZone) stickZone.classList.remove('is-active');
    if (stickKnob) stickKnob.style.transform = 'translate3d(0, 0, 0)';
  }

  private pollInput(): InputState {
    // Poll standard Gamepad API (Xbox / PlayStation / Switch Pro)
    let gpLeft = false;
    let gpRight = false;
    let gpUp = false;
    let gpDown = false;
    let gpJump = false;
    let gpShield = false;
    let gpAimX = 0;
    let gpAimY = 0;

    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    const pad = pads[0];
    if (pad) {
      const ax0 = pad.axes[0] ?? 0;
      const ax1 = pad.axes[1] ?? 0;
      if (ax0 < -0.3) gpLeft = true;
      if (ax0 > 0.3) gpRight = true;
      if (ax1 < -0.35) gpUp = true;
      if (ax1 > 0.35) gpDown = true;
      gpAimX = Math.abs(ax0) > 0.25 ? ax0 : 0;
      gpAimY = Math.abs(ax1) > 0.25 ? ax1 : 0;

      const pressedNow = pad.buttons.map((b) => b.pressed);
      const justDown = (idx: number) => pressedNow[idx] && !this.prevGamepadButtons[idx];

      if (pressedNow[14]) gpLeft = true;
      if (pressedNow[15]) gpRight = true;
      if (pressedNow[12]) gpUp = true;
      if (pressedNow[13]) gpDown = true;

      gpJump = Boolean(pressedNow[0] || pressedNow[3]);
      gpShield = Boolean(pressedNow[4] || pressedNow[6] || pressedNow[7]);

      if (justDown(0) || justDown(3)) this.queuedPresses.add('jump');
      if (justDown(2)) this.queuedPresses.add('attack');
      if (justDown(1)) this.queuedPresses.add('grapple');
      if (justDown(5)) this.queuedPresses.add('bomb');
      if (justDown(4) || justDown(6) || justDown(7)) this.queuedPresses.add('shield');
      if (justDown(9)) this.togglePause();

      this.prevGamepadButtons = pressedNow;
    }

    const stickLeft = this.stickAxis.x < -0.22;
    const stickRight = this.stickAxis.x > 0.22;
    const stickUp = this.stickAxis.y < -0.42;
    const stickDown = this.stickAxis.y > 0.42;

    const left = this.keys.has('KeyA') || this.keys.has('ArrowLeft') || this.touchActive.has('left') || stickLeft || gpLeft;
    const right = this.keys.has('KeyD') || this.keys.has('ArrowRight') || this.touchActive.has('right') || stickRight || gpRight;
    const up = this.keys.has('KeyW') || this.keys.has('ArrowUp') || stickUp || gpUp;
    const down = this.keys.has('KeyS') || this.keys.has('ArrowDown') || this.touchActive.has('down') || stickDown || gpDown;
    const jump = this.keys.has('Space') || this.keys.has('KeyW') || this.keys.has('ArrowUp') || this.touchActive.has('jump') || gpJump;
    const shield = this.keys.has('ShiftLeft') || this.keys.has('ShiftRight') || this.keys.has('KeyE') || this.touchActive.has('shield') || gpShield;

    // Directional aim vector for Hookshot (prefers live analog stick or gamepad, then keys, then mouse)
    let aimX =
      Math.abs(this.stickAxis.x) > 0.18
        ? this.stickAxis.x
        : gpAimX || (right ? 1 : left ? -1 : 0);
    let aimY =
      Math.abs(this.stickAxis.y) > 0.18
        ? this.stickAxis.y
        : gpAimY || (down ? 1 : up ? -1 : 0);
    if (aimX === 0 && aimY === 0 && this.pointerWorld.active) {
      const px = this.engine.player.x + this.engine.player.w / 2;
      const py = this.engine.player.y + this.engine.player.h * 0.4;
      const dx = this.pointerWorld.x - px;
      const dy = this.pointerWorld.y - py;
      const len = Math.hypot(dx, dy);
      if (len > 10) {
        aimX = dx / len;
        aimY = dy / len;
      }
    }

    const state: InputState = {
      left,
      right,
      up,
      down,
      jump,
      jumpPressed: this.queuedPresses.has('jump'),
      attackPressed: this.queuedPresses.has('attack'),
      grapplePressed: this.queuedPresses.has('grapple'),
      bombPressed: this.queuedPresses.has('bomb'),
      shield,
      shieldPressed: this.queuedPresses.has('shield'),
      chord1Pressed: this.queuedPresses.has('chord1'),
      chord2Pressed: this.queuedPresses.has('chord2'),
      chord3Pressed: this.queuedPresses.has('chord3'),
      aimX,
      aimY,
    };
    this.queuedPresses.clear();
    return state;
  }

  /**
   * Modern Web Guidance fallback for browsers without native <dialog closedby="any">
   * + returnValue cleanup on dialog close.
   */
  private setupDialogFallbacks(): void {
    const dialogs = document.querySelectorAll<HTMLDialogElement>('dialog[closedby="any"]');
    const supportsClosedBy = 'closedBy' in HTMLDialogElement.prototype;

    dialogs.forEach((dialog) => {
      dialog.addEventListener('close', () => {
        dialog.returnValue = '';
      });

      if (!supportsClosedBy) {
        const outside = (e: PointerEvent) => {
          const r = dialog.getBoundingClientRect();
          return e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom;
        };
        let pressedOutside = false;
        dialog.addEventListener('pointerdown', (e) => {
          pressedOutside = outside(e);
        });
        dialog.addEventListener('pointerup', (e) => {
          if (pressedOutside && outside(e)) dialog.close();
        });
      }
    });
  }

  /**
   * Modern Web Guidance efficient-background-processing:
   * pauses heavy canvas simulation & audio when offscreen or tab hidden.
   */
  private setupBackgroundPause(): void {
    this.stageShell.addEventListener('contentvisibilityautostatechange', (evt: Event) => {
      const skipped = (evt as Event & { skipped?: boolean }).skipped;
      this.hiddenByBrowser = Boolean(skipped);
      if (this.hiddenByBrowser && this.engine.running) {
        this.sound.pause();
      } else if (!this.hiddenByBrowser && this.engine.running && !this.engine.paused) {
        this.sound.resume();
      }
    });

    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.engine.running && !this.engine.paused) {
        this.togglePause(true);
      }
    });
  }

  private handleResize(): void {
    const rect = this.stageShell.getBoundingClientRect();
    this.renderer.resize(rect.width, rect.height);
  }

  private startLoop(): void {
    this.lastFrameTime = performance.now();
    const frame = (now: number) => {
      this.rafId = requestAnimationFrame(frame);
      if (this.hiddenByBrowser) {
        this.lastFrameTime = now;
        return;
      }

      const rawDt = Math.min(0.05, (now - this.lastFrameTime) / 1000);
      this.lastFrameTime = now;
      this.accumulator += rawDt;

      while (this.accumulator >= FIXED_DT) {
        const input = this.pollInput();
        this.engine.step(input);
        this.accumulator -= FIXED_DT;
      }

      this.renderer.render(this.engine, this.sound);
    };
    this.rafId = requestAnimationFrame(frame);
  }

  destroy(): void {
    if (this.rafId !== null) cancelAnimationFrame(this.rafId);
    this.sound.stopTrack();
  }
}
