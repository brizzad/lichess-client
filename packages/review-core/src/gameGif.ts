import type { GameReviewReport, MoveClassification } from './types.js';

export type GifScope = 'all' | 'key';
export type GifIconSide = 'mine' | 'all';
export type GifSpeed = 'slow' | 'normal' | 'fast';

export interface GameGifOptions {
  scope: GifScope;
  iconsFor: GifIconSide;
  speed: GifSpeed;
  /** The side the GIF is shown from, which is also "my" side for icons. */
  orientation: 'white' | 'black';
}

export interface GifFrame {
  fen: string;
  /** Squares of the move just played, e.g. ["e2", "e4"]. */
  lastMove?: [string, string];
  /** Grade icon drawn on the destination square. */
  badge?: { square: string; cls: MoveClassification };
  /** 0..1 progress of the blue Brilliant pulse; absent when there is no pulse. */
  pulse?: number;
  /** Text under the board, e.g. "23. Nxe5!! Brilliant" */
  caption?: string;
  delayMs: number;
}

const MOVE_DELAY: Record<GifSpeed, number> = { slow: 1400, normal: 900, fast: 500 };
const PULSE_FRAMES = 10;
const PULSE_FRAME_MS = 70;
/** Pulses per Brilliant move. */
const PULSE_REPEATS = 2;

/** Grades interesting enough to show in a key-moments GIF even if not flagged as a key moment. */
const KEY_GRADES = new Set<MoveClassification>(['brilliant', 'great', 'blunder', 'mistake', 'miss']);

function squaresOf(uci: string): [string, string] | undefined {
  return /^[a-h][1-8][a-h][1-8]/.test(uci) ? [uci.slice(0, 2), uci.slice(2, 4)] : undefined;
}

function moveLabel(ply: number, san: string): string {
  const moveNo = Math.floor(ply / 2) + 1;
  return ply % 2 === 0 ? `${moveNo}. ${san}` : `${moveNo}... ${san}`;
}

/**
 * Works out every frame of a game GIF. Rendering is separate (it needs a canvas); this part is
 * plain data so it can be tested.
 */
export function planGameGif(
  report: Pick<GameReviewReport, 'moves' | 'keyMoments'>,
  options: GameGifOptions,
  labelFor: (cls: MoveClassification) => string = (cls) => cls
): GifFrame[] {
  const moves = report.moves;
  if (moves.length === 0) return [];
  const myColor = options.orientation === 'white' ? 'w' : 'b';
  const moveDelay = MOVE_DELAY[options.speed];
  const keySet = new Set(report.keyMoments);
  const included =
    options.scope === 'all'
      ? moves
      : moves.filter((m) => keySet.has(m.ply) || m.isKeyMoment || KEY_GRADES.has(m.classificationEffective));
  const frames: GifFrame[] = [{ fen: moves[0].fenBefore, delayMs: Math.max(900, moveDelay) }];
  if (included.length === 0) return frames;

  let previousPly = -1;
  for (const move of included) {
    // In a key-moments GIF, show the position before the move first so the jump makes sense.
    if (options.scope === 'key' && move.ply !== previousPly + 1) {
      frames.push({ fen: move.fenBefore, caption: moveLabel(move.ply, '…'), delayMs: Math.round(moveDelay * 0.8) });
    }
    previousPly = move.ply;
    const lastMove = squaresOf(move.uci);
    const showIcon = options.iconsFor === 'all' || move.color === myColor;
    const cls = move.classificationEffective;
    const badge = showIcon && lastMove ? { square: lastMove[1], cls } : undefined;
    const caption = showIcon ? `${moveLabel(move.ply, move.san)} · ${labelFor(cls)}` : moveLabel(move.ply, move.san);
    const holdMs = options.scope === 'key' ? Math.round(moveDelay * 1.6) : moveDelay;

    if (cls === 'brilliant' && badge) {
      for (let r = 0; r < PULSE_REPEATS; r++) {
        for (let i = 0; i < PULSE_FRAMES; i++) {
          frames.push({ fen: move.fenAfter, lastMove, badge, caption, pulse: i / (PULSE_FRAMES - 1), delayMs: PULSE_FRAME_MS });
        }
      }
      frames.push({ fen: move.fenAfter, lastMove, badge, caption, delayMs: holdMs });
    } else {
      frames.push({ fen: move.fenAfter, lastMove, badge, caption, delayMs: holdMs });
    }
  }
  // Linger on the final position.
  const last = frames[frames.length - 1];
  last.delayMs = Math.max(last.delayMs, 2500);
  return frames;
}
