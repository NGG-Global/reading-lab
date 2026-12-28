import { useState } from 'react';
import { useCoverageView } from '../../hooks/useCoverage';
import type { Story } from '../../models';
import { ALIAS_PATTERN, DEFAULT_BOOK_ALIASES } from '../../services/enrichmentNames';
import { Button } from '../ui/Button';
import { Field, INPUT_CLASS } from '../ui/Field';

/** הקיצורים של הספרים בשמות ההעשרות. נשמרים לביקור זה בלבד, ומשמשים להצעות ולא לאישור. */
export function AliasEditor({ stories }: { stories: readonly Story[] }) {
  const { aliases, setAliases } = useCoverageView();
  const codeOf = (storyId: string) => aliases.find((alias) => alias.storyId === storyId)?.code ?? '';
  const [draft, setDraft] = useState<Readonly<Record<string, string>>>(() => Object.fromEntries(stories.map((story) => [story.id, codeOf(story.id)])));
  const entries = stories.map((story) => ({ story, code: (draft[story.id] ?? '').trim().toUpperCase() }));
  const errorOf = (code: string) =>
    code === ''
      ? null
      : !ALIAS_PATTERN.test(code)
        ? 'אותיות אנגליות וספרות, בין 2 ל-12 תווים.'
        : entries.filter((entry) => entry.code === code).length > 1
          ? 'הקיצור כבר משמש ספר אחר.'
          : null;
  const isValid = entries.every((entry) => errorOf(entry.code) === null);
  return (
    <div className="space-y-3">
      <p className="text-sm leading-relaxed text-ink-2">
        שם מומלץ להעשרה הוא קיצור הספר, השפה ומספר הכפולה, למשל <bdi dir="ltr">NMW_HE_01</bdi>. השם מסייע לזהות את הכפולה ואינו חובה.
        הקיצורים נשמרים לביקור זה בלבד.
      </p>
      <div className="flex flex-wrap items-start gap-3">
        {entries.map(({ story, code }) => (
          <Field key={story.id} label={story.titleHe} error={errorOf(code)} className="w-44">
            {(control) => (
              <input
                {...control}
                dir="ltr"
                autoComplete="off"
                spellCheck={false}
                className={INPUT_CLASS}
                value={draft[story.id] ?? ''}
                onChange={(event) => {
                  setDraft({ ...draft, [story.id]: event.target.value });
                }}
              />
            )}
          </Field>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          disabled={!isValid}
          onClick={() => {
            setAliases(entries.filter((entry) => entry.code !== '').map((entry) => ({ storyId: entry.story.id, code: entry.code })));
          }}
        >
          שימוש בקיצורים
        </Button>
        <Button
          size="sm"
          variant="ghost"
          onClick={() => {
            setAliases(DEFAULT_BOOK_ALIASES);
            setDraft(Object.fromEntries(DEFAULT_BOOK_ALIASES.map((alias) => [alias.storyId, alias.code])));
          }}
        >
          חזרה לברירת המחדל
        </Button>
      </div>
    </div>
  );
}
