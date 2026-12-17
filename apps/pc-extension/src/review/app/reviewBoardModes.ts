import type React from 'react';
import { Chess } from 'chess.js';
import {
  explainMoveSequence,
  type ExplainedLine,
  type GameReviewReport,
  type MoveReview,
  type PositionEval,
} from '@lichessreview/review-core';
import { StandaloneEvaluator } from '../../engine/hybridEvaluator';
import { playMoveSound } from '../soundEngine';
import type { ReviewTab, SetState } from './reviewTypes';

/** Render-time values and state setters the board modes need (taken from the current ReviewApp render). */
export interface BoardModeContext {
  report: GameReviewReport | null;
  currentMove: MoveReview | undefined;
  profileUser: string;
  voiceEnabled: boolean;
  practiceQueue: number[];
  practiceIdx: number;
  playBotActive: boolean;
  playBotThinking: boolean;
  playBotFen: string;
  playBotDepth: number;
  evaluatorRef: React.MutableRefObject<StandaloneEvaluator | null>;
  exploreReqIdRef: React.MutableRefObject<number>;
  playBotReqIdRef: React.MutableRefObject<number>;
  setPlyIdx: SetState<number>;
  setActiveTab: SetState<ReviewTab>;
  setAutoPlay: SetState<boolean>;
  setExplainLine: SetState<ExplainedLine | null>;
  setExplainStepIdx: SetState<number>;
  setExplainAutoPlay: SetState<boolean>;
  setExploreFen: SetState<string | null>;
  setExploreEval: SetState<PositionEval | null>;
  setRetryActive: SetState<boolean>;
  setRetryHintSquare: SetState<string | null>;
  setRetryFeedback: SetState<string>;
  setPracticeQueue: SetState<number[]>;
  setPracticeIdx: SetState<number>;
  setPracticeSolved: SetState<number>;
  setPracticeStepDone: SetState<boolean>;
  setPlayBotActive: SetState<boolean>;
  setPlayBotStartFen: SetState<string>;
  setPlayBotFen: SetState<string>;
  setPlayBotHistory: SetState<string[]>;
  setPlayBotLastMove: SetState<[string, string] | undefined>;
  setPlayBotThinking: SetState<boolean>;
  setPlayBotStatus: SetState<string>;
}

/**
 * Explain-line, move navigation, Play From Here (vs Stockfish bot), Explore and Practice Mistakes
 * actions. Recreated on every ReviewApp render, exactly like the inline functions they used to be.
 */
export function createBoardModeActions(ctx: BoardModeContext) {
  const {
    report,
    currentMove,
    profileUser,
    voiceEnabled,
    practiceQueue,
    practiceIdx,
    playBotActive,
    playBotThinking,
    playBotFen,
    playBotDepth,
    evaluatorRef,
    exploreReqIdRef,
    playBotReqIdRef,
    setPlyIdx,
    setActiveTab,
    setAutoPlay,
    setExplainLine,
    setExplainStepIdx,
    setExplainAutoPlay,
    setExploreFen,
    setExploreEval,
    setRetryActive,
    setRetryHintSquare,
    setRetryFeedback,
    setPracticeQueue,
    setPracticeIdx,
    setPracticeSolved,
    setPracticeStepDone,
    setPlayBotActive,
    setPlayBotStartFen,
    setPlayBotFen,
    setPlayBotHistory,
    setPlayBotLastMove,
    setPlayBotThinking,
    setPlayBotStatus,
  } = ctx;

  const stopExplaining = () => {
    setExplainLine(null);
    setExplainStepIdx(0);
  };

  const startExplaining = (kind: 'best' | 'threat') => {
    if (!currentMove) return;
    setRetryActive(false);
    setRetryHintSquare(null);
    const startFen = kind === 'best' ? currentMove.fenBefore : currentMove.fenAfter;
    const ucis = kind === 'best' ? currentMove.bestLineUci : currentMove.refutationLineUci;
    const opponentName =
      report && currentMove
        ? currentMove.color === 'w'
          ? report.black.name
          : report.white.name
        : undefined;
    const explained = explainMoveSequence(startFen, ucis, currentMove.color, kind, 6, {
      playedSan: currentMove.san,
      opponentName,
    });
    if (explained.steps.length > 0) {
      setExplainLine(explained);
      setExplainStepIdx(0);
    }
  };

  const jumpToPly = (idx: number, openReviewTab = false) => {
    exploreReqIdRef.current++;
    playBotReqIdRef.current++;
    setExplainLine(null);
    setExplainStepIdx(0);
    setExplainAutoPlay(false);
    setExploreFen(null);
    setExploreEval(null);
    setPlayBotActive(false);
    setPlayBotThinking(false);
    setPlayBotStatus('');
    setRetryActive(false);
    setRetryHintSquare(null);
    setRetryFeedback('');
    setPracticeQueue([]);
    setPracticeIdx(0);
    setPracticeStepDone(false);
    setPlyIdx(idx);
    if (openReviewTab) setActiveTab('review');
  };

  const exitPlayVsBot = () => {
    playBotReqIdRef.current++;
    setPlayBotActive(false);
    setPlayBotThinking(false);
    setPlayBotStatus('');
  };

  const startPlayVsBot = (fen: string) => {
    playBotReqIdRef.current++;
    setExplainLine(null);
    setExplainAutoPlay(false);
    setRetryActive(false);
    setExploreFen(null);
    setExploreEval(null);
    setAutoPlay(false);
    setPlayBotActive(true);
    setPlayBotStartFen(fen);
    setPlayBotFen(fen);
    setPlayBotHistory([fen]);
    setPlayBotLastMove(undefined);
    setPlayBotThinking(false);
    const ch = new Chess(fen);
    setPlayBotStatus(
      ch.isGameOver()
        ? 'Position is already game over.'
        : `Your turn (${ch.turn() === 'w' ? 'White' : 'Black'}) — play any move against Stockfish!`
    );
  };

  const handlePlayBotUserMove = async (orig: string, dest: string) => {
    if (!playBotActive || playBotThinking || !playBotFen) return;
    const ch = new Chess(playBotFen);
    let mv = null;
    try {
      mv = ch.move({ from: orig, to: dest, promotion: 'q' });
    } catch {
      mv = null;
    }
    if (!mv) return;
    if (voiceEnabled) playMoveSound(mv.san, 'good');

    const afterUserFen = ch.fen();
    setPlayBotFen(afterUserFen);
    setPlayBotLastMove([orig, dest]);
    setPlayBotHistory((h) => [...h, afterUserFen]);

    if (ch.isCheckmate()) {
      setPlayBotStatus('Checkmate! You beat the Coach bot from this position!');
      return;
    }
    if (ch.isDraw()) {
      setPlayBotStatus('Game drawn!');
      return;
    }

    const reqId = ++playBotReqIdRef.current;
    setPlayBotThinking(true);
    setPlayBotStatus('Coach bot is thinking...');
    if (!evaluatorRef.current) {
      evaluatorRef.current = new StandaloneEvaluator();
    }
    try {
      const [res] = await evaluatorRef.current.evaluatePositions([afterUserFen], {
        depth: playBotDepth,
        multiPv: 1,
      });
      if (playBotReqIdRef.current !== reqId) return;
      const botUci = res?.lines?.[0]?.pv?.[0];
      if (!botUci || botUci.length < 4) {
        setPlayBotThinking(false);
        setPlayBotStatus('Bot has no legal moves.');
        return;
      }
      await new Promise((r) => window.setTimeout(r, 260));
      if (playBotReqIdRef.current !== reqId) return;

      const botChess = new Chess(afterUserFen);
      const botMv = botChess.move({
        from: botUci.slice(0, 2),
        to: botUci.slice(2, 4),
        promotion: botUci.length >= 5 ? (botUci[4] as 'q' | 'r' | 'b' | 'n') : 'q',
      });
      if (botMv) {
        if (voiceEnabled) playMoveSound(botMv.san, 'good');
        const nextFen = botChess.fen();
        setPlayBotFen(nextFen);
        setPlayBotLastMove([botMv.from, botMv.to]);
        setPlayBotHistory((h) => [...h, nextFen]);
        if (botChess.isCheckmate()) {
          setPlayBotStatus(`Checkmate (${botMv.san}) — click Reset or Undo to try again!`);
        } else if (botChess.isDraw()) {
          setPlayBotStatus(`Drawn after ${botMv.san}.`);
        } else {
          setPlayBotStatus(`Bot played ${botMv.san}. Your turn!`);
        }
      }
    } catch {
      setPlayBotStatus('Engine busy — try again.');
    } finally {
      if (playBotReqIdRef.current === reqId) {
        setPlayBotThinking(false);
      }
    }
  };

  const undoPlayBotMove = () => {
    if (playBotThinking) return;
    setPlayBotHistory((h) => {
      if (h.length <= 1) return h;
      const drop = h.length >= 3 ? 2 : 1;
      const nextHist = h.slice(0, h.length - drop);
      const targetFen = nextHist[nextHist.length - 1];
      setPlayBotFen(targetFen);
      setPlayBotLastMove(undefined);
      setPlayBotStatus('Undid last turn. Your move!');
      return nextHist;
    });
  };

  const startExploreMode = async (fen: string) => {
    const reqId = ++exploreReqIdRef.current;
    setExplainLine(null);
    setRetryActive(false);
    setExploreFen(fen);
    if (!evaluatorRef.current) {
      evaluatorRef.current = new StandaloneEvaluator();
    }
    try {
      const [res] = await evaluatorRef.current.evaluatePositions([fen], { depth: 12, multiPv: 2 });
      if (exploreReqIdRef.current === reqId) {
        setExploreEval(res);
      }
    } catch {
      // ignore
    }
  };

  const startPracticeAllMistakes = () => {
    if (!report) return;
    const uLower = profileUser.trim().toLowerCase();
    const userCol =
      uLower && report.white.name.toLowerCase() === uLower
        ? 'w'
        : uLower && report.black.name.toLowerCase() === uLower
        ? 'b'
        : null;
    const mistakeIdxs = report.moves
      .map((m, idx) => ({ m, idx }))
      .filter(
        ({ m }) =>
          (!userCol || m.color === userCol) &&
          (m.classificationEffective === 'mistake' ||
            m.classificationEffective === 'miss' ||
            m.classificationEffective === 'blunder')
      )
      .map((x) => x.idx);

    if (mistakeIdxs.length === 0) return;
    setPracticeQueue(mistakeIdxs);
    setPracticeIdx(0);
    setPracticeSolved(0);
    setPracticeStepDone(false);
    setExplainLine(null);
    setExploreFen(null);
    setPlyIdx(mistakeIdxs[0]);
    setActiveTab('review');
    setRetryActive(true);
    setRetryHintSquare(null);
    setRetryFeedback(`Practice Mode (1/${mistakeIdxs.length}): Find a better move on the board!`);
  };

  const advancePracticeMistake = () => {
    const nextIdx = practiceIdx + 1;
    if (nextIdx >= practiceQueue.length) {
      setPracticeQueue([]);
      setPracticeIdx(0);
      setPracticeStepDone(false);
      setRetryActive(false);
      setRetryHintSquare(null);
      setRetryFeedback('');
      return;
    }
    setPracticeIdx(nextIdx);
    setPracticeStepDone(false);
    setPlyIdx(practiceQueue[nextIdx]);
    setRetryActive(true);
    setRetryHintSquare(null);
    setRetryFeedback(
      `Practice Mode (${nextIdx + 1}/${practiceQueue.length}): Find a better move on the board!`
    );
  };

  return {
    stopExplaining,
    startExplaining,
    jumpToPly,
    exitPlayVsBot,
    startPlayVsBot,
    handlePlayBotUserMove,
    undoPlayBotMove,
    startExploreMode,
    startPracticeAllMistakes,
    advancePracticeMistake,
  };
}
