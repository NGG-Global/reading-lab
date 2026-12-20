import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { SceneVideoBatchContext, type SceneVideoBatchValue } from '../hooks/sceneVideoBatchContext';
import { readSceneVideoBatch, type SceneBatchEntry, type SceneVideoBatch } from '../services/sceneVideoBatch';
import { readTextFile } from '../utils/files';

function entriesOf(files: readonly File[]): SceneBatchEntry<File>[] {
  return files.map((file) => ({
    path: file.webkitRelativePath || file.name,
    size: file.size,
    handle: file,
    readText: (maxBytes) => readTextFile(file, maxBytes),
  }));
}

/**
 * מחזיק את תיקיית הייצוא של וידאו הסצנה שנבחרה במכשיר (שלב 15). הרכיב יושב מתחת
 * ל-`ResearchApp`, ולכן הבחירה נמחקת ביציאה מהמערכת, בפקיעת ההתחברות, בהחלפת מחקר
 * ובטעינה מחדש. נקראים רק קובצי `info.json`; קובצי הווידאו נשארים ידיות בלבד, ושום דבר
 * אינו נשמר בדפדפן או נשלח.
 */
export function SceneVideoBatchProvider({ children }: { children: ReactNode }) {
  const [state, setState] = useState<{ batch: SceneVideoBatch<File> | null; version: number }>({
    batch: null,
    version: 0,
  });
  const [reading, setReading] = useState(false);
  // כל בחירה או הסרה מקדמת את המונה, כך שקריאה ישנה שהסתיימה מאוחר אינה נכנסת.
  const generation = useRef(0);
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);

  const select = useCallback((files: readonly File[]) => {
    if (files.length === 0) return;
    generation.current += 1;
    const current = generation.current;
    setReading(true);
    void readSceneVideoBatch(entriesOf(files)).then((result) => {
      if (!mounted.current || current !== generation.current) return;
      setState((current) => ({ batch: result, version: current.version + 1 }));
      setReading(false);
    });
  }, []);

  const clear = useCallback(() => {
    generation.current += 1;
    setState((current) => (current.batch === null ? current : { batch: null, version: current.version + 1 }));
    setReading(false);
  }, []);

  const value = useMemo<SceneVideoBatchValue>(
    () => ({ batch: state.batch, version: state.version, reading, select, clear }),
    [state, reading, select, clear],
  );
  return <SceneVideoBatchContext value={value}>{children}</SceneVideoBatchContext>;
}
