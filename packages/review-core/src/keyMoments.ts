import type { MoveReview } from './types.js';

/**
 * Extracts the top 4–6 most instructive moments respecting the active grading mode
 * (Classic vs. Reasonable-for-Elo).
 */
export function selectKeyMoments(moves: MoveReview[], maxMoments = 6): number[] {
  const scored: Array<{ ply: number; score: number; reason: string }> = [];

  for (const m of moves) {
    if (m.classificationEffective === 'book' || m.classificationEffective === 'forced') {
      continue;
    }

    let score = 0;
    let reason = '';

    switch (m.classificationEffective) {
      case 'brilliant':
        score = 100;
        reason = 'Brilliant tactical resource';
        break;
      case 'blunder':
        score = 92 + m.epLoss * 30;
        reason = 'Major turning point (Blunder)';
        break;
      case 'miss':
        score = 84 + m.epLoss * 25;
        reason = 'Missed winning opportunity';
        break;
      case 'great':
        score = 78;
        reason = 'Critical only-move find';
        break;
      case 'mistake':
        score = 65 + m.epLoss * 25;
        reason = 'Instructive mistake';
        break;
      case 'solid_missed_line':
        // Include at most lightly as an optional bonus learning moment
        score = 35;
        reason = 'Bonus hidden line';
        break;
      default:
        break;
    }

    if (m.motifs.some((mo) => mo.motif === 'hanging_piece' || mo.motif === 'missed_free_piece')) {
      score += 12;
    }
    if (m.motifs.some((mo) => mo.motif === 'fork' || mo.motif === 'back_rank_mate')) {
      score += 10;
    }

    if (score >= 40) {
      scored.push({ ply: m.ply, score, reason });
    }
  }

  // Sort by instructional score descending, pick top N, then return in chronological order
  const chosen = scored
    .sort((a, b) => b.score - a.score)
    .slice(0, maxMoments);

  const reasonByPly = new Map(chosen.map((c) => [c.ply, c.reason]));

  for (const m of moves) {
    const r = reasonByPly.get(m.ply);
    m.isKeyMoment = Boolean(r);
    m.keyMomentReason = r;
  }

  return chosen.map((c) => c.ply).sort((a, b) => a - b);
}
