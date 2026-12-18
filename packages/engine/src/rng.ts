export interface WeightedItem<T> {
  item: T;
  weight: number;
}

export class SeededRNG {
  private state: number;

  constructor(seed: number) {
    this.state = seed | 0;
  }

  static fromState(state: number): SeededRNG {
    return new SeededRNG(state);
  }

  getState(): number {
    return this.state;
  }

  nextFloat(): number {
    this.state = (this.state + 0x6d2b79f5) | 0;
    let t = Math.imul(this.state ^ (this.state >>> 15), 1 | this.state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }

  nextInt(maxExclusive: number): number {
    if (maxExclusive <= 1) {
      return 0;
    }
    return Math.floor(this.nextFloat() * maxExclusive);
  }

  pickWeighted<T>(entries: ReadonlyArray<WeightedItem<T>>): T | null {
    if (entries.length === 0) {
      return null;
    }
    let totalWeight = 0;
    for (const entry of entries) {
      if (entry.weight > 0) {
        totalWeight += entry.weight;
      }
    }
    if (totalWeight <= 0) {
      const first = entries[0];
      return first ? first.item : null;
    }

    let threshold = this.nextFloat() * totalWeight;
    for (const entry of entries) {
      if (entry.weight <= 0) {
        continue;
      }
      threshold -= entry.weight;
      if (threshold < 0) {
        return entry.item;
      }
    }
    const last = entries[entries.length - 1];
    return last ? last.item : null;
  }
}
