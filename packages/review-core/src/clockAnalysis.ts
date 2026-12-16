import type {
  GameClockConfig,
  MoveClassification,
  MoveClockInfo,
  TimePressureLevel,
  TimeUsageTag,
} from './types.js';

export function isBulletSpeed(speed?: string): boolean {
  return speed === 'bullet' || speed === 'ultraBullet';
}

export function formatClockSec(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec)) return '--:--';
  const clamped = Math.max(0, sec);
  const mins = Math.floor(clamped / 60);
  const rem = clamped - mins * 60;
  if (mins === 0 && clamped < 20) {
    return `0:${rem.toFixed(1).padStart(4, '0')}`;
  }
  return `${mins}:${Math.floor(rem).toString().padStart(2, '0')}`;
}

export function formatTimeSpent(sec?: number): string {
  if (sec === undefined || !Number.isFinite(sec)) return '';
  const clamped = Math.max(0, sec);
  if (clamped < 10) return `${clamped.toFixed(1)}s`;
  const total = Math.round(clamped);
  if (total < 60) return `${total}s`;
  const m = Math.floor(total / 60);
  const s = total % 60;
  return `${m}m ${s}s`;
}

/**
 * Computes clock before/after, exact time spent (accounting for increment),
 * and time-pressure level for a given 1-based ply.
 */
export function computeMoveClockBase(params: {
  ply: number; // 1-based
  speed?: string;
  clockConfig?: GameClockConfig;
  clocksCentis?: number[];
}): MoveClockInfo {
  const { ply, speed, clockConfig, clocksCentis } = params;
  const isFast = isBulletSpeed(speed);

  if (ply < 1 || !clocksCentis || clocksCentis.length < ply) {
    return { pressure: 'none', isFastTimeControl: isFast };
  }

  const idx = ply - 1;
  const clockAfterSec = clocksCentis[idx] / 100;
  const increment = clockConfig?.increment ?? 0;

  let clockBeforeSec: number;
  if (idx < 2) {
    clockBeforeSec = clockConfig?.initial ?? clockAfterSec;
  } else {
    clockBeforeSec = clocksCentis[idx - 2] / 100;
  }

  const opponentClockSec =
    idx >= 1 ? clocksCentis[idx - 1] / 100 : clockConfig?.initial;

  // After move 1 of each side, Lichess adds increment upon completing the move.
  // On Lichess, a true premove costs literally 0.00s (0 centiseconds).
  const incrementCentis = Math.round(increment * 100);
  const rawSpentCentis =
    idx < 2
      ? Math.round((clockBeforeSec - clockAfterSec) * 100)
      : clocksCentis[idx - 2] + incrementCentis - clocksCentis[idx];
  const isPremove = idx >= 2 && rawSpentCentis <= 0;
  const rawSpent = idx < 2 ? clockBeforeSec - clockAfterSec : clockBeforeSec + increment - clockAfterSec;
  const timeSpentSec = isPremove ? 0 : Math.max(0, Math.round(rawSpent * 10) / 10);
  const pctOfRemainingClock =
    clockBeforeSec > 0 ? Math.min(100, Math.round((timeSpentSec / clockBeforeSec) * 100)) : 0;

  let pressure: TimePressureLevel = 'none';
  if (speed === 'ultraBullet' || speed === 'bullet') {
    if (clockAfterSec <= 3) pressure = 'flagging';
    else if (clockAfterSec <= 10) pressure = 'scramble';
    else if (clockAfterSec <= 20) pressure = 'low';
  } else if (speed === 'blitz') {
    if (clockAfterSec <= 5) pressure = 'flagging';
    else if (clockAfterSec <= 15) pressure = 'scramble';
    else if (clockAfterSec <= 35) pressure = 'low';
  } else if (speed === 'rapid') {
    if (clockAfterSec <= 10) pressure = 'flagging';
    else if (clockAfterSec <= 30) pressure = 'scramble';
    else if (clockAfterSec <= 90) pressure = 'low';
  } else if (speed === 'classical') {
    if (clockAfterSec <= 30) pressure = 'scramble';
    else if (clockAfterSec <= 120) pressure = 'low';
  }

  return {
    clockBeforeSec,
    clockAfterSec,
    opponentClockSec,
    timeSpentSec,
    pctOfRemainingClock,
    pressure,
    isFastTimeControl: isFast,
    isPremove,
  };
}

export interface TagTimeUsageOptions {
  initialClockSec?: number;
  /** True when this move delivers checkmate or maintains/creates a forced mate */
  isMateOrForcedMate?: boolean;
  /** True when the move is an only-move critical position */
  isOnlyMove?: boolean;
}

/**
 * Situational time-usage classifier.
 * Only tags moves when clock usage actually matters (never spams every move):
 * - NEVER condemns a long think for Best, Brilliant, Great, Checkmate, Forced Mate, or Only-Move finds.
 * - Flags `overthought` ONLY when spending a long time on a routine Excellent/Good move where a
 *   simpler 5-second solid move would have been better practically.
 * - Flags `rushed_error` / `premove_error` only on real errors (Mistake/Miss/Blunder).
 * - Flags `fast_precision` only on standout Brilliant/Great finds played fast.
 */
export function tagMoveTimeUsage(
  base: MoveClockInfo,
  classification: MoveClassification,
  speed?: string,
  initialClockOrOpts?: number | TagTimeUsageOptions
): MoveClockInfo {
  if (base.timeSpentSec === undefined || base.clockBeforeSec === undefined) {
    return base;
  }

  const opts: TagTimeUsageOptions =
    typeof initialClockOrOpts === 'number'
      ? { initialClockSec: initialClockOrOpts }
      : initialClockOrOpts ?? {};
  const initialClockSec = opts.initialClockSec;

  const spent = base.timeSpentSec;
  const pct = base.pctOfRemainingClock ?? 0;
  const isCriticalFind =
    classification === 'brilliant' ||
    classification === 'great' ||
    classification === 'best' ||
    Boolean(opts.isMateOrForcedMate) ||
    Boolean(opts.isOnlyMove);
  const isStandoutFind = classification === 'brilliant' || classification === 'great';
  const isStrong = isStandoutFind || classification === 'best' || classification === 'excellent';
  const isRoutineSolid =
    classification === 'excellent' ||
    classification === 'good' ||
    classification === 'solid_missed_line';
  const isSolid = isStrong || classification === 'good' || classification === 'solid_missed_line';
  const isError =
    classification === 'mistake' || classification === 'miss' || classification === 'blunder';

  let usageTag: TimeUsageTag | undefined;

  // Thresholds tuned per time control & actual initial clock
  const baseOverthink =
    speed === 'ultraBullet' ? 6 : speed === 'bullet' ? 12 : speed === 'blitz' ? 35 : speed === 'rapid' ? 55 : 90;
  const overthinkSec = initialClockSec
    ? Math.max(baseOverthink, Math.round(initialClockSec * (speed === 'rapid' ? 0.1 : 0.14)))
    : baseOverthink;
  const fastFindSec =
    speed === 'ultraBullet' ? 1.5 : speed === 'bullet' ? 2.5 : speed === 'blitz' ? 6 : 8;
  const rushedSec =
    speed === 'ultraBullet' ? 0.4 : speed === 'bullet' ? 0.8 : speed === 'blitz' ? 2.0 : 4.0;

  const oppClock = base.opponentClockSec;
  const myClock = base.clockAfterSec ?? 0;
  const oppLowThreshold =
    speed === 'ultraBullet' ? 8 : speed === 'bullet' ? 15 : speed === 'blitz' ? 30 : 60;
  const usingClockAsWeapon =
    isSolid &&
    oppClock !== undefined &&
    oppClock <= oppLowThreshold &&
    myClock >= oppClock * 1.6 &&
    myClock - oppClock >= 8 &&
    spent <= fastFindSec;

  if (base.isPremove) {
    // Context-aware premove tagging:
    // - NEVER penalize safe/good/book/forced premoves
    // - ONLY praise notable premoves (clock weapon / time pressure) to avoid spamming every premove
    // - ONLY flag `premove_error` when the premove actually caused a Mistake, Miss, or Blunder
    if (isError) {
      usageTag = 'premove_error';
    } else if (usingClockAsWeapon) {
      usageTag = 'clock_as_weapon';
    } else if (
      (base.pressure === 'low' || base.pressure === 'scramble' || base.pressure === 'flagging') &&
      (isSolid || classification === 'book' || classification === 'forced')
    ) {
      usageTag = 'smart_premove';
    }
  } else if (base.pressure === 'scramble' || base.pressure === 'flagging') {
    // Situational: only praise clutch Best/Great/Brilliant finds under heavy time trouble
    if (classification === 'brilliant' || classification === 'great' || classification === 'best') {
      usageTag = 'clutch_time_trouble';
    }
  } else if (usingClockAsWeapon) {
    usageTag = 'clock_as_weapon';
  } else if (
    isRoutineSolid &&
    !isCriticalFind &&
    (spent >= overthinkSec || (pct >= 30 && spent >= 20))
  ) {
    // Only suggest playing a simpler ~5s move when spending a long time on a routine
    // Excellent/Good move — NEVER for Best, Brilliant, Great, Checkmate, or Forced Mate!
    usageTag = 'overthought';
  } else if (isStandoutFind && spent <= fastFindSec) {
    // Situational: only praise fast precision on genuine Brilliant / Great finds
    usageTag = 'fast_precision';
  } else if (isError && spent <= rushedSec && base.pressure === 'none' && (base.clockAfterSec ?? 0) >= 20) {
    usageTag = 'rushed_error';
  }

  return { ...base, usageTag };
}
