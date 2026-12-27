import React, { useEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess, type Square } from 'chess.js';
import {
  COACH_BOT_PERSONALITIES,
  classifyMove,
  computeEpLoss,
  detectMotifs,
  generateCoachNote,
  lineToMoverWinPct,
  lineToWhiteWinPct,
  pickPersonalityBotMove,
  uciToSanLine,
  type CoachBotPersonality,
  type Color,
  type LichessGame,
  type MoveClassification,
  type PositionEval,
  type ReviewMode,
} from '@lichessreview/review-core';
import { StandaloneEvaluator } from '../engine/hybridEvaluator';
import { recordActivity } from '../storage/reviewDb';
import { playMoveSound } from './soundEngine';
import { isTtsSupported, speakCoachText, stopCoachSpeech } from './ttsEngine';
import {
  IconArrowLeft,
  IconBarChart,
  IconChevronDown,
  IconEye,
  IconEyeOff,
  IconLightbulb,
  IconPlus,
  IconRefresh,
  IconSettings,
  IconShield,
  IconTrendingUp,
  IconVolume,
  IconVolumeOff,
  IconX,
} from '../components/Icons';
import { PopMenu, PopMenuDivider, PopMenuItem } from './PopMenu';

export interface PlayCoachInitialPosition {
  fen: string;
  userColor: Color;
  title?: string;
  subtitle?: string;
  mode?: 'game' | 'practice';
  botId?: string;
  drillId?: string;
  drillGoal?: 'win' | 'draw';
}

interface Props {
  username?: string;
  initialPosition?: PlayCoachInitialPosition | null;
  onClose?: () => void;
  onAnalyzeTrainingGame?: (game: LichessGame) => void;
  onDrillCompleted?: (drillId: string) => void;
}

interface CoachFeedback {
  classification?: MoveClassification;
  headline: string;
  explanation: string;
  bestMoveUci?: string;
  bestMoveSan?: string;
  isBlunderWarning?: boolean;
}

const PIECE_NAMES: Record<string, string> = {
  p: 'pawn',
  n: 'knight',
  b: 'bishop',
  r: 'rook',
  q: 'queen',
  k: 'king',
};

const CLASS_COLORS: Record<MoveClassification, { bg: string; fg: string; label: string }> = {
  brilliant: { bg: '#1baca6', fg: '#fff', label: 'Brilliant !!' },
  great: { bg: '#5c8bb0', fg: '#fff', label: 'Great !' },
  best: { bg: '#81b64c', fg: '#111', label: 'Best' },
  excellent: { bg: '#96bc4b', fg: '#111', label: 'Excellent' },
  good: { bg: '#7fa650', fg: '#111', label: 'Good' },
  solid_missed_line: { bg: '#629924', fg: '#fff', label: 'Solid (Elo)' },
  book: { bg: '#a88865', fg: '#111', label: 'Book' },
  forced: { bg: '#7c7a76', fg: '#fff', label: 'Forced' },
  inaccuracy: { bg: '#f7c631', fg: '#111', label: 'Inaccuracy ?!' },
  mistake: { bg: '#e58f2a', fg: '#111', label: 'Mistake ?' },
  miss: { bg: '#e06c75', fg: '#fff', label: 'Miss' },
  blunder: { bg: '#ca3431', fg: '#fff', label: 'Blunder ??' },
};

function getLegalDests(chess: Chess): Map<Key, Key[]> {
  const dests = new Map<Key, Key[]>();
  for (const m of chess.moves({ verbose: true })) {
    const from = m.from as Key;
    const list = dests.get(from) ?? [];
    list.push(m.to as Key);
    dests.set(from, list);
  }
  return dests;
}

export const PlayVsCoachPanel: React.FC<Props> = ({
  username,
  initialPosition,
  onClose,
  onAnalyzeTrainingGame,
  onDrillCompleted,
}) => {
  const [selectedBotId, setSelectedBotId] = useState<string>(
    () => initialPosition?.botId ?? 'sofia-1300'
  );
  const activeBot: CoachBotPersonality =
    COACH_BOT_PERSONALITIES.find((b) => b.id === selectedBotId) ?? COACH_BOT_PERSONALITIES[3];
  const targetElo = activeBot.elo;
  const [userColor, setUserColor] = useState<Color>(() => initialPosition?.userColor ?? 'w');
  const [orientation, setOrientation] = useState<'white' | 'black'>(() =>
    (initialPosition?.userColor ?? 'w') === 'w' ? 'white' : 'black'
  );
  const [coachMode, setCoachMode] = useState<ReviewMode>('elo-auto');
  const [showEvalBar, setShowEvalBar] = useState(true);
  const [voiceOn, setVoiceOn] = useState(false);
  /**
   * 'game'     — a real game: the coach comments on every move, but there are no takebacks,
   *              hints or best-move arrows, so a blunder stays on the board like in a real game.
   * 'practice' — takebacks and hints are allowed.
   */
  const [playMode, setPlayMode] = useState<'game' | 'practice'>(() => {
    if (initialPosition?.mode) return initialPosition.mode;
    try {
      return window.localStorage.getItem('playCoachMode') === 'practice' ? 'practice' : 'game';
    } catch {
      return 'game';
    }
  });
  const practice = playMode === 'practice';
  /** Position before the user's last move (where a "best move" arrow actually applies). */
  const [lastUserFenBefore, setLastUserFenBefore] = useState<string | null>(null);
  const [startFenBase, setStartFenBase] = useState<string>(() => initialPosition?.fen ?? new Chess().fen());
  const [customBannerTitle, setCustomBannerTitle] = useState<string | null>(() => initialPosition?.title ?? null);

  const [fen, setFen] = useState(() => initialPosition?.fen ?? new Chess().fen());
  const [fenStack, setFenStack] = useState<string[]>(() => [initialPosition?.fen ?? new Chess().fen()]);
  const [sanHistory, setSanHistory] = useState<string[]>([]);
  const [lastMove, setLastMove] = useState<[Key, Key] | undefined>(undefined);
  const [whiteBarPct, setWhiteBarPct] = useState(50);
  const [evalText, setEvalText] = useState('0.0');
  const [thinking, setThinking] = useState(false);
  const [hintStage, setHintStage] = useState<0 | 1 | 2>(0);
  const [hintMoveUci, setHintMoveUci] = useState<string | null>(null);
  const [showBestArrow, setShowBestArrow] = useState<string | null>(null);
  const [gameOverText, setGameOverText] = useState<string | null>(null);
  const [coach, setCoach] = useState<CoachFeedback>(() => ({
    headline: initialPosition?.title
      ? initialPosition.title
      : `${activeBot.name} (${activeBot.elo})`,
    explanation: initialPosition?.subtitle
      ? initialPosition.subtitle
      : activeBot.greetings,
  }));

  const boardRef = useRef<HTMLDivElement | null>(null);
  const cgRef = useRef<CgApi | null>(null);
  const evaluatorRef = useRef<StandaloneEvaluator | null>(null);
  const reqIdRef = useRef(0);
  const cachedEvalRef = useRef<{ fen: string; eval: PositionEval } | null>(null);

  const getEvaluator = () => {
    if (!evaluatorRef.current) {
      evaluatorRef.current = new StandaloneEvaluator();
    }
    return evaluatorRef.current;
  };

  useEffect(() => {
    return () => {
      reqIdRef.current++;
      stopCoachSpeech();
      evaluatorRef.current?.shutdown();
      evaluatorRef.current = null;
      cgRef.current?.destroy();
      cgRef.current = null;
    };
  }, []);

  const updateEvalDisplay = (ev: PositionEval) => {
    const line = ev.lines[0];
    if (!line) return;
    setWhiteBarPct(lineToWhiteWinPct(line));
    if (line.mate !== undefined) {
      setEvalText(`${line.mate > 0 ? '+' : '-'}M${Math.abs(line.mate)}`);
    } else {
      const cp = (line.scoreCp ?? 0) / 100;
      setEvalText(`${cp >= 0 ? '+' : ''}${cp.toFixed(1)}`);
    }
  };

  const evaluatePosition = async (posFen: string, depth = 11, multiPv = 2): Promise<PositionEval> => {
    if (cachedEvalRef.current?.fen === posFen && cachedEvalRef.current.eval.lines.length >= multiPv) {
      return cachedEvalRef.current.eval;
    }
    const [res] = await getEvaluator().evaluatePositions([posFen], { depth, multiPv });
    cachedEvalRef.current = { fen: posFen, eval: res };
    return res;
  };

  const [activeDrill, setActiveDrill] = useState<{ id: string; goal?: 'win' | 'draw' } | null>(() =>
    initialPosition?.drillId ? { id: initialPosition.drillId, goal: initialPosition.drillGoal } : null
  );

  const isThreefoldInHistory = (historyFens: string[], candidateFen: string): boolean => {
    const keyOf = (f: string) => f.split(' ').slice(0, 4).join(' ');
    const target = keyOf(candidateFen);
    let count = 0;
    for (const f of historyFens) {
      if (keyOf(f) === target) count++;
    }
    return count >= 3;
  };

  const checkGameOver = (ch: Chess, historyFens?: string[]): string | null => {
    if (historyFens && isThreefoldInHistory(historyFens, ch.fen())) {
      return 'Draw by repetition.';
    }
    if (!ch.isGameOver()) return null;
    if (ch.isCheckmate()) {
      const winner = ch.turn() === 'w' ? 'Black' : 'White';
      return `Checkmate — ${winner} wins!`;
    }
    if (ch.isStalemate()) return 'Draw by stalemate.';
    if (ch.isThreefoldRepetition()) return 'Draw by repetition.';
    if (ch.isInsufficientMaterial()) return 'Draw by insufficient material.';
    return 'Game drawn.';
  };

  const maybeCompleteDrill = (ch: Chess, overText: string) => {
    recordActivity('coach-game', {
      botId: activeBot.id,
      botElo: activeBot.elo,
      mode: playMode,
      color: userColor === 'w' ? 'white' : 'black',
      result: ch.isCheckmate() ? (ch.turn() !== userColor ? 'win' : 'loss') : 'draw',
      ending: overText,
      drillId: activeDrill?.id ?? null,
      fromPosition: Boolean(customBannerTitle),
    }, username);
    if (!activeDrill || !onDrillCompleted) return;
    const userWon = ch.isCheckmate() && ch.turn() !== userColor;
    const isDraw = ch.isDraw() || overText.toLowerCase().includes('draw');
    if (
      (activeDrill.goal === 'win' && userWon) ||
      (activeDrill.goal === 'draw' && (isDraw || userWon))
    ) {
      onDrillCompleted(activeDrill.id);
    }
  };

  const playBotReply = async (currentFen: string, currentReqId: number, currentStack?: string[]) => {
    const ch = new Chess(currentFen);
    const over = checkGameOver(ch, currentStack);
    if (over) {
      setGameOverText(over);
      maybeCompleteDrill(ch, over);
      setThinking(false);
      return;
    }

    setThinking(true);
    try {
      const ev = await evaluatePosition(currentFen, activeBot.depth, 3);
      if (reqIdRef.current !== currentReqId) return;

      // Pick a personality-calibrated move based on the active bot's Elo & style
      const chosenUci = pickPersonalityBotMove(currentFen, ev.lines, activeBot) ?? ev.lines[0]?.pv[0];

      if (!chosenUci || chosenUci.length < 4) {
        setThinking(false);
        return;
      }

      const moved = ch.move({
        from: chosenUci.slice(0, 2),
        to: chosenUci.slice(2, 4),
        promotion: (chosenUci[4] as 'q' | 'r' | 'b' | 'n' | undefined) ?? 'q',
      });
      if (!moved) {
        setThinking(false);
        return;
      }

      const nextFen = ch.fen();
      const nextStack = [...(currentStack ?? fenStack), nextFen];
      playMoveSound(moved.san, 'good');
      setFen(nextFen);
      setFenStack(nextStack);
      setSanHistory((prev) => [...prev, moved.san]);
      setLastMove([moved.from as Key, moved.to as Key]);
      setHintStage(0);
      setHintMoveUci(null);

      // Pre-evaluate the new user turn position for instant feedback & hints
      const afterEv = await evaluatePosition(nextFen, 11, 2);
      if (reqIdRef.current !== currentReqId) return;
      updateEvalDisplay(afterEv);

      const postOver = checkGameOver(ch, nextStack);
      if (postOver) {
        setGameOverText(postOver);
        maybeCompleteDrill(ch, postOver);
      }
    } catch {
      if (reqIdRef.current === currentReqId) {
        setCoach({
          headline: 'Engine hiccup',
          explanation: 'Stockfish could not finish calculating a reply. Try making your move again or start a new game.',
        });
      }
    } finally {
      if (reqIdRef.current === currentReqId) {
        setThinking(false);
      }
    }
  };

  const handleUserMove = async (orig: Key, dest: Key) => {
    if (thinking || gameOverText) return;
    const ch = new Chess(fen);
    if (ch.turn() !== userColor) return;

    const fenBefore = ch.fen();
    const moved = ch.move({ from: orig, to: dest, promotion: 'q' });
    if (!moved) return;

    const fenAfter = ch.fen();
    const playedUci = `${moved.from}${moved.to}${moved.promotion ?? ''}`;
    const ply = sanHistory.length + 1;
    setLastUserFenBefore(fenBefore);

    playMoveSound(moved.san, 'good');

    setFen(fenAfter);
    setFenStack((prev) => [...prev, fenAfter]);
    setSanHistory((prev) => [...prev, moved.san]);
    setLastMove([orig, dest]);
    setHintStage(0);
    setHintMoveUci(null);
    setShowBestArrow(null);
    setThinking(true);

    const reqId = ++reqIdRef.current;

    try {
      const [evalBefore, evalAfter] = await Promise.all([
        evaluatePosition(fenBefore, 11, 2),
        evaluatePosition(fenAfter, 11, 2),
      ]);
      if (reqIdRef.current !== reqId) return;

      updateEvalDisplay(evalAfter);

      const bestUci = evalBefore.lines[0]?.pv[0] ?? playedUci;
      const bestMoveSan = uciToSanLine(fenBefore, [bestUci], 1)[0] ?? bestUci;
      const winPctBefore = lineToMoverWinPct(evalBefore.lines[0], userColor);
      const winPctAfter = lineToMoverWinPct(evalAfter.lines[0], userColor);
      const epLoss = computeEpLoss(winPctBefore, winPctAfter);

      const motifs = detectMotifs({
        fenBefore,
        fenAfter,
        mover: userColor,
        playedUci,
        bestUci,
        evalBefore,
        evalAfter,
      });

      const cls = classifyMove({
        ply,
        fenBefore,
        fenAfter,
        mover: userColor,
        playedUci,
        bestUci,
        evalBefore,
        evalAfter,
        winPctBefore,
        winPctAfter,
        epLoss,
        motifs,
        settings: {
          mode: coachMode,
          manualElo: targetElo,
          depth: 11,
          useCloudEval: false,
          explanationStyle: 'simple',
        },
        effectiveElo: targetElo,
      });

      const note = generateCoachNote({
        san: moved.san,
        bestMoveSan,
        classificationClassic: cls.classificationClassic,
        classificationEffective: cls.classificationEffective,
        wasForgivenByElo: cls.wasForgivenByElo,
        forgivenReason: cls.forgivenReason,
        motifs,
        mode: coachMode,
        effectiveElo: targetElo,
        isUserMove: true,
        moverName: username || 'You',
        opponentName: `Coach Bot (${targetElo})`,
        fenBefore,
        fenAfter,
        uci: playedUci,
        explanationStyle: 'simple',
      });

      const isBlunderWarning =
        cls.classificationEffective === 'blunder' ||
        cls.classificationEffective === 'mistake' ||
        cls.classificationEffective === 'miss';

      const isGoodHighlight =
        cls.classificationEffective === 'brilliant' ||
        cls.classificationEffective === 'great' ||
        cls.classificationEffective === 'best';
      const banter = isBlunderWarning
        ? ` ${activeBot.name}: "${activeBot.onUserBlunder}"`
        : isGoodHighlight && Math.random() < 0.45
        ? ` ${activeBot.name}: "${activeBot.onUserGoodMove}"`
        : '';

      const feedback: CoachFeedback = {
        classification: cls.classificationEffective,
        headline: `${moved.san} — ${note.headline}`,
        explanation: `${note.explanation}${banter}`,
        bestMoveUci: bestUci,
        bestMoveSan,
        isBlunderWarning,
      };
      setCoach(feedback);
      if (voiceOn && isTtsSupported()) {
        speakCoachText(`${note.headline}. ${note.explanation}`);
      }

      const nextStackAfterUser = [...fenStack, fenAfter];
      const over = checkGameOver(ch, nextStackAfterUser);
      if (over) {
        setGameOverText(over);
        maybeCompleteDrill(ch, over);
        setThinking(false);
        return;
      }

      // If it was a Mistake/Blunder, pause briefly? Let the bot play, and user can still hit Takeback anytime!
      await playBotReply(fenAfter, reqId, nextStackAfterUser);
    } catch {
      if (reqIdRef.current === reqId) {
        setThinking(false);
      }
    }
  };

  const startNewGame = (nextColor: Color = userColor, customFen?: string, customTitle?: string) => {
    reqIdRef.current++;
    stopCoachSpeech();
    const nextFen = customFen ?? new Chess().fen();
    if (!customFen) {
      setActiveDrill(null);
    }
    setStartFenBase(nextFen);
    setCustomBannerTitle(customTitle ?? null);
    setUserColor(nextColor);
    setOrientation(nextColor === 'w' ? 'white' : 'black');
    setFen(nextFen);
    setFenStack([nextFen]);
    setSanHistory([]);
    setLastMove(undefined);
    setWhiteBarPct(50);
    setEvalText('0.0');
    setHintStage(0);
    setHintMoveUci(null);
    setShowBestArrow(null);
    setGameOverText(null);
    setThinking(false);
    setCoach({
      headline: customTitle ? customTitle : `${activeBot.name} (${activeBot.elo})`,
      explanation: customTitle
        ? 'Position reset! Play your move on the board — takebacks and hints are available in Practice mode.'
        : activeBot.greetings,
    });

    const ch = new Chess(nextFen);
    if (ch.turn() !== nextColor) {
      const reqId = ++reqIdRef.current;
      void playBotReply(nextFen, reqId);
    }
  };

  // If mounted with a custom initialPosition where it's the bot's turn, let the bot move right away
  useEffect(() => {
    if (!initialPosition?.fen) return;
    try {
      const ch = new Chess(initialPosition.fen);
      if (ch.turn() !== initialPosition.userColor && !ch.isGameOver()) {
        const reqId = ++reqIdRef.current;
        void playBotReply(initialPosition.fen, reqId);
      }
    } catch {
      // ignore invalid fen
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleTakeback = (showBest = false) => {
    if (thinking || !practice) return;
    const ch = new Chess(fen);
    // Revert back to the user's previous turn (usually 2 plies if bot replied, or 1 ply if game ended on user's move)
    const pliesToPop = ch.turn() === userColor ? 2 : 1;
    if (fenStack.length <= pliesToPop) return;

    const nextStack = fenStack.slice(0, fenStack.length - pliesToPop);
    const nextSans = sanHistory.slice(0, Math.max(0, sanHistory.length - pliesToPop));
    const restoredFen = nextStack[nextStack.length - 1];

    setFen(restoredFen);
    setFenStack(nextStack);
    setSanHistory(nextSans);
    setLastMove(undefined);
    setGameOverText(null);
    setHintStage(0);
    setHintMoveUci(null);
    // The arrow only makes sense on the position the better move belongs to.
    const bestUci = showBest && restoredFen === lastUserFenBefore ? coach.bestMoveUci ?? null : null;
    setShowBestArrow(bestUci);
    setCoach(
      bestUci
        ? {
            headline: `Takeback — the better move was ${coach.bestMoveSan ?? bestUci}`,
            explanation: 'The green arrow shows the stronger move. Play it, or try your own idea.',
          }
        : {
            headline: 'Takeback — Try a Better Move!',
            explanation: 'Look closely at the threats and try a stronger continuation here.',
          }
    );
  };

  const changePlayMode = (next: 'game' | 'practice') => {
    setPlayMode(next);
    try {
      window.localStorage.setItem('playCoachMode', next);
    } catch {
      // ignore storage restrictions
    }
    if (next === 'game') {
      setHintStage(0);
      setHintMoveUci(null);
      setShowBestArrow(null);
    }
  };

  const handleCoachHint = async () => {
    if (thinking || gameOverText || !practice) return;
    const ch = new Chess(fen);
    if (ch.turn() !== userColor) return;

    const nextStage: 1 | 2 = hintStage === 0 ? 1 : 2;
    setThinking(true);
    const reqId = ++reqIdRef.current;
    try {
      const ev = await evaluatePosition(fen, 12, 2);
      if (reqIdRef.current !== reqId) return;
      const bestUci = ev.lines[0]?.pv[0];
      if (!bestUci || bestUci.length < 4) return;

      const fromSq = bestUci.slice(0, 2) as Square;
      const piece = ch.get(fromSq);
      const pieceLabel = piece ? PIECE_NAMES[piece.type] ?? 'piece' : 'piece';
      const bestSan = uciToSanLine(fen, [bestUci], 1)[0] ?? bestUci;

      setHintMoveUci(bestUci);
      setHintStage(nextStage);
      if (nextStage === 1) {
        setCoach({
          headline: `Coach Hint (1/2): Check your ${pieceLabel} on ${fromSq}`,
          explanation: `There is a strong move with your ${pieceLabel} on ${fromSq}. Click Hint again if you want to see the exact move arrow.`,
        });
      } else {
        setCoach({
          headline: `Coach Hint (2/2): Play ${bestSan}`,
          explanation: `The strongest move here is ${bestSan} (${bestUci.slice(0, 2)} → ${bestUci.slice(2, 4)}).`,
          bestMoveUci: bestUci,
          bestMoveSan: bestSan,
        });
      }
    } catch {
      if (reqIdRef.current === reqId) {
        setCoach({
          headline: 'Hint unavailable',
          explanation: 'Could not compute a hint right now. Try again in a moment.',
        });
      }
    } finally {
      if (reqIdRef.current === reqId) setThinking(false);
    }
  };

  const handleFinishAndReview = () => {
    if (!onAnalyzeTrainingGame || sanHistory.length < 2) return;
    const ch = new Chess(fen);
    const winner: 'white' | 'black' | undefined = ch.isCheckmate()
      ? ch.turn() === 'w'
        ? 'black'
        : 'white'
      : undefined;

    const standardStartFen = new Chess().fen();
    const syntheticGame: LichessGame = {
      id: `coach_${Date.now().toString(36)}`,
      url: 'https://lichess.org',
      status: ch.isCheckmate() ? 'mate' : ch.isDraw() ? 'draw' : 'resign',
      createdAt: Date.now(),
      speed: 'rapid',
      winner,
      white: {
        name: userColor === 'w' ? username || 'You' : `Coach Bot (${targetElo})`,
        rating: targetElo,
      },
      black: {
        name: userColor === 'b' ? username || 'You' : `Coach Bot (${targetElo})`,
        rating: targetElo,
      },
      moves: sanHistory.join(' '),
      ...(startFenBase !== standardStartFen ? { initialFen: startFenBase } : {}),
    };
    onAnalyzeTrainingGame(syntheticGame);
  };

  const handleUserMoveRef = useRef(handleUserMove);
  handleUserMoveRef.current = handleUserMove;

  // Sync Chessground board
  useEffect(() => {
    if (!boardRef.current) return;
    const ch = new Chess(fen);
    const shapes: Array<{ orig: Key; dest?: Key; brush: string }> = [];

    if (hintStage === 1 && hintMoveUci) {
      shapes.push({ orig: hintMoveUci.slice(0, 2) as Key, brush: 'yellow' });
    } else if (hintStage === 2 && hintMoveUci) {
      shapes.push({
        orig: hintMoveUci.slice(0, 2) as Key,
        dest: hintMoveUci.slice(2, 4) as Key,
        brush: 'green',
      });
    } else if (showBestArrow && showBestArrow.length >= 4) {
      shapes.push({
        orig: showBestArrow.slice(0, 2) as Key,
        dest: showBestArrow.slice(2, 4) as Key,
        brush: 'green',
      });
    }

    const canMove = !thinking && !gameOverText && ch.turn() === userColor;
    const config = {
      fen,
      orientation,
      turnColor: (ch.turn() === 'w' ? 'white' : 'black') as 'white' | 'black',
      lastMove,
      movable: {
        free: false,
        color: canMove ? ((userColor === 'w' ? 'white' : 'black') as 'white' | 'black') : undefined,
        dests: canMove ? getLegalDests(ch) : new Map(),
        events: {
          after: (orig: Key, dest: Key) => {
            void handleUserMoveRef.current(orig, dest);
          },
        },
      },
      drawable: {
        enabled: true,
        autoShapes: shapes,
      },
    };

    if (!cgRef.current) {
      cgRef.current = Chessground(boardRef.current, config);
    } else {
      cgRef.current.set(config);
    }
  }, [fen, orientation, lastMove, thinking, gameOverText, userColor, hintStage, hintMoveUci, showBestArrow]);

  const clsMeta = coach.classification ? CLASS_COLORS[coach.classification] : null;

  return (
    <div className="play-coach-shell">
      <div className="play-coach-topbar">
        <div className="play-coach-title">
          <strong>{customBannerTitle || `Play vs. ${activeBot.name}`}</strong>
          <span
            className="play-coach-badge"
            style={{ borderColor: activeBot.accentColor, color: activeBot.accentColor }}
          >
            {activeBot.elo} Elo · {activeBot.style}
          </span>
        </div>
        <div className="play-coach-setup">
          <select
            value={selectedBotId}
            onChange={(e) => {
              const nextId = e.target.value;
              setSelectedBotId(nextId);
              const nextBot = COACH_BOT_PERSONALITIES.find((b) => b.id === nextId);
              if (nextBot) {
                setCoach({
                  headline: `${nextBot.name} (${nextBot.elo})`,
                  explanation: nextBot.greetings,
                });
              }
            }}
            className="play-coach-select"
            title="Choose a Coach Bot Personality & Strength"
          >
            {COACH_BOT_PERSONALITIES.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.elo} · {b.style})
              </option>
            ))}
          </select>
          <select
            value={playMode}
            onChange={(e) => changePlayMode(e.target.value as 'game' | 'practice')}
            className="play-coach-select"
            title="Real game: advice after every move, no takebacks or hints. Practice: takebacks and hints allowed."
          >
            <option value="game">Real game (no takebacks)</option>
            <option value="practice">Practice (takebacks & hints)</option>
          </select>
          <PopMenu
            title="Start a new game"
            buttonClassName="li-btn"
            label={
              <>
                <IconPlus size={13} /> New game <IconChevronDown size={12} />
              </>
            }
          >
            {(close) => (
              <>
                <PopMenuItem
                  icon={<span className="swatch white" />}
                  label="Play White"
                  onClick={() => {
                    close();
                    startNewGame('w');
                  }}
                />
                <PopMenuItem
                  icon={<span className="swatch black" />}
                  label="Play Black"
                  onClick={() => {
                    close();
                    startNewGame('b');
                  }}
                />
                {customBannerTitle && (
                  <PopMenuItem
                    icon={<IconRefresh size={14} />}
                    label="Reset position"
                    title="Restart from the custom practice position"
                    onClick={() => {
                      close();
                      startNewGame(userColor, startFenBase, customBannerTitle);
                    }}
                  />
                )}
              </>
            )}
          </PopMenu>
          <PopMenu title="Coach settings" label={<IconSettings size={15} />}>
            <PopMenuDivider label="Coach grading" />
            <PopMenuItem
              icon={<IconTrendingUp size={14} />}
              label="Elo-reasonable coach"
              checked={coachMode === 'elo-auto'}
              onClick={() => setCoachMode('elo-auto' as ReviewMode)}
            />
            <PopMenuItem
              icon={<IconShield size={14} />}
              label="Strict classic coach"
              checked={coachMode === 'classic'}
              onClick={() => setCoachMode('classic' as ReviewMode)}
            />
            <PopMenuDivider label="Board" />
            <PopMenuItem
              icon={showEvalBar ? <IconEye size={14} /> : <IconEyeOff size={14} />}
              label="Eval bar"
              checked={showEvalBar}
              onClick={() => setShowEvalBar((v) => !v)}
            />
          </PopMenu>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} title="Close and return to the review">
              <IconX size={15} />
            </button>
          )}
        </div>
      </div>

      {/* Live Coach Banner right above the board (works great on both mobile & desktop!) */}
      <div
        className="play-coach-banner"
        style={{ borderLeftColor: clsMeta?.bg ?? 'var(--c-good)' }}
      >
        <div className="play-coach-banner-head">
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, flexWrap: 'wrap' }}>
            {clsMeta && (
              <span
                className="play-coach-cls-pill"
                style={{ background: clsMeta.bg, color: clsMeta.fg }}
              >
                {clsMeta.label}
              </span>
            )}
            <strong>{coach.headline}</strong>
          </div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            {thinking && <span style={{ fontSize: 11, color: 'var(--c-good-text)' }}>Thinking...</span>}
            {isTtsSupported() && (
              <button
                type="button"
                className={`coach-tts-chip ${voiceOn ? 'active' : ''}`}
                title={voiceOn ? 'Coach voice on (click to mute)' : 'Turn on coach voice'}
                onClick={() => {
                  const next = !voiceOn;
                  setVoiceOn(next);
                  if (!next) stopCoachSpeech();
                }}
              >
                {voiceOn ? <IconVolume size={11} /> : <IconVolumeOff size={11} />}
              </button>
            )}
          </div>
        </div>
        <p className="play-coach-banner-text">{coach.explanation}</p>
        {coach.isBlunderWarning && practice && !gameOverText && (
          <div className="play-coach-blunder-actions">
            <button
              type="button"
              className="li-btn"
              onClick={() => setCoach((c) => ({ ...c, isBlunderWarning: false }))}
              disabled={thinking}
            >
              Continue playing
            </button>
            <button type="button" className="li-btn green" onClick={() => handleTakeback(false)} disabled={thinking}>
              <IconArrowLeft size={13} /> Take back & retry
            </button>
            {coach.bestMoveUci && (
              <button type="button" className="li-btn" onClick={() => handleTakeback(true)} disabled={thinking}>
                Take back & show {coach.bestMoveSan}
              </button>
            )}
          </div>
        )}
      </div>

      {gameOverText && (
        <div className="play-coach-gameover">
          <strong>{gameOverText}</strong>
          <div style={{ display: 'flex', gap: 8 }}>
            {onAnalyzeTrainingGame && sanHistory.length >= 2 && (
              <button type="button" className="li-btn green" onClick={handleFinishAndReview}>
                <IconBarChart size={13} /> Open Full Game Review
              </button>
            )}
            <button type="button" className="li-btn" onClick={() => startNewGame(userColor)}>
              Rematch
            </button>
          </div>
        </div>
      )}

      <div className="play-coach-stage">
        {showEvalBar && (
          <div
            className="eval-bar"
            style={{ justifyContent: orientation === 'white' ? 'flex-end' : 'flex-start' }}
          >
            <div className="eval-bar-white" style={{ height: `${whiteBarPct}%` }} />
            <span
              className="eval-bar-label"
              style={{
                bottom: whiteBarPct >= 50 ? 4 : undefined,
                top: whiteBarPct < 50 ? 4 : undefined,
                color: whiteBarPct >= 50 ? '#161512' : '#ececec',
              }}
            >
              {evalText}
            </span>
          </div>
        )}
        <div className="board-outer">
          <div className="board-mount" ref={boardRef} />
        </div>
      </div>

      <div className="play-coach-controls">
        {practice && (
          <>
            <button type="button" className="li-btn green" onClick={handleCoachHint} disabled={thinking || Boolean(gameOverText)}>
              <IconLightbulb size={13} /> {hintStage === 0 ? 'Coach Hint' : 'Show Best Move'}
            </button>
            <button
              type="button"
              className="li-btn"
              onClick={() => handleTakeback(false)}
              disabled={thinking || fenStack.length < 2}
            >
              <IconArrowLeft size={13} /> Takeback
            </button>
          </>
        )}
        <button
          type="button"
          className="icon-btn"
          onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
          title="Flip board"
        >
          <IconRefresh size={15} />
        </button>
        <button
          type="button"
          className={`icon-btn ${showEvalBar ? '' : 'active'}`}
          onClick={() => setShowEvalBar((v) => !v)}
          title={showEvalBar ? 'Hide eval bar' : 'Show eval bar'}
        >
          {showEvalBar ? <IconEye size={15} /> : <IconEyeOff size={15} />}
        </button>
        {onAnalyzeTrainingGame && sanHistory.length >= 4 && (
          <button type="button" className="li-btn" onClick={handleFinishAndReview} title="Analyze this game in the full review">
            <IconBarChart size={13} /> Review Game
          </button>
        )}
      </div>
    </div>
  );
};
