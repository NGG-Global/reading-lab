import { useEffect, useMemo, useRef, useState } from 'react';
import { useStoredReferenceImages } from '../../hooks/useReferenceImageStore';
import type { ReferenceImage } from '../../models';
import { ReferenceImageView } from './ReferenceImageView';

/**
 * תמונת ייחוס שיורדת מהמאגר רק כשהיא מתקרבת לאזור הנראה, ואינה מוחזקת בזיכרון אחרי שיצאה
 * ממנו. בסביבה בלי `IntersectionObserver` היא נטענת מיד.
 */
export function LazyReferenceImage({
  image,
  label,
  enabled = true,
  className,
}: {
  image: ReferenceImage;
  label: string;
  enabled?: boolean;
  className?: string;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(() => typeof IntersectionObserver === 'undefined');
  useEffect(() => {
    const element = ref.current;
    if (element === null || typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(
      (entries) => {
        setVisible(entries.at(-1)?.isIntersecting ?? false);
      },
      { rootMargin: '200px' },
    );
    observer.observe(element);
    return () => {
      observer.disconnect();
    };
  }, []);
  const images = useMemo(() => [image], [image]);
  useStoredReferenceImages(images, enabled && visible);
  return (
    <div ref={ref}>
      <ReferenceImageView image={image} label={label} {...(className === undefined ? {} : { className })} />
    </div>
  );
}
