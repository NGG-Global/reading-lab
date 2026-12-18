import { Compass } from 'lucide-react';
import { Link } from 'react-router';
import { EmptyState } from '../components/ui/EmptyState';

export function NotFoundPage() {
  return (
    <EmptyState
      icon={Compass}
      title="העמוד לא נמצא"
      description="הכתובת שהוזנה אינה מובילה לעמוד קיים במערכת."
      action={
        <Link
          to="/"
          className="inline-flex min-h-11 items-center rounded-md bg-navy-900 px-4 text-sm font-medium text-white hover:bg-navy-800"
        >
          חזרה לסקירה הכללית
        </Link>
      }
    />
  );
}
