import { useEffect } from 'react';
import { FixationLoader } from '../brand/FixationLoader';

interface AuthLoadingScreenProps {
  label: string;
}

/** טעינה או בדיקת הרשאה, לפני שמוצג ממשק כלשהו. */
export function AuthLoadingScreen({ label }: AuthLoadingScreenProps) {
  useEffect(() => {
    document.title = 'Daniel Test';
  }, []);
  return (
    <div className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <FixationLoader label={label} />
    </div>
  );
}
