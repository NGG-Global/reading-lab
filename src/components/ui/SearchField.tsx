import { Search, X } from 'lucide-react';
import { cn } from '../../utils/cn';

interface SearchFieldProps {
  value: string;
  onChange: (value: string) => void;
  label: string;
  placeholder?: string;
  className?: string;
}

/** שדה חיפוש עם כפתור ניקוי. */
export function SearchField({ value, onChange, label, placeholder, className }: SearchFieldProps) {
  return (
    <div className={cn('relative', className)}>
      <Search
        size={16}
        aria-hidden="true"
        className="pointer-events-none absolute start-3 top-1/2 -translate-y-1/2 text-ink-3"
      />
      <input
        type="search"
        value={value}
        aria-label={label}
        placeholder={placeholder}
        autoComplete="off"
        spellCheck={false}
        onChange={(event) => {
          onChange(event.target.value);
        }}
        className="h-10 w-full rounded-md border border-line-strong bg-surface ps-9 pe-9 text-sm text-ink shadow-xs transition-colors duration-150 placeholder:text-ink-3 hover:border-navy-300 focus:border-accent focus:outline-none focus-visible:outline-2 focus-visible:outline-offset-0 focus-visible:outline-accent [&::-webkit-search-cancel-button]:hidden"
      />
      {value ? (
        <button
          type="button"
          onClick={() => {
            onChange('');
          }}
          aria-label="ניקוי החיפוש"
          className="absolute end-1 top-1/2 flex size-8 -translate-y-1/2 items-center justify-center rounded-sm text-ink-3 hover:bg-surface-hover hover:text-ink"
        >
          <X size={15} aria-hidden="true" />
        </button>
      ) : null}
    </div>
  );
}
