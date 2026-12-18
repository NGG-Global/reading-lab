export type QualityReviewStatus = 'pending' | 'approved' | 'rejected';

export type MappingStatus = 'not_started' | 'in_progress' | 'completed';

/** הקלטת מעקב עיניים שנאספה במפגש. */
export interface Recording {
  /** מזהה הקלטה, למשל RL-R-0031. */
  id: string;
  sessionId: string;
  durationSeconds: number;
  qualityReview: QualityReviewStatus;
  /** מיפוי נתוני המבט. רלוונטי רק להקלטות שאושרו בבקרת האיכות. */
  mapping: MappingStatus;
}
