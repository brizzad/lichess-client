import { buildNoteContext, findNoteMotifs } from './noteContext.js';
import { fallbackNote, positionalNote } from './notePositional.js';
import { forgivenByEloNote, mateNote, routineMoveNote, specialClassificationNote } from './noteSpecialCases.js';
import { negativeMotifNote, simpleStyleNote, tacticalCreditNote } from './noteTactics.js';
import type { CoachInput, CoachOutput } from './noteTypes.js';

/**
 * Builds the coach's note for one move. Each section returns a note or null; the first note
 * found wins, in the same priority order as the original single-function implementation.
 */
export function generateCoachNote(input: CoachInput): CoachOutput {
  const ctx = buildNoteContext(input);
  const { facts, classificationEffective } = ctx;

  if (ctx.wasForgivenByElo) {
    return forgivenByEloNote(ctx);
  }

  const found = findNoteMotifs(ctx);
  const early = mateNote(ctx, found) ?? specialClassificationNote(ctx, found);
  if (early) return early;

  // When the opponent still wins material by force, no "safe"/"level" routine phrasing.
  const stillLosesMaterial = (facts.refOutcome?.net ?? 0) >= 2;
  const routine = routineMoveNote(ctx, stillLosesMaterial);
  if (routine) return routine;

  const isNegativeMove =
    classificationEffective === 'inaccuracy' ||
    classificationEffective === 'mistake' ||
    classificationEffective === 'miss' ||
    classificationEffective === 'blunder';
  const motifNote =
    negativeMotifNote(ctx, found, isNegativeMove) ?? tacticalCreditNote(ctx, found, isNegativeMove) ?? simpleStyleNote(ctx);
  if (motifNote) return motifNote;

  // Positional & Strategic credit (Chess.com-style positional coaching!)
  const isPositiveMove =
    classificationEffective === 'best' ||
    classificationEffective === 'excellent' ||
    classificationEffective === 'good';
  return positionalNote(ctx, found, isPositiveMove) ?? fallbackNote(ctx, isPositiveMove, stillLosesMaterial);
}
