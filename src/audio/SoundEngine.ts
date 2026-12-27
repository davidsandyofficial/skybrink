import type { BeatRating, ChordKind, StyleRank } from '../engine/types';

export interface BeatClockState {
  bpm: number;
  beatIndex: number;
  beatPhase: number; // 0..1 progress within current beat
  isPlaying: boolean;
}

const MINOR_PENTATONIC = [0, 3, 5, 7, 10, 12, 15, 17];
const DORIAN_SCALE = [0, 2, 3, 5, 7, 9, 10, 12];

function midiToFreq(midi: number): number {
  return 440 * Math.pow(2, (midi - 69) / 12);
}

/**
 * Precision Web Audio look-ahead procedural music & combat foley engine.
 * Layers stems dynamically with Style Rank (D -> SSS) and provides beat-phase
 * quantization for Hi-Fi RUSH-style on-beat Resonance Crits.
 */
export class SoundEngine {
  private ctx: AudioContext | null = null;
  private masterGain: GainNode | null = null;
  private musicGain: GainNode | null = null;
  private sfxGain: GainNode | null = null;
  private distortionCurve: Float32Array<ArrayBuffer> | null = null;

  private schedulerId: number | null = null;
  private isPlaying = false;
  private bpm = 112;
  private rootMidi = 50; // D3
  private styleRank: StyleRank = 'D';
  private volume = 0.75;
  private muted = false;
  private audioOffsetMs = 0;
  private chimePack: 'default' | 'chime_celestial' = 'default';

  private stepIndex = 0; // 16th-note step counter
  private nextNoteTime = 0;
  private lastBeatTime = 0;
  private beatCounter = 0;
  private onBeatListeners: Array<(beatIndex: number) => void> = [];

  unlock(): void {
    if (!this.ctx) {
      const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
      if (!AudioCtx) return;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.musicGain = this.ctx.createGain();
      this.sfxGain = this.ctx.createGain();

      // Subtle master compressor to keep loud multi-hits punchy without clipping
      const comp = this.ctx.createDynamicsCompressor();
      comp.threshold.value = -12;
      comp.knee.value = 18;
      comp.ratio.value = 5;
      comp.attack.value = 0.003;
      comp.release.value = 0.16;

      this.musicGain.gain.value = 0.44;
      this.sfxGain.gain.value = 0.78;

      this.musicGain.connect(comp);
      this.sfxGain.connect(comp);
      comp.connect(this.masterGain);
      this.masterGain.connect(this.ctx.destination);

      this.distortionCurve = this.makeOverdriveCurve(26);
      this.applyVolume();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  private makeOverdriveCurve(amount: number): Float32Array<ArrayBuffer> {
    const samples = 512;
    const buffer = new ArrayBuffer(samples * Float32Array.BYTES_PER_ELEMENT);
    const curve = new Float32Array(buffer);
    for (let i = 0; i < samples; i++) {
      const x = (i * 2) / samples - 1;
      curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
    }
    return curve;
  }

  setVolume(vol: number): void {
    this.volume = Math.max(0, Math.min(1, vol));
    this.applyVolume();
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    this.applyVolume();
  }

  isMuted(): boolean {
    return this.muted;
  }

  setAudioOffsetMs(ms: number): void {
    this.audioOffsetMs = Math.max(-120, Math.min(120, ms));
  }

  setChimePack(pack: 'default' | 'chime_celestial'): void {
    this.chimePack = pack;
  }

  setTempo(bpm: number, rootMidi?: number): void {
    this.bpm = Math.max(75, Math.min(190, bpm));
    if (typeof rootMidi === 'number') {
      this.rootMidi = rootMidi;
    }
  }

  setStyleRank(rank: StyleRank): void {
    this.styleRank = rank;
  }

  onBeat(cb: (beatIndex: number) => void): () => void {
    this.onBeatListeners.push(cb);
    return () => {
      this.onBeatListeners = this.onBeatListeners.filter((f) => f !== cb);
    };
  }

  private applyVolume(): void {
    if (!this.masterGain || !this.ctx) return;
    const target = this.muted ? 0 : this.volume;
    this.masterGain.gain.setTargetAtTime(target, this.ctx.currentTime, 0.02);
  }

  startTrack(bpm: number, rootMidi: number): void {
    this.unlock();
    this.setTempo(bpm, rootMidi);
    if (!this.ctx) return;

    this.stopTrack();
    this.isPlaying = true;
    this.stepIndex = 0;
    this.beatCounter = 0;
    this.nextNoteTime = this.ctx.currentTime + 0.06;
    this.lastBeatTime = this.nextNoteTime;

    this.schedulerId = window.setInterval(() => this.scheduleLoop(), 24);
  }

  stopTrack(): void {
    this.isPlaying = false;
    if (this.schedulerId !== null) {
      window.clearInterval(this.schedulerId);
      this.schedulerId = null;
    }
  }

  pause(): void {
    if (this.ctx && this.ctx.state === 'running') {
      void this.ctx.suspend();
    }
  }

  resume(): void {
    if (this.ctx && this.ctx.state === 'suspended') {
      void this.ctx.resume();
    }
  }

  getBeatClock(): BeatClockState {
    if (!this.ctx || !this.isPlaying) {
      return { bpm: this.bpm, beatIndex: this.beatCounter, beatPhase: 0, isPlaying: false };
    }
    const beatDur = 60 / this.bpm;
    const now = this.ctx.currentTime - this.audioOffsetMs / 1000;
    const elapsed = Math.max(0, now - this.lastBeatTime);
    const beatPhase = ((elapsed % beatDur) + beatDur) % beatDur / beatDur;
    return {
      bpm: this.bpm,
      beatIndex: this.beatCounter,
      beatPhase,
      isPlaying: true,
    };
  }

  /**
   * Judges whether a combat input landed on the quarter-note pocket.
   */
  judgeBeatTiming(): { rating: BeatRating; deltaMs: number } {
    if (!this.ctx || !this.isPlaying) {
      return { rating: 'OFF', deltaMs: 999 };
    }
    const beatDur = 60 / this.bpm;
    const now = this.ctx.currentTime - this.audioOffsetMs / 1000;
    const diff = now - this.lastBeatTime;
    const phase = ((diff % beatDur) + beatDur) % beatDur;
    const distSec = Math.min(phase, beatDur - phase);
    const deltaMs = Math.round(distSec * 1000);

    if (deltaMs <= 72) return { rating: 'PERFECT', deltaMs };
    if (deltaMs <= 125) return { rating: 'GREAT', deltaMs };
    return { rating: 'OFF', deltaMs };
  }

  private getRankTier(): number {
    const order: StyleRank[] = ['D', 'C', 'B', 'A', 'S', 'SS', 'SSS'];
    return order.indexOf(this.styleRank);
  }

  private scheduleLoop(): void {
    if (!this.ctx || !this.isPlaying) return;
    const lookaheadSec = 0.11;
    const sixteenth = 60 / this.bpm / 4;

    while (this.nextNoteTime < this.ctx.currentTime + lookaheadSec) {
      this.scheduleStep(this.stepIndex, this.nextNoteTime, sixteenth);
      this.nextNoteTime += sixteenth;
      this.stepIndex = (this.stepIndex + 1) % 64;
    }
  }

  private scheduleStep(step: number, time: number, sixteenth: number): void {
    const beatInBar = Math.floor((step % 16) / 4);
    const subStep = step % 4;
    const bar = Math.floor(step / 16); // 0..3 progression: i - VI - VII - V/iv
    const tier = this.getRankTier();

    if (subStep === 0) {
      this.lastBeatTime = time;
      this.beatCounter += 1;
      const idx = this.beatCounter;
      const delayMs = Math.max(0, (time - (this.ctx?.currentTime ?? time)) * 1000);
      window.setTimeout(() => {
        if (!this.isPlaying) return;
        for (const fn of this.onBeatListeners) fn(idx);
      }, delayMs);
    }

    // Progression offsets in minor/dorian: i (0), VI (-4), VII (-2), i/V (0 or 7)
    const barRoots = [0, -4, -2, 0];
    const barRoot = this.rootMidi + barRoots[bar];

    // 1. Kick drum (beats 0, 2 + syncopated drive at B+)
    if (step % 16 === 0 || step % 16 === 8 || (tier >= 2 && step % 16 === 14) || (tier >= 4 && step % 16 === 6)) {
      this.playKick(time, tier >= 4 ? 0.95 : 0.78);
    }

    // 2. Snare / Rim backbeat (beats 1 & 3 at C+, stronger at B+)
    if ((step % 16 === 4 || step % 16 === 12) && tier >= 1) {
      this.playSnare(time, tier >= 3 ? 0.65 : 0.42);
    }

    // 3. Hi-hat groove (8ths at D+, 16ths at S+)
    if (subStep === 2 || (tier >= 4 && (subStep === 1 || subStep === 3))) {
      this.playHat(time, subStep === 2 ? 0.22 : 0.12);
    }

    // 4. Driving synth/electric bass pulse (always present, syncopated at B+)
    const bassPattern = tier >= 2 ? [0, 0, -1, 0, 7, -1, 5, 0] : [0, -1, 0, -1, 0, -1, 7, -1];
    if (step % 2 === 0) {
      const deg = bassPattern[(step / 2) % 8];
      if (deg >= 0) {
        this.playBass(time, midiToFreq(barRoot - 12 + deg), sixteenth * 1.7, tier >= 3 ? 0.34 : 0.26);
      }
    }

    // 5. Clean Guitar Arpeggio layer (kicks in at Rank B / tier >= 2)
    if (tier >= 2 && step % 2 === 0) {
      const arpPattern = [0, 7, 12, 15, 12, 7, 10, 7];
      const interval = arpPattern[(step / 2) % arpPattern.length];
      this.playGuitarPluck(time, midiToFreq(barRoot + 12 + interval), sixteenth * 2.4, 0.2, false);
    }

    // 6. Overdriven Power-Chord Riff + Heroic Lead (kicks in at Rank S / SS / SSS)
    if (tier >= 4 && (step % 16 === 0 || step % 16 === 6 || step % 16 === 10)) {
      const chordFreq = midiToFreq(barRoot);
      this.playGuitarPluck(time, chordFreq, sixteenth * 3.5, 0.18, true);
      this.playGuitarPluck(time, midiToFreq(barRoot + 7), sixteenth * 3.5, 0.14, true);
    }

    if (tier >= 5) {
      // Melodic soaring pentatonic lead
      const leadSteps = [0, 3, 6, 8, 10, 12, 14];
      const idx = leadSteps.indexOf(step % 16);
      if (idx !== -1) {
        const motif = [0, 2, 4, 5, 4, 2, 3];
        const semi = MINOR_PENTATONIC[(motif[idx] + bar) % MINOR_PENTATONIC.length];
        const freq = midiToFreq(this.rootMidi + 24 + semi);
        this.playLeadNote(time, freq, sixteenth * 2.2, tier === 6 ? 0.19 : 0.13);
      }
    }

    // Subtle shrine bell pulse on Beat 1
    if (beatInBar === 0 && subStep === 0 && tier >= 3) {
      this.playBellHarmonic(time, midiToFreq(barRoot + 24), 0.08, 0.55);
    }
  }

  private playKick(time: number, gainAmt: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(145, time);
    osc.frequency.exponentialRampToValueAtTime(42, time + 0.11);
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.16);
    osc.connect(g);
    g.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.17);
  }

  private playSnare(time: number, gainAmt: number): void {
    if (!this.ctx || !this.musicGain) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.11);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * Math.exp(-i / (bufferSize * 0.35));
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const filter = this.ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.frequency.value = 1850;
    filter.Q.value = 0.9;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.11);

    noise.connect(filter);
    filter.connect(g);
    g.connect(this.musicGain);
    noise.start(time);

    // Body snap
    const osc = this.ctx.createOscillator();
    const og = this.ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(210, time);
    osc.frequency.exponentialRampToValueAtTime(115, time + 0.06);
    og.gain.setValueAtTime(gainAmt * 0.45, time);
    og.gain.exponentialRampToValueAtTime(0.001, time + 0.07);
    osc.connect(og);
    og.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + 0.08);
  }

  private playHat(time: number, gainAmt: number): void {
    if (!this.ctx || !this.musicGain) return;
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.035);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = Math.random() * 2 - 1;
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const hp = this.ctx.createBiquadFilter();
    hp.type = 'highpass';
    hp.frequency.value = 7200;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + 0.035);

    noise.connect(hp);
    hp.connect(g);
    g.connect(this.musicGain);
    noise.start(time);
  }

  private playBass(time: number, freq: number, dur: number, gainAmt: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(freq, time);
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(420, time);
    lp.frequency.exponentialRampToValueAtTime(150, time + dur);

    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(lp);
    lp.connect(g);
    g.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private playGuitarPluck(time: number, freq: number, dur: number, gainAmt: number, overdrive: boolean): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const filter = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = overdrive ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(freq, time);

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(overdrive ? 2600 : 3200, time);
    filter.frequency.exponentialRampToValueAtTime(overdrive ? 780 : 620, time + dur);
    filter.Q.value = overdrive ? 2.2 : 1.1;

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(gainAmt, time + 0.006);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(filter);
    if (overdrive && this.distortionCurve) {
      const shaper = this.ctx.createWaveShaper();
      shaper.curve = this.distortionCurve;
      filter.connect(shaper);
      shaper.connect(g);
    } else {
      filter.connect(g);
    }
    g.connect(this.musicGain);
    osc.start(time);
    osc.stop(time + dur + 0.02);
  }

  private playLeadNote(time: number, freq: number, dur: number, gainAmt: number): void {
    if (!this.ctx || !this.musicGain) return;
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const lp = this.ctx.createBiquadFilter();
    const g = this.ctx.createGain();

    osc.type = 'sawtooth';
    osc2.type = 'square';
    osc.frequency.setValueAtTime(freq, time);
    osc2.frequency.setValueAtTime(freq * 1.004, time); // chorus detune

    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(3600, time);
    lp.frequency.exponentialRampToValueAtTime(1400, time + dur);

    g.gain.setValueAtTime(0.001, time);
    g.gain.linearRampToValueAtTime(gainAmt, time + 0.015);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(lp);
    osc2.connect(lp);
    lp.connect(g);
    g.connect(this.musicGain);
    osc.start(time);
    osc2.start(time);
    osc.stop(time + dur + 0.02);
    osc2.stop(time + dur + 0.02);
  }

  private playBellHarmonic(time: number, freq: number, gainAmt: number, dur: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const osc = this.ctx.createOscillator();
    const overtone = this.ctx.createOscillator();
    const g = this.ctx.createGain();

    osc.type = 'sine';
    overtone.type = 'triangle';
    osc.frequency.setValueAtTime(freq, time);
    overtone.frequency.setValueAtTime(freq * (this.chimePack === 'chime_celestial' ? 3.0 : 2.0), time);

    g.gain.setValueAtTime(gainAmt, time);
    g.gain.exponentialRampToValueAtTime(0.001, time + dur);

    osc.connect(g);
    overtone.connect(g);
    g.connect(this.sfxGain);
    osc.start(time);
    overtone.start(time);
    osc.stop(time + dur + 0.02);
    overtone.stop(time + dur + 0.02);
  }

  // ==================== COMBAT FOLEY & MUSICAL SFX ====================

  playSlash(onBeat: boolean, isPogo: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const bufferSize = Math.floor(this.ctx.sampleRate * 0.09);
    const buffer = this.ctx.createBuffer(1, bufferSize, this.ctx.sampleRate);
    const data = buffer.getChannelData(0);
    for (let i = 0; i < bufferSize; i++) {
      data[i] = (Math.random() * 2 - 1) * (1 - i / bufferSize);
    }
    const noise = this.ctx.createBufferSource();
    noise.buffer = buffer;

    const bp = this.ctx.createBiquadFilter();
    bp.type = 'bandpass';
    bp.frequency.setValueAtTime(isPogo ? 2600 : 1900, t);
    bp.frequency.exponentialRampToValueAtTime(620, t + 0.085);
    bp.Q.value = 1.8;

    const g = this.ctx.createGain();
    g.gain.setValueAtTime(onBeat ? 0.36 : 0.24, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);

    noise.connect(bp);
    bp.connect(g);
    g.connect(this.sfxGain);
    noise.start(t);

    if (onBeat) {
      // Crisp guitar harmonic sparkle on beat!
      const note = this.rootMidi + 24 + (isPogo ? 12 : 7);
      this.playBellHarmonic(t, midiToFreq(note), 0.16, 0.22);
    }
  }

  playHitImpact(knockbackMag: number, isTipper: boolean, isOnBeat: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const intensity = Math.min(1, knockbackMag / 900);

    // Sub punch
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = isTipper ? 'sawtooth' : 'triangle';
    osc.frequency.setValueAtTime(220 + intensity * 180, t);
    osc.frequency.exponentialRampToValueAtTime(48, t + 0.14);
    g.gain.setValueAtTime(0.32 + intensity * 0.25, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.17);

    if (isTipper || isOnBeat) {
      const semi = isTipper ? 12 : 7;
      this.playBellHarmonic(t, midiToFreq(this.rootMidi + 24 + semi), 0.24, 0.34);
    }
  }

  playParryChime(streak: number): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const degree = DORIAN_SCALE[Math.min(streak, DORIAN_SCALE.length - 1)];
    const baseFreq = midiToFreq(this.rootMidi + 24 + degree);

    // Sekiro metallic clang + harmonic fifth chime
    this.playBellHarmonic(t, baseFreq, 0.34, 0.48);
    this.playBellHarmonic(t + 0.02, baseFreq * 1.5, 0.22, 0.42);
    if (this.chimePack === 'chime_celestial') {
      this.playBellHarmonic(t + 0.045, baseFreq * 2.0, 0.18, 0.55);
    }
  }

  playGrapple(latched: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'square';
    osc.frequency.setValueAtTime(latched ? 520 : 340, t);
    osc.frequency.exponentialRampToValueAtTime(latched ? 1280 : 780, t + 0.08);
    g.gain.setValueAtTime(0.18, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.09);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.1);
  }

  playBombExplode(): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const g = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(160, t);
    osc.frequency.exponentialRampToValueAtTime(28, t + 0.36);
    g.gain.setValueAtTime(0.55, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.38);
    osc.connect(g);
    g.connect(this.sfxGain);
    osc.start(t);
    osc.stop(t + 0.4);

    // Burst noise
    const size = Math.floor(this.ctx.sampleRate * 0.25);
    const buf = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
    const ch = buf.getChannelData(0);
    for (let i = 0; i < size; i++) ch[i] = (Math.random() * 2 - 1) * Math.exp(-i / (size * 0.35));
    const src = this.ctx.createBufferSource();
    src.buffer = buf;
    const lp = this.ctx.createBiquadFilter();
    lp.type = 'lowpass';
    lp.frequency.setValueAtTime(1200, t);
    lp.frequency.exponentialRampToValueAtTime(180, t + 0.25);
    const ng = this.ctx.createGain();
    ng.gain.setValueAtTime(0.4, t);
    ng.gain.exponentialRampToValueAtTime(0.001, t + 0.26);
    src.connect(lp);
    lp.connect(ng);
    ng.connect(this.sfxGain);
    src.start(t);
  }

  playChordFinisher(kind: ChordKind): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const intervals =
      kind === 'fifth' ? [0, 7, 12, 19] : kind === 'minor' ? [0, 3, 7, 10] : [0, 5, 7, 12];
    intervals.forEach((semi, idx) => {
      const freq = midiToFreq(this.rootMidi + 12 + semi);
      this.playBellHarmonic(t + idx * 0.045, freq, 0.24, 0.72);
    });
  }

  playRingOut(isEnemy: boolean): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    const notes = isEnemy ? [0, 7, 12] : [7, 3, 0];
    notes.forEach((semi, idx) => {
      const freq = midiToFreq(this.rootMidi + (isEnemy ? 24 : 12) + semi);
      this.playBellHarmonic(t + idx * 0.06, freq, isEnemy ? 0.28 : 0.24, 0.45);
    });
  }

  playPedalStomp(): void {
    if (!this.ctx || !this.sfxGain) return;
    const t = this.ctx.currentTime;
    this.playBellHarmonic(t, midiToFreq(this.rootMidi + 19), 0.2, 0.35);
    this.playBellHarmonic(t + 0.05, midiToFreq(this.rootMidi + 24), 0.22, 0.45);
  }
}
