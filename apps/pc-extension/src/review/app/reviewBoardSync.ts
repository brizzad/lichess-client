import type React from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import { Chess } from 'chess.js';
import {
  buildVisualCoachArrows,
  type ExplainedLine,
  type MoveReview,
  type PositionEval,
} from '@lichessreview/review-core';
import { playMoveSound } from '../soundEngine';
import { appendPluginBoardArrows } from './reviewPluginHooks';
import type { SetState } from './reviewTypes';

export interface ReviewBoardSyncParams {
  boardRef: React.MutableRefObject<HTMLDivElement | null>;
  cgRef: React.MutableRefObject<CgApi | null>;
  cgElRef: React.MutableRefObject<HTMLElement | null>;
  orientation: 'white' | 'black';
  currentMove: MoveReview | undefined;
  currentExplainStep: ExplainedLine['steps'][number] | null;
  playBotActive: boolean;
  playBotFen: string;
  playBotThinking: boolean;
  playBotLastMove: [string, string] | undefined;
  handlePlayBotUserMove: (orig: string, dest: string) => Promise<void>;
  exploreFen: string | null;
  exploreEval: PositionEval | null;
  startExploreMode: (fen: string) => Promise<void>;
  voiceEnabled: boolean;
  retryActive: boolean;
  retryHintSquare: string | null;
  showBestArrow: boolean;
  effectiveShowThreatArrows: boolean;
  isImprovableMove: boolean | undefined;
  practiceQueue: number[];
  practiceIdx: number;
  practiceSolved: number;
  practiceStepDone: boolean;
  setPracticeSolved: SetState<number>;
  setPracticeStepDone: SetState<boolean>;
  setRetryFeedback: SetState<string>;
  setRetryHintSquare: SetState<string | null>;
  setRetryResetTick: SetState<number>;
}

/**
 * Updates the Chessground board for the current review state (Play From Here, Explore, Explain
 * line, Retry or the plain game move). Called from ReviewApp's board effect.
 */
export function syncReviewBoard(params: ReviewBoardSyncParams): void {
  const {
    boardRef,
    cgRef,
    cgElRef,
    orientation,
    currentMove,
    currentExplainStep,
    playBotActive,
    playBotFen,
    playBotThinking,
    playBotLastMove,
    handlePlayBotUserMove,
    exploreFen,
    exploreEval,
    startExploreMode,
    voiceEnabled,
    retryActive,
    retryHintSquare,
    showBestArrow,
    effectiveShowThreatArrows,
    isImprovableMove,
    practiceQueue,
    practiceIdx,
    practiceSolved,
    practiceStepDone,
    setPracticeSolved,
    setPracticeStepDone,
    setRetryFeedback,
    setRetryHintSquare,
    setRetryResetTick,
  } = params;
  if (!boardRef.current) return;
  // The board element is unmounted while Play vs. Coach is open; when it comes back, the old
  // Chessground instance still points at the detached element, so draw into the new one.
  if (!cgRef.current || cgElRef.current !== boardRef.current) {
    cgRef.current?.destroy();
    cgRef.current = Chessground(boardRef.current, {
      orientation,
      animation: { enabled: true, duration: 220 },
    });
    cgElRef.current = boardRef.current;
  }
  if (!currentMove) return;

  // Play From Here (vs Stockfish Coach Bot) takes over the board cleanly
  if (playBotActive && playBotFen) {
    const botChess = new Chess(playBotFen);
    const dests = new Map<string, string[]>();
    if (!playBotThinking && !botChess.isGameOver()) {
      for (const m of botChess.moves({ verbose: true })) {
        const list = dests.get(m.from) ?? [];
        list.push(m.to);
        dests.set(m.from, list);
      }
    }
    cgRef.current.set({
      fen: playBotFen,
      orientation,
      lastMove: playBotLastMove as [never, never] | undefined,
      drawable: { autoShapes: [] },
      movable: {
        free: false,
        color:
          !playBotThinking && !botChess.isGameOver()
            ? botChess.turn() === 'w'
              ? 'white'
              : 'black'
            : undefined,
        dests: dests as never,
        events: {
          after: (orig, dest) => {
            void handlePlayBotUserMove(orig, dest);
          },
        },
      },
    });
    return;
  }

  // Interactive Free-Play Explore Mode with live Stockfish 19 eval
  if (exploreFen) {
    const exChess = new Chess(exploreFen);
    const exDests = new Map<string, string[]>();
    for (const m of exChess.moves({ verbose: true })) {
      const list = exDests.get(m.from) ?? [];
      list.push(m.to);
      exDests.set(m.from, list);
    }
    const bestUci = exploreEval?.lines[0]?.pv?.[0];
    cgRef.current.set({
      fen: exploreFen,
      orientation,
      drawable: {
        autoShapes:
          bestUci && bestUci.length >= 4
            ? [{ orig: bestUci.slice(0, 2) as never, dest: bestUci.slice(2, 4) as never, brush: 'green' }]
            : [],
      },
      movable: {
        free: false,
        color: exChess.turn() === 'w' ? 'white' : 'black',
        dests: exDests as never,
        events: {
          after: (orig, dest) => {
            try {
              const nextChess = new Chess(exploreFen);
              const mv = nextChess.move({ from: orig, to: dest, promotion: 'q' });
              if (mv) {
                if (voiceEnabled) playMoveSound(mv.san, 'good');
                startExploreMode(nextChess.fen());
              }
            } catch {
              // ignore illegal
            }
          },
        },
      },
    });
    return;
  }

  // Interactive Step-by-Step Explanation Mode takes over the board cleanly
  if (currentExplainStep) {
    cgRef.current.set({
      fen: currentExplainStep.fenAfter,
      orientation,
      lastMove: [currentExplainStep.from as never, currentExplainStep.to as never],
      drawable: {
        autoShapes: currentExplainStep.arrows.map((a) => ({
          orig: a.orig as never,
          dest: a.dest as never,
          brush: a.brush,
        })),
      },
      movable: { free: false, color: undefined },
    });
    return;
  }

  const fenToShow = retryActive ? currentMove.fenBefore : currentMove.fenAfter;
  const shapes: Array<{ orig: never; dest?: never; brush: string }> = [];

  if (!retryActive) {
    // Smart visual coaching arrows:
    // Green = better / more precise move ("what piece goes where")
    // Blue = "why" follow-up / tactical target arrow
    // Red = opponent refutation / hanging piece danger
    // Yellow = missed free piece highlight
    const smartArrows = buildVisualCoachArrows(currentMove, {
      showBest: showBestArrow,
      showWhy: showBestArrow,
      showThreats: effectiveShowThreatArrows || isImprovableMove,
    });
    for (const a of smartArrows) {
      shapes.push({
        orig: a.orig as never,
        ...(a.dest ? { dest: a.dest as never } : {}),
        brush: a.brush,
      });
    }

    // Append any custom arrows registered by plugins modifying Game Review
    appendPluginBoardArrows(shapes, currentMove);
  }
  if (retryActive && retryHintSquare) {
    shapes.push({
      orig: retryHintSquare as never,
      brush: 'yellow',
    });
  }

  const chess = new Chess(fenToShow);
  const dests = new Map<string, string[]>();
  if (retryActive) {
    for (const m of chess.moves({ verbose: true })) {
      const list = dests.get(m.from) ?? [];
      list.push(m.to);
      dests.set(m.from, list);
    }
  }

  cgRef.current.set({
    fen: fenToShow,
    orientation,
    lastMove: retryActive
      ? undefined
      : [currentMove.uci.slice(0, 2) as never, currentMove.uci.slice(2, 4) as never],
    drawable: { autoShapes: shapes },
    movable: retryActive
      ? {
          free: false,
          color: currentMove.color === 'w' ? 'white' : 'black',
          dests: dests as never,
          events: {
            after: (orig, dest) => {
              const attempted = `${orig}${dest}`;
              if (currentMove.bestMoveUci.startsWith(attempted)) {
                setRetryHintSquare(null);
                if (practiceQueue.length > 0 && !practiceStepDone) {
                  const nextSolved = practiceSolved + 1;
                  setPracticeSolved(nextSolved);
                  setPracticeStepDone(true);
                  setRetryFeedback(
                    practiceIdx + 1 >= practiceQueue.length
                      ? `Practice Complete! You found ${currentMove.bestMoveSan} (${nextSolved}/${practiceQueue.length} solved).`
                      : `Correct! ${currentMove.bestMoveSan} is best (${nextSolved}/${practiceQueue.length} solved). Click Next Mistake.`
                  );
                } else {
                  setRetryFeedback(
                    `Nailed it! ${currentMove.bestMoveSan} is the best move in this position!`
                  );
                }
              } else {
                setRetryFeedback(
                  `Not quite — try another move, click Hint to highlight the right piece, or Explain Best Move to see ${currentMove.bestMoveSan}.`
                );
                setRetryResetTick((t) => t + 1);
              }
            },
          },
        }
      : { free: false, color: undefined },
  });
}
