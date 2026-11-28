/**
 * Lichess Client Custom Titles / Community Badges
 *
 * Designed strictly for community / creator / contributor roles (DEV, YT, TW, etc.).
 * Official chess titles (GM, IM, FM, CM, NM, WGM, WIM, WFM, WCM, WNM, LM, BOT) are
 * explicitly forbidden here because lichess.org already manages and verifies them.
 *
 * Users may hold any number of custom badges simultaneously (e.g. Lichess's own `IM`
 * alongside `DEV` + `YT` + `TW`).
 */

export type LccBadgeId =
  | 'DEV'
  | 'MOD'
  | 'HELPER'
  | 'CONTRIB'
  | 'YT'
  | 'TW'
  | 'CREATOR'
  | 'COACH'
  | 'SUPPORTER'
  | 'VIP';

export interface LccBadgeDefinition {
  id: LccBadgeId;
  label: string;
  title: string;
  description: string;
  /** Pill background color */
  bg: string;
  /** Pill text color */
  fg: string;
  /** Pill border color */
  border: string;
}

/**
 * Official Lichess / FIDE titles that Lichess Client will NEVER grant or spoof.
 */
export const FORBIDDEN_CHESS_TITLES: ReadonlySet<string> = new Set([
  'GM',
  'IM',
  'FM',
  'CM',
  'NM',
  'WGM',
  'WIM',
  'WFM',
  'WCM',
  'WNM',
  'LM',
  'BOT',
]);

export const LCC_BADGE_CATALOG: Record<LccBadgeId, LccBadgeDefinition> = {
  DEV: {
    id: 'DEV',
    label: 'DEV',
    title: 'Lichess Client Developer',
    description: 'Core developer who builds and maintains Lichess Client.',
    bg: 'rgba(139, 111, 214, 0.22)',
    fg: '#cbb8ff',
    border: 'rgba(139, 111, 214, 0.65)',
  },
  MOD: {
    id: 'MOD',
    label: 'MOD',
    title: 'Lichess Client Moderator',
    description: 'Community and plugin moderation team member.',
    bg: 'rgba(27, 172, 166, 0.22)',
    fg: '#7be8e3',
    border: 'rgba(27, 172, 166, 0.65)',
  },
  HELPER: {
    id: 'HELPER',
    label: 'HELPER',
    title: 'Lichess Client Helper',
    description: 'Community helper who assists users, escalates reports to staff, and has Helper permissions in Discord.',
    bg: 'rgba(56, 189, 248, 0.22)',
    fg: '#7dd3fc',
    border: 'rgba(56, 189, 248, 0.65)',
  },
  CONTRIB: {
    id: 'CONTRIB',
    label: 'CONTRIB',
    title: 'Open-Source Contributor',
    description: 'Helped build Lichess Client via code, themes, or plugins.',
    bg: 'rgba(54, 146, 231, 0.22)',
    fg: '#8ec8ff',
    border: 'rgba(54, 146, 231, 0.65)',
  },
  YT: {
    id: 'YT',
    label: 'YT',
    title: 'Verified Chess YouTuber',
    description: 'Verified YouTube chess creator.',
    bg: 'rgba(229, 57, 53, 0.22)',
    fg: '#ff9693',
    border: 'rgba(229, 57, 53, 0.7)',
  },
  TW: {
    id: 'TW',
    label: 'TW',
    title: 'Verified Twitch Streamer',
    description: 'Verified Twitch chess streamer.',
    bg: 'rgba(145, 70, 255, 0.24)',
    fg: '#d4b3ff',
    border: 'rgba(145, 70, 255, 0.72)',
  },
  CREATOR: {
    id: 'CREATOR',
    label: 'CREATOR',
    title: 'Chess Content Creator',
    description: 'Verified chess content creator across platforms.',
    bg: 'rgba(229, 143, 42, 0.22)',
    fg: '#ffc880',
    border: 'rgba(229, 143, 42, 0.68)',
  },
  COACH: {
    id: 'COACH',
    label: 'COACH',
    title: 'Community Chess Coach',
    description: 'Verified chess coach in the Lichess Client community.',
    bg: 'rgba(98, 153, 36, 0.24)',
    fg: '#b6e67a',
    border: 'rgba(98, 153, 36, 0.7)',
  },
  SUPPORTER: {
    id: 'SUPPORTER',
    label: 'SUPPORTER',
    title: 'Lichess Client Supporter',
    description: 'Supports the open-source development of Lichess Client.',
    bg: 'rgba(212, 160, 23, 0.22)',
    fg: '#ffe082',
    border: 'rgba(212, 160, 23, 0.68)',
  },
  VIP: {
    id: 'VIP',
    label: 'VIP',
    title: 'Community VIP',
    description: 'Recognized Lichess Client community member.',
    bg: 'rgba(216, 90, 152, 0.22)',
    fg: '#ffa8d1',
    border: 'rgba(216, 90, 152, 0.68)',
  },
};

export const ALL_LCC_BADGE_IDS: readonly LccBadgeId[] = Object.keys(LCC_BADGE_CATALOG) as LccBadgeId[];

/**
 * Validates and deduplicates an array of badge IDs, preserving order and stripping
 * any unknown IDs or forbidden official chess titles (GM, IM, FM, etc.).
 */
export function sanitizeLccBadges(raw: unknown): LccBadgeId[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<LccBadgeId>();
  const out: LccBadgeId[] = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const upper = item.trim().toUpperCase();
    if (FORBIDDEN_CHESS_TITLES.has(upper)) continue;
    if (Object.prototype.hasOwnProperty.call(LCC_BADGE_CATALOG, upper)) {
      const id = upper as LccBadgeId;
      if (!seen.has(id)) {
        seen.add(id);
        out.push(id);
      }
    }
  }
  return out;
}

export function getLccBadgeDefinition(id: string): LccBadgeDefinition | null {
  const upper = id.trim().toUpperCase();
  if (FORBIDDEN_CHESS_TITLES.has(upper)) return null;
  if (Object.prototype.hasOwnProperty.call(LCC_BADGE_CATALOG, upper)) {
    return LCC_BADGE_CATALOG[upper as LccBadgeId];
  }
  return null;
}
