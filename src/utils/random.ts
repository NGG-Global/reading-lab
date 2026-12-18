/** מחולל מספרים פסאודו-אקראי דטרמיניסטי (mulberry32). משמש ליצירת נתוני הדגמה יציבים. */
export interface SeededRandom {
  /** מספר בטווח [0, 1). */
  next(): number;
  /** מספר שלם בטווח [min, max], כולל הקצוות. */
  int(min: number, max: number): number;
  /** בוחר ערך לפי משקלות יחסיות. */
  weighted<T>(options: readonly (readonly [value: T, weight: number])[]): T;
}

export function createSeededRandom(seed: number): SeededRandom {
  let state = seed >>> 0;

  const next = (): number => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4_294_967_296;
  };

  const int = (min: number, max: number): number => min + Math.floor(next() * (max - min + 1));

  const weighted = <T,>(options: readonly (readonly [value: T, weight: number])[]): T => {
    const last = options.at(-1);
    if (!last) {
      throw new RangeError('נדרשת לפחות אפשרות אחת לבחירה.');
    }
    const total = options.reduce((sum, [, weight]) => sum + weight, 0);
    let threshold = next() * total;
    for (const [value, weight] of options) {
      threshold -= weight;
      if (threshold < 0) return value;
    }
    return last[0];
  };

  return { next, int, weighted };
}
