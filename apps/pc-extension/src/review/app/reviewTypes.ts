import type React from 'react';
import type { ExplainedLine, MoveReview } from '@lichessreview/review-core';

/** Setter returned by `useState`. */
export type SetState<T> = React.Dispatch<React.SetStateAction<T>>;

/** Tabs of the right-hand Coach panel. */
export type ReviewTab = 'overview' | 'review' | 'profile';

/** State of the "Paste PGN" dialog (null while closed). */
export type PgnDialogState = { text: string; error?: string } | null;

/** One step of an explained best line / threat. */
export type ExplainStep = ExplainedLine['steps'][number];

/** A White/Black pair in the Lichess two-column move table. */
export type MoveRow = { num: number; white?: { m: MoveReview; idx: number }; black?: { m: MoveReview; idx: number } };
