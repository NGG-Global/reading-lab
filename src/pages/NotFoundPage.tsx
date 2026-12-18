import { Link } from 'react-router';
import { EmptyState } from '../components/ui/EmptyState';

export function NotFoundPage() {
  return (
    <EmptyState
      title="העמוד לא נמצא"
      description="הכתובת שהוזנה אינה מובילה לעמוד קיים במערכת."
      action={
        <Link
          to="/"
          className="inline-flex min-h-11 items-center rounded-md bg-accent px-4 text-sm font-medium text-white shadow-xs hover:bg-accent-hover"
        >
          חזרה לסקירה הכללית
        </Link>
      }
    />
  );
}
