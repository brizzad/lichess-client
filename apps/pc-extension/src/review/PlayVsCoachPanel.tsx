import React, { useEffect, useRef, useState } from 'react';
import { Chessground } from 'chessground';
import type { Api as CgApi } from 'chessground/api';
import type { Key } from 'chessground/types';
import { Chess, type Square } from 'chess.js';
import {
  classifyMove,
  computeEpLoss,
  detectMotifs,
  generateCoachNote,
  lineToMoverWinPct,
  lineToWhiteWinPct,
  uciToSanLine,
  type Color,
  type LichessGame,
  type MoveClassification,
  type PositionEval,
  type ReviewMode,
} from '@lichessreview/review-core';
import { StandaloneEvaluator } from '../engine/hybridEvaluator';
import { playMoveSound } from './soundEngine';
import { isTtsSupported, speakCoachText, stopCoachSpeech } from './ttsEngine';

interface Props {
  username?: string;
  onClose?: () => void;
  onAnalyzeTrainingGame?: (game: LichessGame) => void;
}

interface CoachFeedback {
  classification?: MoveClassification;
  headline: string;
  explanation: string;
  bestMoveUci?: string;
  bestMoveSan?: string;
  isBlunderWarning?: boolean;
}

const ELO_PRESETS = [
  { elo: 800, label: '800 · Beginner', depth: 10, mistakeChance: 0.45 },
  { elo: 1100, label: '1100 · Casual', depth: 10, mistakeChance: 0.3 },
  { elo: 1400, label: '1400 · Club', depth: 11, mistakeChance: 0.16 },
  { elo: 1700, label: '1700 · Strong', depth: 12, mistakeChance: 0.08 },
  { elo: 2000, label: '2000 · Expert', depth: 13, mistakeChance: 0.02 },
  { elo: 2300, label: '2300 · Master', depth: 14, mistakeChance: 0 },
];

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
  onClose,
  onAnalyzeTrainingGame,
}) => {
  const [targetElo, setTargetElo] = useState(1400);
  const [userColor, setUserColor] = useState<Color>('w');
  const [orientation, setOrientation] = useState<'white' | 'black'>('white');
  const [coachMode, setCoachMode] = useState<ReviewMode>('elo-auto');
  const [showEvalBar, setShowEvalBar] = useState(true);
  const [voiceOn, setVoiceOn] = useState(false);
  /**
   * 'game'     — a real game: the coach comments on every move, but there are no takebacks,
   *              hints or best-move arrows, so a blunder stays on the board like in a real game.
   * 'practice' — takebacks and hints are allowed.
   */
  const [playMode, setPlayMode] = useState<'game' | 'practice'>(() => {
    try {
      return window.localStorage.getItem('playCoachMode') === 'practice' ? 'practice' : 'game';
    } catch {
      return 'game';
    }
  });
  const practice = playMode === 'practice';
  /** Position before the user's last move (where a "best move" arrow actually applies). */
  const [lastUserFenBefore, setLastUserFenBefore] = useState<string | null>(null);

  const [fen, setFen] = useState(() => new Chess().fen());
  const [fenStack, setFenStack] = useState<string[]>([new Chess().fen()]);
  const [sanHistory, setSanHistory] = useState<string[]>([]);
  const [lastMove, setLastMove] = useState<[Key, Key] | undefined>(undefined);
  const [whiteBarPct, setWhiteBarPct] = useState(50);
  const [evalText, setEvalText] = useState('0.0');
  const [thinking, setThinking] = useState(false);
  const [hintStage, setHintStage] = useState<0 | 1 | 2>(0);
  const [hintMoveUci, setHintMoveUci] = useState<string | null>(null);
  const [showBestArrow, setShowBestArrow] = useState<string | null>(null);
  const [gameOverText, setGameOverText] = useState<string | null>(null);
  const [coach, setCoach] = useState<CoachFeedback>({
    headline: 'Ready to Train!',
    explanation:
      'Play a move on the board. I will comment on every move live. Choose Practice mode if you want takebacks and hints.',
  });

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

  const checkGameOver = (ch: Chess): string | null => {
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

  const playBotReply = async (currentFen: string, currentReqId: number) => {
    const ch = new Chess(currentFen);
    const over = checkGameOver(ch);
    if (over) {
      setGameOverText(over);
      setThinking(false);
      return;
    }

    setThinking(true);
    try {
      const preset = ELO_PRESETS.find((p) => p.elo === targetElo) ?? ELO_PRESETS[2];
      const ev = await evaluatePosition(currentFen, preset.depth, 3);
      if (reqIdRef.current !== currentReqId) return;

      // Pick a human-calibrated move based on target Elo preset
      let chosenUci = ev.lines[0]?.pv[0];
      if (preset.mistakeChance > 0 && Math.random() < preset.mistakeChance && ev.lines.length > 1) {
        const pickIdx = Math.min(ev.lines.length - 1, Math.random() < 0.65 ? 1 : 2);
        chosenUci = ev.lines[pickIdx]?.pv[0] ?? chosenUci;
      }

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
      playMoveSound(moved.san, 'good');
      setFen(nextFen);
      setFenStack((prev) => [...prev, nextFen]);
      setSanHistory((prev) => [...prev, moved.san]);
      setLastMove([moved.from as Key, moved.to as Key]);
      setHintStage(0);
      setHintMoveUci(null);

      // Pre-evaluate the new user turn position for instant feedback & hints
      const afterEv = await evaluatePosition(nextFen, 11, 2);
      if (reqIdRef.current !== currentReqId) return;
      updateEvalDisplay(afterEv);

      const postOver = checkGameOver(ch);
      if (postOver) {
        setGameOverText(postOver);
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

      const feedback: CoachFeedback = {
        classification: cls.classificationEffective,
        headline: `${moved.san} — ${note.headline}`,
        explanation: note.explanation,
        bestMoveUci: bestUci,
        bestMoveSan,
        isBlunderWarning,
      };
      setCoach(feedback);
      if (voiceOn && isTtsSupported()) {
        speakCoachText(`${note.headline}. ${note.explanation}`);
      }

      const over = checkGameOver(ch);
      if (over) {
        setGameOverText(over);
        setThinking(false);
        return;
      }

      // If it was a Mistake/Blunder, pause briefly? Let the bot play, and user can still hit Takeback anytime!
      await playBotReply(fenAfter, reqId);
    } catch {
      if (reqIdRef.current === reqId) {
        setThinking(false);
      }
    }
  };

  const startNewGame = (nextColor: Color = userColor) => {
    reqIdRef.current++;
    stopCoachSpeech();
    const startFen = new Chess().fen();
    setUserColor(nextColor);
    setOrientation(nextColor === 'w' ? 'white' : 'black');
    setFen(startFen);
    setFenStack([startFen]);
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
      headline: `New Training Game vs ${targetElo} Elo`,
      explanation:
        nextColor === 'w'
          ? 'You have the White pieces. Develop toward the center and I will coach every move live!'
          : 'You have the Black pieces. Let me make the first move...',
    });

    if (nextColor === 'b') {
      const reqId = ++reqIdRef.current;
      void playBotReply(startFen, reqId);
    }
  };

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
    };
    onAnalyzeTrainingGame(syntheticGame);
  };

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
            void handleUserMove(orig, dest);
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
          <strong>Play vs. Coach</strong>
          <span className="play-coach-badge">Offline Training · Fair-Play Safe</span>
        </div>
        <div className="play-coach-setup">
          <select
            value={targetElo}
            onChange={(e) => setTargetElo(Number(e.target.value))}
            className="play-coach-select"
            title="Opponent Strength"
          >
            {ELO_PRESETS.map((p) => (
              <option key={p.elo} value={p.elo}>
                {p.label}
              </option>
            ))}
          </select>
          <select
            value={coachMode}
            onChange={(e) => setCoachMode(e.target.value as ReviewMode)}
            className="play-coach-select"
            title="Coach Grading Mode"
          >
            <option value="elo-auto">Elo-Reasonable Coach</option>
            <option value="classic">Strict Classic Coach</option>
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
          <button type="button" className="li-btn" onClick={() => startNewGame('w')}>
            Play White
          </button>
          <button type="button" className="li-btn" onClick={() => startNewGame('b')}>
            Play Black
          </button>
          {onClose && (
            <button type="button" className="li-btn" onClick={onClose}>
              ✕ Close
            </button>
          )}
        </div>
      </div>

      {/* Live Coach Banner right above the board (works great on both mobile & desktop!) */}
      <div
        className="play-coach-banner"
        style={{ borderLeftColor: clsMeta?.bg ?? '#81b64c' }}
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
            {thinking && <span style={{ fontSize: 11, color: '#a4d96c' }}>Thinking...</span>}
            {isTtsSupported() && (
              <button
                type="button"
                className={`coach-tts-chip ${voiceOn ? 'active' : ''}`}
                onClick={() => {
                  const next = !voiceOn;
                  setVoiceOn(next);
                  if (!next) stopCoachSpeech();
                }}
              >
                {voiceOn ? 'Voice On' : 'Voice'}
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
              ↩ Take back & retry
            </button>
            {coach.bestMoveUci && (
              <button type="button" className="li-btn" onClick={() => handleTakeback(true)} disabled={thinking}>
                ↩ Take back & show {coach.bestMoveSan}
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
                ★ Open Full Game Review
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
              💡 {hintStage === 0 ? 'Coach Hint' : 'Show Best Move'}
            </button>
            <button
              type="button"
              className="li-btn"
              onClick={() => handleTakeback(false)}
              disabled={thinking || fenStack.length < 2}
            >
              ↩ Takeback
            </button>
          </>
        )}
        <button
          type="button"
          className="li-btn"
          onClick={() => setOrientation((o) => (o === 'white' ? 'black' : 'white'))}
        >
          ↻ Flip
        </button>
        <button type="button" className="li-btn" onClick={() => setShowEvalBar((v) => !v)}>
          {showEvalBar ? 'Hide Eval' : 'Show Eval'}
        </button>
        {onAnalyzeTrainingGame && sanHistory.length >= 4 && (
          <button type="button" className="li-btn blue" onClick={handleFinishAndReview}>
            ★ Review Game
          </button>
        )}
      </div>
    </div>
  );
};
