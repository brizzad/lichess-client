import type { GameStatus, LichessGame } from './types.js';

const FORBIDDEN_LIVE_STATUSES = new Set<GameStatus>(['created', 'started']);

const ALLOWED_FINISHED_STATUSES = new Set<GameStatus>([
  'aborted',
  'mate',
  'resign',
  'stalemate',
  'timeout',
  'draw',
  'outoftime',
  'cheat',
  'noStart',
  'unknownFinish',
  'variantEnd',
]);

export class FairPlayViolationError extends Error {
  public readonly status: string;

  constructor(status: string, message?: string) {
    super(
      message ??
        `Fair Play Guardrail: Analysis is strictly disabled for in-progress games (status="${status}"). Finish the game first.`
    );
    this.name = 'FairPlayViolationError';
    this.status = status;
  }
}

/**
 * Hard Fair Play Guardrail:
 * Strictly refuses to evaluate any game whose status is `started` or `created`,
 * or whose PGN indicates an unfinished game (`[Result "*"]`) without a finished status.
 */
export function assertGameFinished(game: Pick<LichessGame, 'status' | 'pgn'>): void {
  if (!game || !game.status) {
    throw new FairPlayViolationError('unknown', 'Fair Play Guardrail: Missing game status.');
  }

  if (FORBIDDEN_LIVE_STATUSES.has(game.status)) {
    throw new FairPlayViolationError(game.status);
  }

  if (!ALLOWED_FINISHED_STATUSES.has(game.status)) {
    throw new FairPlayViolationError(
      game.status,
      `Fair Play Guardrail: Unrecognized game status "${game.status}".`
    );
  }

  if (game.pgn && /\[Result\s+"\*"]/.test(game.pgn) && game.status !== 'aborted' && game.status !== 'noStart') {
    throw new FairPlayViolationError(
      'in_progress_pgn',
      'Fair Play Guardrail: PGN result is "*" (ongoing game).'
    );
  }
}

export function isGameFinished(game: Pick<LichessGame, 'status' | 'pgn'>): boolean {
  try {
    assertGameFinished(game);
    return true;
  } catch {
    return false;
  }
}
