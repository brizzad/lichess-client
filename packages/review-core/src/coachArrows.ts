import { Chess, type Square } from 'chess.js';
import type { MoveReview } from './types.js';

export interface VisualCoachArrow {
  orig: string;
  dest?: string;
  brush: 'green' | 'blue' | 'red' | 'yellow';
  reason?: string;
}

const PIECE_VALUE: Record<string, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

/**
 * Computes rich, Chess.com-style visual coaching arrows for a move in Game Review:
 * - Green: The better / more precise move (what piece goes where)
 * - Blue: "Why" arrows — follow-up threat, tactical target, fork, or key square attacked by the better (or brilliant) move
 * - Red: Opponent's refutation move or hanging piece danger
 * - Yellow: Focal square highlight (e.g. missed free piece)
 */
export function buildVisualCoachArrows(
  move: MoveReview,
  options: {
    showBest?: boolean;
    showWhy?: boolean;
    showThreats?: boolean;
  } = {}
): VisualCoachArrow[] {
  const showBest = options.showBest !== false;
  const showWhy = options.showWhy !== false;
  const showThreats = options.showThreats !== false;

  const arrows: VisualCoachArrow[] = [];
  const seen = new Set<string>();

  const pushArrow = (a: VisualCoachArrow) => {
    const key = `${a.orig}->${a.dest ?? ''}:${a.brush}`;
    if (seen.has(key)) return;
    seen.add(key);
    arrows.push(a);
  };

  const playedIsBest = move.bestMoveUci === move.uci;
  const isImprovable =
    move.classificationEffective === 'inaccuracy' ||
    move.classificationEffective === 'mistake' ||
    move.classificationEffective === 'miss' ||
    move.classificationEffective === 'blunder';

  // 1. Green arrow: What piece goes where (better / more precise move)
  if (showBest && !playedIsBest && move.bestMoveUci && move.bestMoveUci.length >= 4) {
    const bFrom = move.bestMoveUci.slice(0, 2);
    const bTo = move.bestMoveUci.slice(2, 4);
    pushArrow({
      orig: bFrom,
      dest: bTo,
      brush: 'green',
      reason: `Better move: ${move.bestMoveSan}`,
    });

    // 2. Blue "WHY" arrows for the better move:
    // Simulate playing bestMoveUci on fenBefore to see what it attacks/threatens or how the PV follows up
    if (showWhy) {
      try {
        const sim = new Chess(move.fenBefore);
        const m = sim.move({
          from: bFrom,
          to: bTo,
          promotion: (move.bestMoveUci[4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? 'q',
        });
        if (m) {
          // 2a. Check if the best PV has a clear follow-up move (index 2 in bestLineUci, after opponent's reply at index 1)
          const pv = move.bestLineUci ?? [];
          let addedPvWhy = false;
          if (pv.length >= 3 && pv[1]?.length >= 4 && pv[2]?.length >= 4) {
            const oppReply = sim.move({
              from: pv[1].slice(0, 2),
              to: pv[1].slice(2, 4),
              promotion: (pv[1][4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? 'q',
            });
            if (oppReply) {
              const followFrom = pv[2].slice(0, 2);
              const followTo = pv[2].slice(2, 4);
              // Show the follow-up arrow if it continues from the moved piece or captures a piece
              if (followFrom === bTo || sim.get(followTo as Square)) {
                pushArrow({
                  orig: followFrom,
                  dest: followTo,
                  brush: 'blue',
                  reason: 'Follow-up idea',
                });
                addedPvWhy = true;
              }
            }
          }

          // 2b. Otherwise, highlight the highest-value enemy piece(s) attacked directly from bTo
          if (!addedPvWhy) {
            const simAfterBest = new Chess(move.fenBefore);
            simAfterBest.move({
              from: bFrom,
              to: bTo,
              promotion: (move.bestMoveUci[4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? 'q',
            });
            // Flip turn temporarily in FEN to inspect squares attacked by the piece that just moved to bTo
            const parts = simAfterBest.fen().split(' ');
            parts[1] = move.color;
            parts[3] = '-';
            try {
              const attackProbe = new Chess(parts.join(' '));
              const targets = attackProbe
                .moves({ square: bTo as Square, verbose: true })
                .filter((mv) => mv.captured)
                .map((mv) => ({
                  to: mv.to,
                  val: PIECE_VALUE[mv.captured!] ?? 1,
                }))
                .sort((a, b) => b.val - a.val);

              // Draw up to 2 blue "why" arrows (e.g. a fork hits 2 targets, or an attack hits 1 key target)
              const maxTargets = targets.length >= 2 && targets[1].val >= 3 ? 2 : 1;
              for (const t of targets.slice(0, maxTargets)) {
                if (t.val >= 3 || targets.length === 1) {
                  pushArrow({
                    orig: bTo,
                    dest: t.to,
                    brush: 'blue',
                    reason: 'Attacks key target',
                  });
                }
              }
            } catch {
              // ignore if opponent king is in check and FEN flip isn't legal
            }
          }
        }
      } catch {
        // ignore invalid FEN
      }
    }
  }

  // 3. Blue "WHY" arrows for a Brilliant / Great / Best played move (show the tactical targets it hits!)
  if (
    showWhy &&
    playedIsBest &&
    (move.classificationEffective === 'brilliant' ||
      move.classificationEffective === 'great' ||
      move.motifs.some((m) => m.motif === 'fork' || m.motif === 'pin' || m.motif === 'skewer'))
  ) {
    const pTo = move.uci.slice(2, 4);
    for (const m of move.motifs) {
      if (m.targetSquare && m.targetSquare !== pTo) {
        pushArrow({
          orig: pTo,
          dest: m.targetSquare,
          brush: 'blue',
          reason: `Tactical target (${m.motif})`,
        });
      }
    }
  }

  // 4. Red arrows: Opponent's refutation / threat + hanging friendly piece highlight
  if (showThreats && isImprovable) {
    const refutation = move.refutationLineUci?.[0];
    if (refutation && refutation.length >= 4) {
      pushArrow({
        orig: refutation.slice(0, 2),
        dest: refutation.slice(2, 4),
        brush: 'red',
        reason: move.refutationLineSan?.[0]
          ? `Allows ${move.refutationLineSan[0]}`
          : 'Opponent threat',
      });
    }

    const hanging = move.motifs.find((m) => m.motif === 'hanging_piece' && m.square);
    if (hanging?.square) {
      pushArrow({
        orig: hanging.square,
        brush: 'red',
        reason: `Hanging ${hanging.piece ?? 'piece'}`,
      });
    }
  }

  // 5. Yellow highlight: Missed free enemy piece
  if (showWhy && !playedIsBest) {
    const missedFree = move.motifs.find((m) => m.motif === 'missed_free_piece' && m.targetSquare);
    if (missedFree?.targetSquare) {
      pushArrow({
        orig: missedFree.targetSquare,
        brush: 'yellow',
        reason: `Undefended ${missedFree.targetPiece ?? 'piece'}`,
      });
    }
  }

  return arrows;
}
