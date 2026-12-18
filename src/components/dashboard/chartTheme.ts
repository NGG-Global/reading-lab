/**
 * צבעי התרשימים. ערכים קבועים (ולא משתני CSS) משום שהם מועברים כמאפייני SVG.
 * כל הסדרות בשלב זה הן סדרה יחידה, ולכן נעשה שימוש בצבע נתונים אחד – טורקיז.
 */
export const CHART_COLORS = {
  series: '#0f766e',
  seriesActive: '#115e59',
  grid: '#e1e5eb',
  axis: '#cbd2dc',
  tick: '#475569',
  cursor: '#f2f5f9',
} as const;
