/**
 * צבעי התרשימים. ערכים קבועים (ולא משתני CSS) משום שהם מועברים כמאפייני SVG.
 * סדרה יחידה – צבע הנתונים הוא הטורקיז של המותג; קווי עזר בגווני נייבי בהירים.
 */
export const CHART_COLORS = {
  series: '#01807c',
  seriesActive: '#046866',
  grid: '#e3e8ee',
  axis: '#cdd5df',
  tick: '#4a566b',
  cursor: '#eef8f7',
} as const;
