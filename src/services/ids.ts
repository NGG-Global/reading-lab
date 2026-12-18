/**
 * מקצה מזהים פנימיים רציפים בתבנית `RL-<prefix>-<number>`.
 * המספר הבא גדול מכל מספר קיים, כך שמזהה אינו ממוחזר גם אחרי הסרת רשומה.
 */
export function createIdAllocator(
  prefix: string,
  width: number,
  existingIds: Iterable<string>,
): () => string {
  const pattern = new RegExp(`^RL-${prefix}-(\\d+)$`);
  let last = 0;
  for (const id of existingIds) {
    const match = pattern.exec(id);
    if (match?.[1] !== undefined) {
      last = Math.max(last, Number(match[1]));
    }
  }
  return () => {
    last += 1;
    return `RL-${prefix}-${String(last).padStart(width, '0')}`;
  };
}
