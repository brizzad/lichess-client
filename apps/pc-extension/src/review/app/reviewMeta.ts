import type { MoveClassification } from '@lichessreview/review-core';

export interface ClassMeta {
  label: string;
  color: string;
  textColor?: string;
}

export const CLASS_META: Record<MoveClassification, ClassMeta> = {
  brilliant: { label: 'Brilliant', color: '#1baca6' },
  great: { label: 'Great', color: '#5c8bb0' },
  best: { label: 'Best', color: '#81b64c' },
  excellent: { label: 'Excellent', color: '#96bc4b' },
  good: { label: 'Good', color: '#7fa650' },
  solid_missed_line: { label: 'Solid (Elo)', color: '#629924' },
  book: { label: 'Book', color: '#a88865' },
  forced: { label: 'Forced', color: '#7c7a76' },
  inaccuracy: { label: 'Inaccuracy', color: '#f7c631', textColor: '#111' },
  mistake: { label: 'Mistake', color: '#e58f2a', textColor: '#111' },
  miss: { label: 'Miss', color: '#e06c75' },
  blunder: { label: 'Blunder', color: '#ca3431' },
};

/** Make a semantic (classification/status) colour readable as text on the page in light and dark themes. */
export const onPage = (c: string) => `color-mix(in oklab, ${c} 75%, var(--c-font-clearer))`;

export const TALLY_ORDER: MoveClassification[] = [
  'brilliant',
  'great',
  'best',
  'excellent',
  'good',
  'solid_missed_line',
  'book',
  'inaccuracy',
  'mistake',
  'miss',
  'blunder',
];

export const ELO_PRESETS = [100, 400, 800, 1200, 1600, 2000];
