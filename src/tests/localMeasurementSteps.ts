import { screen, within } from '@testing-library/react';
import type { UserEvent } from '@testing-library/user-event';
import { vi } from 'vitest';

/** צעדים משותפים לבדיקות של ריצת AOI מקומי דרך המסך: שיוך, אימות, פתיחה והורדות. */

interface Download {
  filename: string;
  blob: Blob;
}
const downloads: Download[] = [];
let pendingBlob: Blob | null = null;

export function captureDownloads(): void {
  downloads.length = 0;
  pendingBlob = null;
  // jsdom אינו מממש הורדות: הקובץ נלכד כאן בזיכרון.
  URL.createObjectURL = vi.fn((blob: Blob | MediaSource) => {
    pendingBlob = blob instanceof Blob ? blob : null;
    return 'blob:reading-lab-test';
  });
  URL.revokeObjectURL = vi.fn();
  vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
    if (pendingBlob) downloads.push({ filename: this.download, blob: pendingBlob });
  });
}

export async function downloaded(filename: string): Promise<string> {
  const entry = downloads.find((download) => download.filename === filename);
  if (entry === undefined) throw new Error(`no download ${filename}`);
  return new TextDecoder().decode(await entry.blob.arrayBuffer());
}

/** שורות של CSV פשוט (בלי מירכאות), לפי שם העמודה. */
export async function rowsOf(filename: string): Promise<Record<string, string>[]> {
  const [header = '', ...lines] = (await downloaded(filename)).trim().split('\r\n');
  const names = header.split(',');
  return lines.map((line) => Object.fromEntries(line.split(',').map((cell, index) => [names[index] ?? '', cell])));
}

export interface View {
  user: UserEvent;
}

export async function createLocalRun(view: View, code: string) {
  await view.user.type(screen.getByLabelText('קוד ריצה חדשה'), code);
  await view.user.click(within(screen.getByRole('group', { name: /מקור המדידה של הריצה/ })).getByRole('radio', { name: /AOI מקומי/ }));
  await view.user.click(screen.getByRole('button', { name: 'יצירת ריצה' }));
  await screen.findByText(`הריצה ${code} נוצרה, וההגדרות הנוכחיות נשמרו בה.`);
}

export function folder(name: string): HTMLElement {
  const report = screen.getByRole('region', { name: 'דוח הייבוא' });
  const section = within(report).getByRole('heading', { level: 3, name }).closest('section');
  if (section === null) throw new Error('folder report missing');
  return section;
}

export async function confirmFolder(view: View, name: string, imageId: string) {
  await view.user.selectOptions(screen.getByLabelText(`תמונת ייחוס לתיקייה ${name}`), imageId);
  await view.user.click(within(folder(name)).getByRole('button', { name: 'אישור השיוך' }));
  await within(folder(name)).findByText(/\(לפי תוכן זהה\)/);
}

export async function openVerification(view: View, name: string) {
  await view.user.click(within(folder(name)).getByRole('button', { name: 'אימות קואורדינטות' }));
  return screen.findByRole('dialog', { name: 'אימות קואורדינטות' });
}

export function answer(dialog: HTMLElement, quadrant: RegExp, label: string): HTMLElement {
  return within(within(dialog).getByRole('group', { name: quadrant })).getByRole('radio', { name: label });
}

export async function verifyFolder(view: View, name: string) {
  const dialog = await openVerification(view, name);
  await view.user.click(answer(dialog, /^למעלה משמאל/, 'תואם'));
  await view.user.click(answer(dialog, /^למעלה מימין/, 'אין נקודה לבדיקה'));
  await view.user.click(answer(dialog, /^למטה משמאל/, 'אין נקודה לבדיקה'));
  await view.user.click(answer(dialog, /^למטה מימין/, 'תואם'));
  for (const checkbox of within(dialog).getAllByRole('checkbox')) await view.user.click(checkbox);
  await view.user.click(within(dialog).getByRole('button', { name: 'אישור הקואורדינטות' }));
  await within(folder(name)).findByText(/הקואורדינטות אומתו/);
}

export function savedStatus(): HTMLElement {
  return screen.getByRole('list', { name: 'מצב ההחלטות השמורות' });
}

export async function openRun(view: View, code: string) {
  await view.user.selectOptions(screen.getByLabelText('ריצה קיימת'), `${code} · AOI מקומי מאושר`);
  await view.user.click(screen.getByRole('button', { name: 'פתיחת הריצה' }));
  await screen.findByRole('heading', { name: 'ההחלטות השמורות על מקטעים' });
}

export function childRow(code: string): HTMLElement {
  const region = screen.getByRole('region', { name: 'קשב לטקסט לפי ילד/ה' });
  const row = within(region)
    .getAllByRole('row')
    .find((entry) => within(entry).queryByRole('rowheader')?.textContent === code);
  if (row === undefined) throw new Error(`no row for ${code}`);
  return row;
}
