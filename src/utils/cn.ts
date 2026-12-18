/** מחבר שמות מחלקות CSS ומדלג על ערכים ריקים. */
export function cn(...classes: (string | false | null | undefined)[]): string {
  return classes.filter(Boolean).join(' ');
}
