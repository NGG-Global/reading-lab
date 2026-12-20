/*
 * טביעה קצרה של רצף מחרוזות, לזיהוי שינוי (למשל בפרשנות של מקטע מאז שאושר). אין זו
 * הצפנה ואין בה סוד: שני גיבובים בני 32 סיביות, בשיטת FNV-1a עם ערבוב סופי, מצורפים
 * ל-64 סיביות. הסיכוי ששתי פרשנויות שונות יקבלו אותה טביעה זניח לשימוש הזה.
 */

export interface Fingerprint {
  /** מוסיף חלק; החלקים מופרדים, כך ש-`ab`+`c` שונה מ-`a`+`bc`. */
  add: (part: string) => void;
  /** הטביעה, ב-16 תווים הקסדצימליים. */
  digest: () => string;
}

function mix(value: number): number {
  let h = value;
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

export function createFingerprint(): Fingerprint {
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  const step = (code: number) => {
    a = Math.imul(a ^ code, 0x01000193);
    b = Math.imul(b ^ code, 0x5bd1e995);
  };
  return {
    add(part: string) {
      for (let index = 0; index < part.length; index += 1) step(part.charCodeAt(index));
      // תו מפריד ואורך החלק: גבולות החלקים נכללים בטביעה.
      step(0x1f);
      step(part.length & 0xffff);
    },
    digest() {
      return `${mix(a).toString(16).padStart(8, '0')}${mix(b ^ a).toString(16).padStart(8, '0')}`;
    },
  };
}
