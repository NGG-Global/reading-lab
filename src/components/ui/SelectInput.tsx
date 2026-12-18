import type { SelectHTMLAttributes } from 'react';
import { cn } from '../../utils/cn';
import { INPUT_CLASS } from './Field';

interface SelectOption<T extends string> {
  value: T;
  label: string;
}

interface SelectInputProps<T extends string>
  extends Omit<SelectHTMLAttributes<HTMLSelectElement>, 'value' | 'onChange'> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (value: T) => void;
}

/** רשימת בחירה. הערכים מוגבלים לאפשרויות שהוגדרו, ולכן הבחירה בטוחה מבחינת הטיפוס. */
export function SelectInput<T extends string>({
  value,
  options,
  onChange,
  className,
  ...props
}: SelectInputProps<T>) {
  return (
    <select
      {...props}
      value={value}
      onChange={(event) => {
        const selected = options.find((option) => option.value === event.target.value);
        if (selected) onChange(selected.value);
      }}
      className={cn(INPUT_CLASS, 'pe-8', className)}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
