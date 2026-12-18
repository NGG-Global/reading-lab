import type { ReactNode } from 'react';
import type { DataOrigin } from '../models';
import { LocalDataNotice } from './LocalDataNotice';
import { SyntheticDataNotice } from './SyntheticDataNotice';

interface DataOriginNoticeProps {
  origin: DataOrigin;
  actions?: ReactNode;
}

/** ההודעה על מקור הנתונים, המוצגת בכל עמוד שבו מופיעות רשומות. */
export function DataOriginNotice({ origin, actions }: DataOriginNoticeProps) {
  return origin === 'synthetic' ? (
    <SyntheticDataNotice actions={actions} />
  ) : (
    <LocalDataNotice actions={actions} />
  );
}
