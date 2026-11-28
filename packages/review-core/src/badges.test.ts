import { describe, it, expect } from 'vitest';
import {
  ALL_LCC_BADGE_IDS,
  FORBIDDEN_CHESS_TITLES,
  LCC_BADGE_CATALOG,
  getLccBadgeDefinition,
  sanitizeLccBadges,
} from './badges.js';

describe('Lichess Client custom badges', () => {
  it('supports multiple stacked badges (3+) and preserves order while deduplicating', () => {
    const badges = sanitizeLccBadges(['dev', 'YT', 'tw', 'yt', 'COACH', 'VIP']);
    expect(badges).toEqual(['DEV', 'YT', 'TW', 'COACH', 'VIP']);
  });

  it('strictly blocks official chess titles (GM, IM, FM, etc.) handled by Lichess', () => {
    for (const title of FORBIDDEN_CHESS_TITLES) {
      expect(getLccBadgeDefinition(title)).toBeNull();
    }
    const mixed = sanitizeLccBadges(['GM', 'IM', 'DEV', 'FM', 'YT', 'BOT', 'TW']);
    expect(mixed).toEqual(['DEV', 'YT', 'TW']);
  });

  it('defines valid metadata for every catalog badge', () => {
    expect(ALL_LCC_BADGE_IDS).toContain('DEV');
    expect(ALL_LCC_BADGE_IDS).toContain('YT');
    expect(ALL_LCC_BADGE_IDS).toContain('TW');
    for (const id of ALL_LCC_BADGE_IDS) {
      const def = LCC_BADGE_CATALOG[id];
      expect(def.label.length).toBeGreaterThan(0);
      expect(def.title.length).toBeGreaterThan(0);
      expect(FORBIDDEN_CHESS_TITLES.has(id)).toBe(false);
    }
  });
});
