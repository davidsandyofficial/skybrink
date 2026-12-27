import type { ChallengePayload, GhostFrame } from '../engine/types';

function toBase64Url(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function fromBase64Url(token: string): string {
  const pad = token.length % 4 === 0 ? '' : '='.repeat(4 - (token.length % 4));
  const b64 = token.replace(/-/g, '+').replace(/_/g, '/') + pad;
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

/**
 * Encodes a run summary + compact ghost trace into a URL-safe challenge token
 * so players can paste a direct sandymusiclab.com/skybrink/?challenge=... link
 * that works even without a dedicated backend!
 */
export function encodeChallenge(payload: ChallengePayload): string {
  // Downsample ghost to max 160 keyframes so URL stays compact (~1.8 KB)
  const stride = Math.max(1, Math.ceil(payload.frames.length / 160));
  const compactFrames: Array<[number, number, number, 1 | -1, number, number]> = [];
  for (let i = 0; i < payload.frames.length; i += stride) {
    const f = payload.frames[i];
    compactFrames.push([f.t, f.x, f.y, f.f, f.a, f.c]);
  }

  const wire = {
    v: 1,
    s: payload.seed,
    m: payload.mode,
    p: payload.player.slice(0, 18),
    sc: payload.score,
    tm: payload.timeMs,
    bp: payload.beatPct,
    r: payload.rank,
    g: compactFrames,
  };
  return toBase64Url(JSON.stringify(wire));
}

export function decodeChallenge(token: string): ChallengePayload | null {
  try {
    const parsed = JSON.parse(fromBase64Url(token));
    if (!parsed || parsed.v !== 1 || !Array.isArray(parsed.g)) return null;
    const frames: GhostFrame[] = parsed.g.map(
      (row: [number, number, number, 1 | -1, number, number]) => ({
        t: Number(row[0]) || 0,
        x: Number(row[1]) || 430,
        y: Number(row[2]) || 430,
        f: row[3] === -1 ? -1 : 1,
        a: Number(row[4]) || 0,
        c: Number(row[5]) || 1,
      }),
    );

    return {
      v: 1,
      seed: String(parsed.s || ''),
      mode: parsed.m === 'endless' ? 'endless' : 'daily',
      player: String(parsed.p || 'Challenger').slice(0, 18),
      score: Number(parsed.sc) || 0,
      timeMs: Number(parsed.tm) || 0,
      beatPct: Number(parsed.bp) || 0,
      rank: parsed.r || 'S',
      frames,
    };
  } catch {
    return null;
  }
}
