import type { CosmeticId, LeaderboardEntry, PlayerProfile, UserSettings } from '../engine/types';

const KEYS = {
  settings: 'skybrink_v1_settings',
  profile: 'skybrink_v1_profile',
  leaderboard: 'skybrink_v1_leaderboard',
  dailyBest: 'skybrink_v1_daily_best',
  endlessBest: 'skybrink_v1_endless_best',
} as const;

export const DEFAULT_SETTINGS: UserSettings = {
  volume: 0.75,
  audioOffsetMs: 0,
  shakeScale: 0.85,
  playerName: 'ValeKnight',
  showGhost: true,
  muted: false,
};

export const DEFAULT_PROFILE: PlayerProfile = {
  uid: null,
  email: null,
  displayName: 'ValeKnight',
  photoURL: null,
  isCloudSignedIn: false,
  unlockedCosmetics: [],
  equippedSkin: 'default',
  equippedChime: 'default',
  founderPass: false,
};

function safeRead<T>(key: string, fallback: T): T {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    return { ...fallback, ...JSON.parse(raw) };
  } catch {
    return fallback;
  }
}

function safeWrite(key: string, value: unknown): void {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    // Ignore storage quota or private-mode restrictions
  }
}

export function loadSettings(): UserSettings {
  return safeRead<UserSettings>(KEYS.settings, DEFAULT_SETTINGS);
}

export function saveSettings(settings: UserSettings): void {
  safeWrite(KEYS.settings, settings);
}

export function loadProfile(): PlayerProfile {
  return safeRead<PlayerProfile>(KEYS.profile, DEFAULT_PROFILE);
}

export function saveProfile(profile: PlayerProfile): void {
  safeWrite(KEYS.profile, profile);
}

export function grantCosmeticLocally(id: CosmeticId): PlayerProfile {
  const profile = loadProfile();
  if (!profile.unlockedCosmetics.includes(id)) {
    profile.unlockedCosmetics = [...profile.unlockedCosmetics, id];
  }
  if (id === 'founder_pass') {
    profile.founderPass = true;
  }
  if (id === 'skin_solar' || id === 'skin_cobalt') {
    profile.equippedSkin = id;
  }
  if (id === 'chime_celestial') {
    profile.equippedChime = id;
  }
  saveProfile(profile);
  return profile;
}

export function loadLocalLeaderboard(): LeaderboardEntry[] {
  try {
    const raw = window.localStorage.getItem(KEYS.leaderboard);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveLocalLeaderboardEntry(entry: LeaderboardEntry): LeaderboardEntry[] {
  const existing = loadLocalLeaderboard();
  const next = [...existing, entry]
    .sort((a, b) => b.score - a.score)
    .slice(0, 60);
  safeWrite(KEYS.leaderboard, next);
  return next;
}

export function loadBestDaily(seed: string): { score: number; timeMs: number } | null {
  try {
    const raw = window.localStorage.getItem(`${KEYS.dailyBest}_${seed}`);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveBestDaily(seed: string, score: number, timeMs: number): void {
  const prev = loadBestDaily(seed);
  if (!prev || score > prev.score) {
    safeWrite(`${KEYS.dailyBest}_${seed}`, { score, timeMs });
  }
}

export function loadBestEndless(): { wave: number; score: number } | null {
  try {
    const raw = window.localStorage.getItem(KEYS.endlessBest);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function saveBestEndless(wave: number, score: number): void {
  const prev = loadBestEndless();
  if (!prev || wave > prev.wave || (wave === prev.wave && score > prev.score)) {
    safeWrite(KEYS.endlessBest, { wave, score });
  }
}
