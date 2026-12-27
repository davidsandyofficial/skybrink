/**
 * Deterministic Mulberry32 PRNG and UTC Daily Setlist seed helpers.
 */
export function hashString(input: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

export class SeededRng {
  private state: number;

  constructor(seed: string | number) {
    this.state = typeof seed === 'number' ? seed >>> 0 : hashString(seed);
    if (this.state === 0) this.state = 0x9e3779b9;
  }

  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  range(min: number, max: number): number {
    return min + this.next() * (max - min);
  }

  int(min: number, maxInclusive: number): number {
    return Math.floor(this.range(min, maxInclusive + 1));
  }

  pick<T>(items: readonly T[]): T {
    return items[Math.floor(this.next() * items.length)];
  }

  shuffle<T>(items: readonly T[]): T[] {
    const out = [...items];
    for (let i = out.length - 1; i > 0; i--) {
      const j = Math.floor(this.next() * (i + 1));
      [out[i], out[j]] = [out[j], out[i]];
    }
    return out;
  }
}

export function getDailySetlistSeed(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `SKY-${y}${m}${d}`;
}

export function getDailyMusicalKey(seed: string): { label: string; rootMidi: number; baseBpm: number } {
  const rng = new SeededRng(`${seed}-key`);
  const keys = [
    { label: 'D min', rootMidi: 50 },
    { label: 'E min', rootMidi: 52 },
    { label: 'A min', rootMidi: 45 },
    { label: 'G min', rootMidi: 43 },
    { label: 'F# min', rootMidi: 42 },
  ];
  const chosen = rng.pick(keys);
  const baseBpm = 108 + rng.int(0, 4) * 4; // 108..124 BPM
  return { ...chosen, baseBpm };
}
