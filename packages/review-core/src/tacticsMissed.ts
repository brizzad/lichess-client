import { Chess, type PieceSymbol, type Square } from 'chess.js';
import type {
  Color,
  GameReviewReport,
  MoveClassification,
  MoveReview,
  PositionEval,
} from './types.js';
import { lineToMoverWinPct } from './evalMath.js';
import { materialBalance, uciToSanLine } from './motifs.js';

export type ChessTacticCategory =
  | 'fork'
  | 'pin'
  | 'skewer'
  | 'discovered_attack'
  | 'discovered_check'
  | 'double_check'
  | 'mate_in_1'
  | 'mate_in_x'
  | 'back_rank_mate'
  | 'smothered_mate'
  | 'sacrifice'
  | 'deflection'
  | 'decoy'
  | 'removing_defender'
  | 'overloading'
  | 'clearance'
  | 'interference'
  | 'x_ray'
  | 'trapped_piece'
  | 'zwischenzug'
  | 'desperado'
  | 'promotion'
  | 'stalemate_save'
  | 'hanging_piece'
  | 'wins_exchange'
  | 'zugzwang'
  | 'windmill'
  | 'battery_attack'
  | 'missed_great_move';

export type TacticGroup = 'double_attacks' | 'checkmates' | 'sacrifices' | 'material_endgame';

export interface ChessTacticMeta {
  id: ChessTacticCategory;
  label: string;
  pluralLabel: string;
  group: TacticGroup;
  description: string;
}

export const CHESS_TACTIC_META: Record<ChessTacticCategory, ChessTacticMeta> = {
  fork: {
    id: 'fork',
    label: 'Fork',
    pluralLabel: 'forks',
    group: 'double_attacks',
    description: 'Attacking two or more valuable or undefended enemy pieces at once.',
  },
  pin: {
    id: 'pin',
    label: 'Pin',
    pluralLabel: 'pins',
    group: 'double_attacks',
    description: 'Immobilizing an enemy piece in front of a more valuable piece or the King.',
  },
  skewer: {
    id: 'skewer',
    label: 'Skewer',
    pluralLabel: 'skewers',
    group: 'double_attacks',
    description: 'Forcing a high-value piece to move so you can capture the piece behind it.',
  },
  discovered_attack: {
    id: 'discovered_attack',
    label: 'Discovered Attack',
    pluralLabel: 'discovered attacks',
    group: 'double_attacks',
    description: 'Moving one piece out of the way to unleash an attack from a slider behind it.',
  },
  discovered_check: {
    id: 'discovered_check',
    label: 'Discovered Check',
    pluralLabel: 'discovered checks',
    group: 'double_attacks',
    description: 'Uncovering a check from a rook, bishop, or queen while the moving piece creates a threat.',
  },
  double_check: {
    id: 'double_check',
    label: 'Double Check',
    pluralLabel: 'double checks',
    group: 'double_attacks',
    description: 'Checking the enemy king with two pieces simultaneously, forcing a king move.',
  },
  mate_in_1: {
    id: 'mate_in_1',
    label: 'Mate in 1',
    pluralLabel: 'mates in 1',
    group: 'checkmates',
    description: 'Immediate checkmate on the spot.',
  },
  mate_in_x: {
    id: 'mate_in_x',
    label: 'Mate in X',
    pluralLabel: 'forced mates (Mate in X)',
    group: 'checkmates',
    description: 'A forced checkmate sequence in 2 or more moves.',
  },
  back_rank_mate: {
    id: 'back_rank_mate',
    label: 'Back-Rank Mate',
    pluralLabel: 'back-rank mates',
    group: 'checkmates',
    description: 'Delivering checkmate along the 1st or 8th rank against a boxed-in king.',
  },
  smothered_mate: {
    id: 'smothered_mate',
    label: 'Smothered Mate',
    pluralLabel: 'smothered mates',
    group: 'checkmates',
    description: 'Knight checkmate against a king completely surrounded by its own pieces.',
  },
  sacrifice: {
    id: 'sacrifice',
    label: 'Sacrifice',
    pluralLabel: 'sacrifices',
    group: 'sacrifices',
    description: 'Giving up material to force checkmate, break open the king, or win more back.',
  },
  deflection: {
    id: 'deflection',
    label: 'Deflection',
    pluralLabel: 'deflections',
    group: 'sacrifices',
    description: 'Luring a key defending piece away from an important square or piece.',
  },
  decoy: {
    id: 'decoy',
    label: 'Decoy / Attraction',
    pluralLabel: 'decoys',
    group: 'sacrifices',
    description: 'Drawing an enemy piece or king onto a vulnerable square for a follow-up tactic.',
  },
  removing_defender: {
    id: 'removing_defender',
    label: 'Removing the Defender',
    pluralLabel: 'removing-the-defender tactics',
    group: 'sacrifices',
    description: 'Capturing or eliminating the enemy piece guarding a key target.',
  },
  overloading: {
    id: 'overloading',
    label: 'Overloading',
    pluralLabel: 'overloading tactics',
    group: 'sacrifices',
    description: 'Exploiting a single defender tasked with protecting too many squares or pieces.',
  },
  clearance: {
    id: 'clearance',
    label: 'Clearance',
    pluralLabel: 'clearance tactics',
    group: 'sacrifices',
    description: 'Vacating a square, file, or diagonal with tempo so another piece can rush in.',
  },
  interference: {
    id: 'interference',
    label: 'Interference',
    pluralLabel: 'interference tactics',
    group: 'sacrifices',
    description: 'Placing a piece between two enemy defenders to sever their coordination.',
  },
  x_ray: {
    id: 'x_ray',
    label: 'X-Ray Attack',
    pluralLabel: 'x-ray tactics',
    group: 'double_attacks',
    description: 'Attacking or defending a key square indirectly through an intervening piece.',
  },
  trapped_piece: {
    id: 'trapped_piece',
    label: 'Trapped Piece',
    pluralLabel: 'trapped-piece tactics',
    group: 'material_endgame',
    description: 'Cutting off all safe escape squares of an enemy piece to win it.',
  },
  zwischenzug: {
    id: 'zwischenzug',
    label: 'Zwischenzug',
    pluralLabel: 'zwischenzugs (in-between moves)',
    group: 'material_endgame',
    description: 'Inserting an unexpected check or stronger threat before an expected recapture.',
  },
  desperado: {
    id: 'desperado',
    label: 'Desperado',
    pluralLabel: 'desperado tactics',
    group: 'material_endgame',
    description: 'Trading off a doomed piece for the highest possible material before it falls.',
  },
  promotion: {
    id: 'promotion',
    label: 'Promotion',
    pluralLabel: 'promotions',
    group: 'material_endgame',
    description: 'Pushing a pawn to the last rank (including tactical underpromotions).',
  },
  stalemate_save: {
    id: 'stalemate_save',
    label: 'Stalemate Save',
    pluralLabel: 'stalemate saves',
    group: 'material_endgame',
    description: 'Finding a forced stalemate or desperado swindle to rescue a lost game.',
  },
  hanging_piece: {
    id: 'hanging_piece',
    label: 'Hanging / Free Piece',
    pluralLabel: 'hanging pieces',
    group: 'material_endgame',
    description: 'Winning an undefended or under-defended enemy piece cleanly.',
  },
  wins_exchange: {
    id: 'wins_exchange',
    label: 'Winning the Exchange',
    pluralLabel: 'exchange wins',
    group: 'material_endgame',
    description: 'Winning a rook for a knight or bishop.',
  },
  zugzwang: {
    id: 'zugzwang',
    label: 'Zugzwang',
    pluralLabel: 'zugzwang positions',
    group: 'material_endgame',
    description: 'Forcing your opponent into a position where every legal move loses.',
  },
  windmill: {
    id: 'windmill',
    label: 'Windmill',
    pluralLabel: 'windmills',
    group: 'double_attacks',
    description: 'Alternating discovered checks and direct checks to harvest material.',
  },
  battery_attack: {
    id: 'battery_attack',
    label: 'Battery / Mating Net',
    pluralLabel: 'battery attacks',
    group: 'checkmates',
    description: 'Lining up Queen+Bishop or doubled Rooks to crash through the enemy king.',
  },
  missed_great_move: {
    id: 'missed_great_move',
    label: 'Brilliant / Great Move',
    pluralLabel: 'brilliant & great moves',
    group: 'sacrifices',
    description: 'High-impact tactical or only-move winning shots spotted by Stockfish.',
  },
};

export const ALL_CHESS_TACTICS: ChessTacticCategory[] = [
  'fork',
  'pin',
  'skewer',
  'discovered_attack',
  'discovered_check',
  'double_check',
  'mate_in_1',
  'mate_in_x',
  'back_rank_mate',
  'smothered_mate',
  'sacrifice',
  'deflection',
  'decoy',
  'removing_defender',
  'overloading',
  'clearance',
  'interference',
  'x_ray',
  'trapped_piece',
  'zwischenzug',
  'desperado',
  'promotion',
  'stalemate_save',
  'hanging_piece',
  'wins_exchange',
  'zugzwang',
  'windmill',
  'battery_attack',
  'missed_great_move',
];

export interface MissedTacticItem {
  id: string; // `${gameId}:${ply}`
  gameId: string;
  ply: number;
  moveNumber: number;
  color: Color;
  fen: string; // fenBefore
  playedSan: string;
  playedUci: string;
  bestMoveUci: string;
  bestMoveSan: string;
  bestLineSan: string[];
  tactics: ChessTacticCategory[];
  primaryTactic: ChessTacticCategory;
  mateIn?: number;
  epLoss: number;
  classification: MoveClassification;
  coachExplanation: string;
  opponentName: string;
  speed?: string;
  reviewedAt: number;
}

export interface TacticSpotStat {
  tactic: ChessTacticCategory;
  spotted: number;
  missed: number;
  total: number;
  spotRatePct: number | null;
}

export interface MissedTacticsAnalysis {
  gamesScanned: number;
  items: MissedTacticItem[];
  statsByTactic: Record<ChessTacticCategory, TacticSpotStat>;
  overallSpotted: number;
  overallMissed: number;
  overallSpotRatePct: number | null;
  bestAt: TacticSpotStat | null;
  worstAt: TacticSpotStat | null;
  overviewSentence: string;
}

const PIECE_VAL: Record<PieceSymbol, number> = {
  p: 1,
  n: 3,
  b: 3,
  r: 5,
  q: 9,
  k: 100,
};

const ALL_DIRS: Array<[number, number]> = [
  [1, 0],
  [-1, 0],
  [0, 1],
  [0, -1],
  [1, 1],
  [1, -1],
  [-1, 1],
  [-1, -1],
];

function oppColor(c: Color): Color {
  return c === 'w' ? 'b' : 'w';
}

function sqCoords(sq: Square): [number, number] {
  return [sq.charCodeAt(0) - 97, parseInt(sq[1], 10) - 1];
}

function coordsSq(f: number, r: number): Square | null {
  if (f < 0 || f > 7 || r < 0 || r > 7) return null;
  return `${String.fromCharCode(97 + f)}${r + 1}` as Square;
}

function findKingSq(chess: Chess, color: Color): Square | null {
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell && cell.type === 'k' && cell.color === color) return cell.square as Square;
    }
  }
  return null;
}

function countTotalPieces(chess: Chess): number {
  let n = 0;
  for (const row of chess.board()) {
    for (const cell of row) {
      if (cell) n++;
    }
  }
  return n;
}

function getSquareAttackers(chess: Chess, sq: Square, byColor: Color): Array<{ square: Square; type: PieceSymbol }> {
  const parts = chess.fen().split(' ');
  parts[1] = byColor;
  parts[3] = '-';
  const probe = new Chess();
  try {
    probe.load(parts.join(' '));
  } catch {
    return [];
  }
  const occ = probe.get(sq);
  if (occ && occ.color === byColor) {
    if (occ.type === 'k') return [];
    probe.remove(sq);
    probe.put({ type: 'n', color: oppColor(byColor) }, sq);
  }
  const out: Array<{ square: Square; type: PieceSymbol }> = [];
  for (const m of probe.moves({ verbose: true })) {
    if (m.to === sq) out.push({ square: m.from as Square, type: m.piece });
  }
  return out;
}

function isUndefendedOrUnderdefended(chess: Chess, sq: Square, owner: Color, type: PieceSymbol): boolean {
  if (type === 'k' || type === 'p') return false;
  const opp = oppColor(owner);
  const attackers = getSquareAttackers(chess, sq, opp);
  if (attackers.length === 0) return false;
  const minAtk = Math.min(...attackers.map((a) => PIECE_VAL[a.type]));
  if (minAtk < PIECE_VAL[type]) return true;
  const defenders = getSquareAttackers(chess, sq, owner);
  return defenders.length === 0;
}

function applyUci(chess: Chess, uci: string) {
  if (!uci || uci.length < 4) return null;
  try {
    return chess.move({
      from: uci.slice(0, 2),
      to: uci.slice(2, 4),
      promotion: (uci[4] as PieceSymbol | undefined) ?? 'q',
    });
  } catch {
    return null;
  }
}

function detectRayPinSkewerXray(
  chess: Chess,
  sliderSq: Square,
  mover: Color
): { pin: boolean; skewer: boolean; xray: boolean } {
  const piece = chess.get(sliderSq);
  if (!piece || piece.color !== mover || (piece.type !== 'b' && piece.type !== 'r' && piece.type !== 'q')) {
    return { pin: false, skewer: false, xray: false };
  }
  const [sf, sr] = sqCoords(sliderSq);
  const dirs =
    piece.type === 'b'
      ? ALL_DIRS.slice(4)
      : piece.type === 'r'
      ? ALL_DIRS.slice(0, 4)
      : ALL_DIRS;

  let pin = false;
  let skewer = false;
  let xray = false;

  for (const [df, dr] of dirs) {
    let f = sf + df;
    let r = sr + dr;
    let first: { sq: Square; color: Color; type: PieceSymbol } | null = null;
    while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
      const sq = coordsSq(f, r)!;
      const p = chess.get(sq);
      if (p) {
        if (!first) {
          first = { sq, color: p.color as Color, type: p.type };
        } else {
          if (first.color !== mover && p.color !== mover) {
            const v1 = PIECE_VAL[first.type];
            const v2 = PIECE_VAL[p.type];
            if (v2 > v1 && v2 >= 5 && (p.type === 'k' || v2 > PIECE_VAL[piece.type]) && (first.type !== 'p' || p.type === 'k')) {
              pin = true;
            } else if (v1 > v2 && v1 >= 5 && v2 >= 3) {
              skewer = true;
            }
          } else if (first.color !== mover && p.color === mover && PIECE_VAL[first.type] >= 3) {
            // X-ray defense through an enemy piece
            xray = true;
          }
          break;
        }
      }
      f += df;
      r += dr;
    }
  }
  return { pin, skewer, xray };
}

function detectDiscoveredRay(
  afterChess: Chess,
  fromSq: Square,
  toSq: Square,
  mover: Color
): { discoveredAttack: boolean; discoveredCheck: boolean; doubleCheck: boolean } {
  const opp = oppColor(mover);
  const [ff, fr] = sqCoords(fromSq);
  let discoveredAttack = false;
  let discoveredCheck = false;

  for (const [df, dr] of ALL_DIRS) {
    const isDiag = df !== 0 && dr !== 0;
    let bf = ff - df;
    let br = fr - dr;
    let hasSlider = false;
    while (bf >= 0 && bf <= 7 && br >= 0 && br <= 7) {
      const sq = coordsSq(bf, br)!;
      const p = afterChess.get(sq);
      if (p) {
        if (
          p.color === mover &&
          (p.type === 'q' || (isDiag && p.type === 'b') || (!isDiag && p.type === 'r'))
        ) {
          hasSlider = true;
        }
        break;
      }
      bf -= df;
      br -= dr;
    }
    if (!hasSlider) continue;

    let af = ff + df;
    let ar = fr + dr;
    while (af >= 0 && af <= 7 && ar >= 0 && ar <= 7) {
      const sq = coordsSq(af, ar)!;
      const p = afterChess.get(sq);
      if (p) {
        if (p.color === opp && (p.type === 'k' || PIECE_VAL[p.type] >= 5)) {
          if (p.type === 'k') discoveredCheck = true;
          else discoveredAttack = true;
        }
        break;
      }
      af += df;
      ar += dr;
    }
  }

  let doubleCheck = false;
  if (discoveredCheck) {
    const oppKing = findKingSq(afterChess, opp);
    if (oppKing) {
      const parts = afterChess.fen().split(' ');
      parts[1] = mover;
      parts[3] = '-';
      try {
        const probe = new Chess(parts.join(' '));
        doubleCheck = probe.moves({ square: toSq, verbose: true }).some((m) => m.to === oppKing);
      } catch {
        // ignore
      }
    }
  }

  return { discoveredAttack, discoveredCheck, doubleCheck };
}

function detectForkSimple(afterChess: Chess, toSq: Square, mover: Color): boolean {
  const piece = afterChess.get(toSq);
  if (!piece || piece.color !== mover) return false;
  const opp = oppColor(mover);
  const parts = afterChess.fen().split(' ');
  parts[1] = mover;
  parts[3] = '-';
  const probe = new Chess();
  try {
    probe.load(parts.join(' '));
  } catch {
    return false;
  }
  const seen = new Set<string>();
  let targets = 0;
  for (const m of probe.moves({ square: toSq, verbose: true })) {
    if (!m.captured || m.captured === 'p' || seen.has(m.to)) continue;
    const tp = afterChess.get(m.to as Square);
    if (!tp || tp.color !== opp) continue;
    const higher = PIECE_VAL[tp.type] > PIECE_VAL[piece.type];
    const undef = getSquareAttackers(afterChess, m.to as Square, opp).length === 0;
    if (higher || undef || tp.type === 'k') {
      seen.add(m.to);
      targets++;
    }
  }
  if (afterChess.inCheck()) {
    const kSq = findKingSq(afterChess, opp);
    if (
      kSq &&
      !seen.has(kSq) &&
      probe.moves({ square: toSq, verbose: true }).some((m) => m.to === kSq)
    ) {
      targets++;
    }
  }
  return targets >= 2;
}

function detectInterferenceSquare(beforeChess: Chess, toSq: Square, mover: Color): boolean {
  const opp = oppColor(mover);
  const [tf, tr] = sqCoords(toSq);
  // Check opposite ray pairs through toSq: if an enemy slider is on one side and an enemy piece is on the other
  const halfDirs: Array<[number, number]> = [
    [1, 0],
    [0, 1],
    [1, 1],
    [1, -1],
  ];
  for (const [df, dr] of halfDirs) {
    const isDiag = df !== 0 && dr !== 0;
    const scanSide = (sign: 1 | -1) => {
      let f = tf + df * sign;
      let r = tr + dr * sign;
      while (f >= 0 && f <= 7 && r >= 0 && r <= 7) {
        const sq = coordsSq(f, r)!;
        const p = beforeChess.get(sq);
        if (p) return p.color === opp ? p.type : null;
        f += df * sign;
        r += dr * sign;
      }
      return null;
    };
    const sideA = scanSide(1);
    const sideB = scanSide(-1);
    if (!sideA || !sideB) continue;
    const isSlider = (t: PieceSymbol) => t === 'q' || (isDiag ? t === 'b' : t === 'r');
    if ((isSlider(sideA) && PIECE_VAL[sideB] >= 3) || (isSlider(sideB) && PIECE_VAL[sideA] >= 3)) {
      return true;
    }
  }
  return false;
}

function detectTrappedEnemyPiece(afterChess: Chess, toSq: Square, mover: Color): boolean {
  const opp = oppColor(mover);
  const parts = afterChess.fen().split(' ');
  parts[1] = mover;
  parts[3] = '-';
  const probe = new Chess();
  try {
    probe.load(parts.join(' '));
  } catch {
    return false;
  }
  const attackedEnemySquares = new Set<Square>();
  for (const m of probe.moves({ square: toSq, verbose: true })) {
    if (m.captured && m.captured !== 'p') {
      attackedEnemySquares.add(m.to as Square);
    }
  }
  if (attackedEnemySquares.size === 0) return false;

  for (const enemySq of attackedEnemySquares) {
    const ep = afterChess.get(enemySq);
    if (!ep || ep.color !== opp || ep.type === 'k' || ep.type === 'p') continue;
    const escapeMoves = afterChess.moves({ square: enemySq, verbose: true });
    let hasSafeEscape = false;
    for (const em of escapeMoves) {
      const sim = new Chess(afterChess.fen());
      const res = sim.move(em);
      if (!res) continue;
      if (!isUndefendedOrUnderdefended(sim, res.to as Square, opp, res.piece)) {
        hasSafeEscape = true;
        break;
      }
    }
    if (!hasSafeEscape) return true;
  }
  return false;
}

/**
 * Classifies all tactical themes present in a candidate move + its engine PV.
 * Used for BOTH spotted tactics (played move) and missed tactics (best move).
 */
export function classifyCandidateMoveTactics(params: {
  fenBefore: string;
  candidateUci: string;
  pv: string[];
  mover: Color;
  evalBefore: PositionEval;
  prevMoveWasCapture?: boolean;
  isMissedContext: boolean;
  epLoss: number;
  classification?: MoveClassification;
  existingMotifs?: MoveReview['motifs'];
}): { tactics: ChessTacticCategory[]; mateIn?: number } {
  const {
    fenBefore,
    candidateUci,
    pv,
    mover,
    evalBefore,
    prevMoveWasCapture,
    isMissedContext,
    epLoss,
    classification,
    existingMotifs,
  } = params;

  const set = new Set<ChessTacticCategory>();
  const opp = oppColor(mover);
  let mateIn: number | undefined;

  // 1. Pull directly from existing review-core motifs if present
  if (existingMotifs) {
    for (const mo of existingMotifs) {
      if (isMissedContext) {
        if (mo.motif === 'missed_fork') set.add('fork');
        if (mo.motif === 'missed_pin') set.add('pin');
        if (mo.motif === 'missed_skewer') set.add('skewer');
        if (mo.motif === 'missed_discovered_attack') set.add('discovered_attack');
        if (mo.motif === 'missed_mate_in_1') {
          set.add('mate_in_1');
          mateIn = 1;
        }
        if (mo.motif === 'missed_mate_in_n') {
          set.add('mate_in_x');
          if (mo.mateIn) mateIn = mo.mateIn;
        }
        if (mo.motif === 'missed_promotion') set.add('promotion');
        if (mo.motif === 'missed_free_piece') set.add('hanging_piece');
        if (mo.motif === 'missed_stalemate') set.add('stalemate_save');
      } else {
        if (mo.motif === 'fork') set.add('fork');
        if (mo.motif === 'pin') set.add('pin');
        if (mo.motif === 'skewer') set.add('skewer');
        if (mo.motif === 'discovered_attack') set.add('discovered_attack');
        if (mo.motif === 'discovered_check') set.add('discovered_check');
        if (mo.motif === 'double_check') set.add('double_check');
        if (mo.motif === 'mate_in_1' && mo.mateIn === 1) {
          set.add('mate_in_1');
          mateIn = 1;
        }
        if (mo.motif === 'back_rank_mate') set.add('back_rank_mate');
        if (mo.motif === 'sacrifice') set.add('sacrifice');
        if (mo.motif === 'promotion') set.add('promotion');
        if (mo.motif === 'wins_exchange') set.add('wins_exchange');
        if (mo.motif === 'forced_stalemate' || mo.motif === 'stalemate_trap') set.add('stalemate_save');
        if (mo.motif === 'queen_bishop_battery' || mo.motif === 'doubled_rooks_battery') set.add('battery_attack');
      }
    }
  }

  // 2. Deterministic chess.js tactical inspection on candidate move + PV
  const before = new Chess();
  try {
    before.load(fenBefore);
  } catch {
    return { tactics: Array.from(set), mateIn };
  }

  const fromSq = candidateUci.slice(0, 2) as Square;
  const toSq = candidateUci.slice(2, 4) as Square;
  const movingBefore = before.get(fromSq);
  const capturedBefore = before.get(toSq);

  const after = new Chess(fenBefore);
  const mv = applyUci(after, candidateUci);
  if (!mv) return { tactics: Array.from(set), mateIn };

  // Mate checks
  const bestLine = evalBefore.lines[0];
  const moverMateBefore =
    typeof bestLine?.mate === 'number'
      ? mover === 'w'
        ? bestLine.mate
        : -bestLine.mate
      : undefined;

  if (after.isCheckmate()) {
    set.add('mate_in_1');
    mateIn = 1;
    const oppKing = findKingSq(after, opp);
    if (oppKing && (oppKing[1] === '1' || oppKing[1] === '8') && (mv.piece === 'r' || mv.piece === 'q')) {
      set.add('back_rank_mate');
    }
    if (mv.piece === 'n' && oppKing) {
      // Smothered mate: king's adjacent squares are occupied by its own pieces
      const [kf, kr] = sqCoords(oppKing);
      let adjTotal = 0;
      let adjOwn = 0;
      for (const [df, dr] of ALL_DIRS) {
        const sq = coordsSq(kf + df, kr + dr);
        if (!sq) continue;
        adjTotal++;
        const p = after.get(sq);
        if (p && p.color === opp) adjOwn++;
      }
      if (adjTotal > 0 && adjOwn === adjTotal) {
        set.add('smothered_mate');
      }
    }
  } else if (moverMateBefore && moverMateBefore > 1 && isMissedContext) {
    set.add('mate_in_x');
    mateIn = moverMateBefore;
  }

  // Promotion
  if (candidateUci.length === 5) {
    set.add('promotion');
  }

  // Fork / Pin / Skewer / X-Ray / Discovered / Double Check
  const attackerSafe = !isUndefendedOrUnderdefended(after, toSq, mover, mv.piece);
  if (attackerSafe && detectForkSimple(after, toSq, mover)) {
    set.add('fork');
  }
  const rays = detectRayPinSkewerXray(after, toSq, mover);
  if (attackerSafe && rays.pin) set.add('pin');
  if (attackerSafe && rays.skewer) set.add('skewer');
  if (rays.xray) set.add('x_ray');

  const disc = detectDiscoveredRay(after, fromSq, toSq, mover);
  if (disc.doubleCheck) set.add('double_check');
  else if (disc.discoveredCheck) set.add('discovered_check');
  else if (disc.discoveredAttack) set.add('discovered_attack');

  // Free / Hanging piece & Winning the exchange
  if (capturedBefore && capturedBefore.color === opp && capturedBefore.type !== 'p') {
    if (isUndefendedOrUnderdefended(before, toSq, opp, capturedBefore.type)) {
      set.add('hanging_piece');
    }
    if (capturedBefore.type === 'r' && (mv.piece === 'n' || mv.piece === 'b')) {
      set.add('wins_exchange');
    }
  }

  // Sacrifice: places a non-pawn piece on a square where it can be taken for a net material drop
  const capVal = capturedBefore ? PIECE_VAL[capturedBefore.type] : 0;
  const movedVal = PIECE_VAL[mv.piece];
  const isSacrificeMove =
    mv.piece !== 'p' &&
    movedVal > capVal &&
    isUndefendedOrUnderdefended(after, toSq, mover, mv.piece);
  if (isSacrificeMove && (isMissedContext ? epLoss >= 0.08 : (classification === 'brilliant' || classification === 'great' || classification === 'best'))) {
    set.add('sacrifice');
  }

  // Desperado: moving piece was already hanging before the move and captures something
  if (
    movingBefore &&
    capturedBefore &&
    movingBefore.type !== 'p' &&
    isUndefendedOrUnderdefended(before, fromSq, mover, movingBefore.type) &&
    PIECE_VAL[capturedBefore.type] >= 1
  ) {
    set.add('desperado');
  }

  // Zwischenzug: opponent just captured, and instead of recapturing on that square we give check or hit a bigger piece
  if (prevMoveWasCapture && !capturedBefore && after.inCheck()) {
    set.add('zwischenzug');
  }

  // Interference: non-capture landing between two enemy pieces on a ray
  if (!capturedBefore && detectInterferenceSquare(before, toSq, mover)) {
    set.add('interference');
  }

  // Trapped piece: non-capture attacking an enemy piece with no safe escape
  if (!capturedBefore && detectTrappedEnemyPiece(after, toSq, mover)) {
    set.add('trapped_piece');
  }

  // PV-based multi-move tactical patterns (Deflection, Decoy, Removing the Defender, Overloading, Clearance, Windmill)
  if (pv.length >= 3) {
    const pvSim = new Chess(fenBefore);
    const pvMoves: Array<{ color: Color; piece: PieceSymbol; from: Square; to: Square; captured?: PieceSymbol; check: boolean }> = [];
    for (const u of pv.slice(0, 6)) {
      const m = applyUci(pvSim, u);
      if (!m) break;
      pvMoves.push({
        color: m.color as Color,
        piece: m.piece,
        from: m.from as Square,
        to: m.to as Square,
        captured: m.captured,
        check: pvSim.inCheck(),
      });
    }

    if (pvMoves.length >= 3) {
      const m0 = pvMoves[0];
      const m1 = pvMoves[1];
      const m2 = pvMoves[2];

      // Removing the Defender: m0 captures an enemy piece, then m2 captures another enemy piece on a different square
      if (m0.captured && m2.captured && m2.captured !== 'p' && m2.to !== m0.to) {
        const defendedBefore = getSquareAttackers(before, m2.to, opp);
        if (defendedBefore.some((d) => d.square === m0.to)) {
          set.add('removing_defender');
        }
      }

      // Deflection & Overloading: m1 (opponent reply) moves a piece away from defending m2.to
      if (m1 && m2.captured && m2.captured !== 'p' && m1.from !== m2.to) {
        const defendedBefore = getSquareAttackers(before, m2.to, opp);
        if (defendedBefore.some((d) => d.square === m1.from)) {
          set.add('deflection');
          if (m0.captured && m1.to === m0.to) {
            set.add('overloading');
          }
        }
      }

      // Decoy / Attraction: sacrifice or check lures opponent king/queen to m0.to, followed by check/fork/mate
      if (isSacrificeMove && m1 && m1.to === m0.to && (m1.piece === 'k' || m1.piece === 'q') && (m2.check || Boolean(m2.captured))) {
        set.add('decoy');
      }

      // Clearance: m0 vacates fromSq and a DIFFERENT friendly piece lands on fromSq at m2
      if (m2 && m2.color === mover && m2.to === m0.from && m2.from !== m0.to) {
        set.add('clearance');
      }

      // Windmill: 2+ checks by mover in PV with alternating discovered/direct checks
      if (pvMoves.length >= 5 && m0.check && pvMoves[2].check && pvMoves[4].check && pvMoves[2].captured) {
        set.add('windmill');
      }
    }
  }

  // Zugzwang: endgame (<= 8 pieces), quiet move (no capture, no check), huge advantage
  if (
    !capturedBefore &&
    !after.inCheck() &&
    countTotalPieces(before) <= 8 &&
    evalBefore.lines[0] &&
    evalBefore.lines[1]
  ) {
    const w1 = lineToMoverWinPct(evalBefore.lines[0], mover);
    const w2 = lineToMoverWinPct(evalBefore.lines[1], mover);
    if (w1 - w2 >= 18) {
      set.add('zugzwang');
    }
  }

  // Forced stalemate save in a losing position (down >= 3 pawns, 0.00 draw eval, desperado/PV stalemate)
  const matBal = materialBalance(fenBefore, mover);
  if (
    matBal <= -3 &&
    bestLine?.scoreCp === 0 &&
    bestLine?.mate === undefined
  ) {
    let reachesStalemate = false;
    // Check if every legal reply (or taking on toSq) immediately stalemates
    const oppReplies = after.moves({ verbose: true });
    if (oppReplies.length > 0) {
      const allRepliesStalemate = oppReplies.every((rm) => {
        const sim = new Chess(after.fen());
        sim.move(rm);
        return sim.isStalemate();
      });
      if (allRepliesStalemate) reachesStalemate = true;
    }
    if (!reachesStalemate && pv.length > 0) {
      const pvSimStale = new Chess(fenBefore);
      for (const u of pv.slice(0, 6)) {
        if (!applyUci(pvSimStale, u)) break;
        if (pvSimStale.isStalemate()) {
          reachesStalemate = true;
          break;
        }
      }
    }
    if (reachesStalemate) {
      set.add('stalemate_save');
    }
  }

  // Fallback for any really good move / sharp tactical shot missed that didn't hit a specific named motif
  if (isMissedContext && set.size === 0) {
    const isStrongMiss =
      classification === 'miss' ||
      epLoss >= 0.12 ||
      (evalBefore.lines[0] &&
        evalBefore.lines[1] &&
        lineToMoverWinPct(evalBefore.lines[0], mover) - lineToMoverWinPct(evalBefore.lines[1], mover) >= 15);
    if (isStrongMiss) {
      set.add('missed_great_move');
    }
  }

  return { tactics: Array.from(set), mateIn };
}

/**
 * Generates the personalized natural-language overview sentence with percent indicators, e.g.:
 * "You seem to spot pins most of the time (78%), but you may need to work on spotting forks (32%)."
 */
export function buildTacticsOverviewSentence(
  bestAt: TacticSpotStat | null,
  worstAt: TacticSpotStat | null,
  gamesScanned: number
): string {
  if (gamesScanned === 0) {
    return 'Review a few games or use "Train Coach on Previous Games" to unlock your personal tactical radar.';
  }
  if (!bestAt && !worstAt) {
    return `Scanned ${gamesScanned} reviewed game${gamesScanned === 1 ? '' : 's'} — keep reviewing games to build your tactical spot-rate profile.`;
  }
  if (bestAt && worstAt && bestAt.tactic !== worstAt.tactic) {
    const bestName = CHESS_TACTIC_META[bestAt.tactic].pluralLabel;
    const worstName = CHESS_TACTIC_META[worstAt.tactic].pluralLabel;
    const bestPct = bestAt.spotRatePct ?? 0;
    const worstPct = worstAt.spotRatePct ?? 0;
    return `You seem to spot ${bestName} most of the time (${bestPct}%), but you may need to work on spotting ${worstName} (${worstPct}%).`;
  }
  const only = bestAt ?? worstAt!;
  const name = CHESS_TACTIC_META[only.tactic].pluralLabel;
  const pct = only.spotRatePct ?? 0;
  if (pct >= 65) {
    return `You're spotting ${name} reliably (${pct}% across ${only.total} opportunit${only.total === 1 ? 'y' : 'ies'}) — keep reviewing games to broaden your tactical profile.`;
  }
  return `You may need to work on spotting ${name} (${pct}% across ${only.total} opportunit${only.total === 1 ? 'y' : 'ies'}).`;
}

/**
 * Analyzes all reviewed games for `username` (including games analyzed via "Train on N games")
 * to build the complete "Tactics I Missed" puzzle bank and Spotted-vs-Missed Overview stats.
 */
export function buildMissedTacticsAnalysis(
  reports: readonly GameReviewReport[],
  username: string
): MissedTacticsAnalysis {
  const userLower = username.trim().toLowerCase();
  const spottedCounts = new Map<ChessTacticCategory, number>();
  const missedCounts = new Map<ChessTacticCategory, number>();
  for (const t of ALL_CHESS_TACTICS) {
    spottedCounts.set(t, 0);
    missedCounts.set(t, 0);
  }

  const seenGames = new Set<string>();
  const seenItems = new Set<string>();
  const items: MissedTacticItem[] = [];

  for (const report of reports) {
    if (seenGames.has(report.gameId)) continue;
    const isWhite = userLower && report.white.name.trim().toLowerCase() === userLower;
    const isBlack = userLower && report.black.name.trim().toLowerCase() === userLower;
    const targetColor: Color | null = isWhite ? 'w' : isBlack ? 'b' : null;
    if (!targetColor) continue;
    seenGames.add(report.gameId);

    const opponentName = targetColor === 'w' ? report.black.name : report.white.name;

    for (let i = 0; i < report.moves.length; i++) {
      const m = report.moves[i];
      if (m.color !== targetColor) continue;
      const prevMove = i > 0 ? report.moves[i - 1] : undefined;
      const prevMoveWasCapture = Boolean(prevMove?.san.includes('x'));
      const playedIsBest = Boolean(m.bestMoveUci && m.uci === m.bestMoveUci);

      const isErrorClass =
        m.classificationEffective === 'miss' ||
        m.classificationEffective === 'blunder' ||
        m.classificationEffective === 'mistake' ||
        (m.classificationEffective === 'inaccuracy' && m.epLoss >= 0.08);

      // 1. Check if the player MISSED a tactic on this move
      if (!playedIsBest && m.bestMoveUci && m.bestMoveUci.length >= 4 && (isErrorClass || m.epLoss >= 0.06)) {
        const pv = m.bestLineUci && m.bestLineUci.length > 0 ? m.bestLineUci : [m.bestMoveUci];
        const { tactics, mateIn } = classifyCandidateMoveTactics({
          fenBefore: m.fenBefore,
          candidateUci: m.bestMoveUci,
          pv,
          mover: targetColor,
          evalBefore: m.evalBefore,
          prevMoveWasCapture,
          isMissedContext: true,
          epLoss: m.epLoss,
          classification: m.classificationEffective,
          existingMotifs: m.motifs,
        });

        if (tactics.length > 0) {
          for (const t of tactics) {
            missedCounts.set(t, (missedCounts.get(t) ?? 0) + 1);
          }
          const itemId = `${report.gameId}:${m.ply}`;
          if (!seenItems.has(itemId)) {
            seenItems.add(itemId);
            const bestLineSan =
              m.bestLineSan && m.bestLineSan.length > 0
                ? m.bestLineSan
                : uciToSanLine(m.fenBefore, pv, 6);
            items.push({
              id: itemId,
              gameId: report.gameId,
              ply: m.ply,
              moveNumber: m.moveNumber,
              color: m.color,
              fen: m.fenBefore,
              playedSan: m.san,
              playedUci: m.uci,
              bestMoveUci: m.bestMoveUci,
              bestMoveSan: m.bestMoveSan,
              bestLineSan,
              tactics,
              primaryTactic: tactics[0],
              mateIn,
              epLoss: m.epLoss,
              classification: m.classificationEffective,
              coachExplanation: m.coachExplanation,
              opponentName,
              speed: report.speed,
              reviewedAt: report.reviewedAt ?? report.createdAt ?? 0,
            });
          }
        }
      } else if (!isErrorClass && m.epLoss < 0.06) {
        // 2. Check if the player SPOTTED & executed a tactic on this move
        const pv =
          playedIsBest && m.bestLineUci && m.bestLineUci.length > 0
            ? m.bestLineUci
            : [m.uci, ...(m.refutationLineUci ?? [])];
        const { tactics } = classifyCandidateMoveTactics({
          fenBefore: m.fenBefore,
          candidateUci: m.uci,
          pv,
          mover: targetColor,
          evalBefore: m.evalBefore,
          prevMoveWasCapture,
          isMissedContext: false,
          epLoss: m.epLoss,
          classification: m.classificationEffective,
          existingMotifs: m.motifs,
        });

        // Also credit brilliant / great moves toward missed_great_move spotted rate
        if (m.classificationEffective === 'brilliant' || m.classificationEffective === 'great') {
          if (!tactics.includes('missed_great_move')) {
            tactics.push('missed_great_move');
          }
        }

        for (const t of tactics) {
          spottedCounts.set(t, (spottedCounts.get(t) ?? 0) + 1);
        }
      }
    }
  }

  // Sort items most recent & highest swing first
  items.sort((a, b) => {
    if (b.reviewedAt !== a.reviewedAt) return b.reviewedAt - a.reviewedAt;
    return b.epLoss - a.epLoss;
  });

  const statsByTactic = {} as Record<ChessTacticCategory, TacticSpotStat>;
  let overallSpotted = 0;
  let overallMissed = 0;

  for (const t of ALL_CHESS_TACTICS) {
    const spotted = spottedCounts.get(t) ?? 0;
    const missed = missedCounts.get(t) ?? 0;
    const total = spotted + missed;
    overallSpotted += spotted;
    overallMissed += missed;
    statsByTactic[t] = {
      tactic: t,
      spotted,
      missed,
      total,
      spotRatePct: total > 0 ? Math.round((spotted / total) * 100) : null,
    };
  }

  const withData = ALL_CHESS_TACTICS.map((t) => statsByTactic[t]).filter((s) => s.total > 0);
  // Prefer tactics with >= 2 opportunities for Best/Worst highlights, fall back to >= 1
  const significant = withData.filter((s) => s.total >= 2);
  const pool = significant.length >= 2 ? significant : withData;

  const sortedByBest = [...pool].sort((a, b) => {
    const rateDiff = (b.spotRatePct ?? 0) - (a.spotRatePct ?? 0);
    if (rateDiff !== 0) return rateDiff;
    return b.total - a.total;
  });
  const sortedByWorst = [...pool].sort((a, b) => {
    const rateDiff = (a.spotRatePct ?? 100) - (b.spotRatePct ?? 100);
    if (rateDiff !== 0) return rateDiff;
    return b.missed - a.missed;
  });

  const bestAt = sortedByBest[0] ?? null;
  const worstAt =
    sortedByWorst.find((s) => !bestAt || s.tactic !== bestAt.tactic) ??
    (bestAt && (bestAt.spotRatePct ?? 100) < 50 ? bestAt : null);

  const overallTotal = overallSpotted + overallMissed;
  const overallSpotRatePct = overallTotal > 0 ? Math.round((overallSpotted / overallTotal) * 100) : null;
  const overviewSentence = buildTacticsOverviewSentence(bestAt, worstAt, seenGames.size);

  return {
    gamesScanned: seenGames.size,
    items,
    statsByTactic,
    overallSpotted,
    overallMissed,
    overallSpotRatePct,
    bestAt,
    worstAt,
    overviewSentence,
  };
}
