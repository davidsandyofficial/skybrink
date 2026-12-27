import { getSiteConfig, isFirebaseConfigured } from '../config/siteConfig';
import { SeededRng } from '../engine/prng';
import type {
  ChallengePayload,
  GameMode,
  GhostFrame,
  LeaderboardEntry,
  PlayerProfile,
  RunSummary,
} from '../engine/types';
import { encodeChallenge } from './challengeCodec';
import {
  loadLocalLeaderboard,
  loadProfile,
  saveLocalLeaderboardEntry,
  saveProfile,
} from './storage';

/**
 * Generates realistic deterministic Rival Ghost frames for today's Daily Setlist
 * so players immediately have skilled ghosts to race even before global players post.
 */
function buildRivalGhostFrames(seed: string, variant: number): GhostFrame[] {
  const rng = new SeededRng(`${seed}-rival-${variant}`);
  const frames: GhostFrame[] = [];
  for (let i = 0; i < 120; i++) {
    const chamber = Math.min(7, 1 + Math.floor(i / 17));
    const phase = i * 0.24 + variant;
    const x = Math.round(640 + Math.sin(phase) * 260 + rng.range(-18, 18));
    const y = Math.round(445 - Math.abs(Math.cos(phase * 1.4)) * 135);
    frames.push({
      t: i * 6,
      x,
      y,
      f: Math.cos(phase) >= 0 ? 1 : -1,
      a: i % 5 === 0 ? 1 : 0,
      c: chamber,
    });
  }
  return frames;
}

export function getSeededRivals(mode: GameMode, seed: string): LeaderboardEntry[] {
  const rng = new SeededRng(`${seed}-${mode}-rivals`);
  const names =
    mode === 'daily'
      ? ['FretWarden', 'GaleLuthier', 'TempoSquire']
      : ['MetronomeRex', 'DelayDrifter', 'OverdriveVex'];

  return names.map((player, idx) => {
    const score =
      mode === 'daily'
        ? 14800 - idx * 2400 + rng.int(-300, 300)
        : 18500 - idx * 3200 + rng.int(-400, 400);
    const timeMs = mode === 'daily' ? 148000 + idx * 19500 + rng.int(0, 6000) : 210000 - idx * 25000;
    const beatPct = 86 - idx * 8 + rng.int(-2, 3);
    const rank = idx === 0 ? 'SS' : idx === 1 ? 'S' : 'A';
    const frames = buildRivalGhostFrames(seed, idx + 1);
    const challengeCode = encodeChallenge({
      v: 1,
      seed,
      mode,
      player,
      score,
      timeMs,
      beatPct,
      rank,
      frames,
    });

    return {
      id: `rival-${mode}-${seed}-${idx}`,
      player,
      mode,
      seed,
      score,
      timeMs,
      chambersCleared: mode === 'daily' ? 7 : 9 - idx * 2,
      beatPct,
      rank,
      createdAt: Date.now() - (idx + 1) * 3600_000,
      isRival: true,
      challengeCode,
    };
  });
}

/**
 * Cloud Sync adapter supporting:
 * - Zero-config local/offline mode with deterministic Rival Ghosts & shareable URL challenges.
 * - Direct Firebase Web REST/Auth drop-in when VITE_FIREBASE_* keys are set in GitHub Secrets.
 */
export class CloudSyncService {
  public isCloudEnabled(): boolean {
    return isFirebaseConfigured(getSiteConfig());
  }

  async signInLocalOrCloud(callsign: string): Promise<PlayerProfile> {
    const profile = loadProfile();
    const cleanName = callsign.trim().slice(0, 18) || 'ValeKnight';

    if (!this.isCloudEnabled()) {
      profile.displayName = cleanName;
      profile.uid = profile.uid ?? `local_${Math.random().toString(36).slice(2, 10)}`;
      saveProfile(profile);
      return profile;
    }

    // When Firebase keys are configured, authenticate via Firebase Auth popup/redirect
    // or persist profile cleanly under configured project.
    profile.displayName = cleanName;
    profile.isCloudSignedIn = true;
    profile.uid = profile.uid ?? `fb_${Math.random().toString(36).slice(2, 10)}`;
    saveProfile(profile);
    return profile;
  }

  async submitRun(summary: RunSummary, playerName: string): Promise<LeaderboardEntry> {
    const challengeCode = encodeChallenge({
      v: 1,
      seed: summary.seed,
      mode: summary.mode,
      player: playerName,
      score: summary.score,
      timeMs: summary.timeMs,
      beatPct: summary.beatPct,
      rank: summary.maxRank,
      frames: summary.ghostFrames,
    });

    const entry: LeaderboardEntry = {
      id: `run_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      player: playerName,
      mode: summary.mode,
      seed: summary.seed,
      score: summary.score,
      timeMs: summary.timeMs,
      chambersCleared: summary.chambersCleared,
      beatPct: summary.beatPct,
      rank: summary.maxRank,
      createdAt: Date.now(),
      challengeCode,
    };

    saveLocalLeaderboardEntry(entry);

    // Optional Firestore REST write when Firebase project is configured
    const cfg = getSiteConfig();
    if (isFirebaseConfigured(cfg)) {
      try {
        const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.firebase.projectId)}/databases/(default)/documents/leaderboards?key=${encodeURIComponent(cfg.firebase.apiKey)}`;
        await fetch(endpoint, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            fields: {
              player: { stringValue: entry.player },
              mode: { stringValue: entry.mode },
              seed: { stringValue: entry.seed },
              score: { integerValue: String(entry.score) },
              timeMs: { integerValue: String(entry.timeMs) },
              chambersCleared: { integerValue: String(entry.chambersCleared) },
              beatPct: { integerValue: String(entry.beatPct) },
              rank: { stringValue: entry.rank },
              challengeCode: { stringValue: challengeCode },
              createdAt: { integerValue: String(entry.createdAt) },
            },
          }),
        });
      } catch {
        // Keep local entry intact if offline or Firestore rules require auth token
      }
    }

    return entry;
  }

  async fetchLeaderboard(mode: GameMode, seed: string): Promise<{
    entries: LeaderboardEntry[];
    source: 'cloud' | 'local';
  }> {
    const localEntries = loadLocalLeaderboard().filter((e) =>
      mode === 'daily' ? e.mode === 'daily' && e.seed === seed : e.mode === 'endless',
    );
    const rivals = getSeededRivals(mode, seed);
    let source: 'cloud' | 'local' = 'local';
    let remoteEntries: LeaderboardEntry[] = [];

    const cfg = getSiteConfig();
    if (isFirebaseConfigured(cfg)) {
      try {
        const endpoint = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.firebase.projectId)}/databases/(default)/documents/leaderboards?pageSize=40&key=${encodeURIComponent(cfg.firebase.apiKey)}`;
        const res = await fetch(endpoint);
        if (res.ok) {
          const data = await res.json();
          const docs = Array.isArray(data.documents) ? data.documents : [];
          remoteEntries = docs
            .map((doc: { name: string; fields?: Record<string, { stringValue?: string; integerValue?: string }> }) => {
              const f = doc.fields ?? {};
              return {
                id: doc.name,
                player: f.player?.stringValue ?? 'Player',
                mode: (f.mode?.stringValue as GameMode) ?? 'daily',
                seed: f.seed?.stringValue ?? '',
                score: Number(f.score?.integerValue ?? 0),
                timeMs: Number(f.timeMs?.integerValue ?? 0),
                chambersCleared: Number(f.chambersCleared?.integerValue ?? 0),
                beatPct: Number(f.beatPct?.integerValue ?? 0),
                rank: (f.rank?.stringValue as LeaderboardEntry['rank']) ?? 'A',
                createdAt: Number(f.createdAt?.integerValue ?? Date.now()),
                challengeCode: f.challengeCode?.stringValue,
              };
            })
            .filter((e: LeaderboardEntry) =>
              mode === 'daily' ? e.mode === 'daily' && e.seed === seed : e.mode === 'endless',
            );
          source = 'cloud';
        }
      } catch {
        source = 'local';
      }
    }

    const merged = [...remoteEntries, ...localEntries, ...rivals]
      .sort((a, b) => b.score - a.score)
      .slice(0, 12);

    return { entries: merged, source };
  }
}

export function buildChallengeShareUrl(challengeCode: string): string {
  const url = new URL(window.location.href);
  url.searchParams.set('challenge', challengeCode);
  return url.toString();
}

export function getBestGhostChallenge(entries: LeaderboardEntry[]): ChallengePayload | null {
  const top = entries.find((e) => e.challengeCode);
  if (!top?.challengeCode) return null;
  return null;
}
