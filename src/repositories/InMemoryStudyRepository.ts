import type {
  DatasetChanges,
  ExperimentalCondition,
  Participant,
  Questionnaire,
  Recording,
  ResearchTask,
  Session,
  Story,
  StudyDataset,
} from '../models';
import { applyDatasetChanges } from './applyChanges';
import type { SessionScopedStudyRepository, Unsubscribe } from './StudyRepository';

/**
 * מימוש בזיכרון בלבד.
 *
 * הנתונים אינם נשמרים ב-localStorage, ב-IndexedDB או בכל אמצעי אחסון אחר,
 * ונמחקים עם רענון העמוד. כל קריאה מחזירה עותק, כך ששינוי בצד התצוגה
 * אינו משפיע על המקור.
 */
export class InMemoryStudyRepository implements SessionScopedStudyRepository {
  private dataset: StudyDataset | null;
  private readonly listeners = new Set<() => void>();

  constructor(initialDataset: StudyDataset | null = null) {
    this.dataset = initialDataset ? structuredClone(initialDataset) : null;
  }

  getDataset(): Promise<StudyDataset | null> {
    return Promise.resolve(this.dataset ? structuredClone(this.dataset) : null);
  }

  listStories(): Promise<Story[]> {
    return Promise.resolve(structuredClone(this.dataset?.stories ?? []));
  }

  listParticipants(): Promise<Participant[]> {
    return Promise.resolve(structuredClone(this.dataset?.participants ?? []));
  }

  listSessions(): Promise<Session[]> {
    return Promise.resolve(structuredClone(this.dataset?.sessions ?? []));
  }

  listConditions(): Promise<ExperimentalCondition[]> {
    return Promise.resolve(structuredClone(this.dataset?.conditions ?? []));
  }

  listRecordings(): Promise<Recording[]> {
    return Promise.resolve(structuredClone(this.dataset?.recordings ?? []));
  }

  listQuestionnaires(): Promise<Questionnaire[]> {
    return Promise.resolve(structuredClone(this.dataset?.questionnaires ?? []));
  }

  listTasks(): Promise<ResearchTask[]> {
    return Promise.resolve(structuredClone(this.dataset?.tasks ?? []));
  }

  replaceDataset(dataset: StudyDataset): Promise<void> {
    this.dataset = structuredClone(dataset);
    this.notify();
    return Promise.resolve();
  }

  applyChanges(changes: DatasetChanges): Promise<void> {
    if (!this.dataset) {
      return Promise.reject(new Error('No dataset is loaded.'));
    }
    this.dataset = applyDatasetChanges(this.dataset, structuredClone(changes));
    this.notify();
    return Promise.resolve();
  }

  clear(): Promise<void> {
    this.dataset = null;
    this.notify();
    return Promise.resolve();
  }

  /** משחרר את הנתונים ואת המאזינים, בלי להודיע להם (הרכיבים שהאזינו כבר אינם מוצגים). */
  dispose(): void {
    this.dataset = null;
    this.listeners.clear();
  }

  subscribe(listener: () => void): Unsubscribe {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private notify(): void {
    for (const listener of this.listeners) {
      listener();
    }
  }
}
