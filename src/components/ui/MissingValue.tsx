import { MISSING_VALUE } from '../../utils/format';

interface MissingValueProps {
  /** ההסבר שיוקרא לקורא מסך במקום הקו. */
  label: string;
}

/** ערך חסר: קו על המסך, והסבר מילולי לקורא מסך. ערך חסר אינו מוצג כאפס. */
export function MissingValue({ label }: MissingValueProps) {
  return (
    <span className="text-slate-500">
      <span aria-hidden="true">{MISSING_VALUE}</span>
      <span className="sr-only">{label}</span>
    </span>
  );
}
