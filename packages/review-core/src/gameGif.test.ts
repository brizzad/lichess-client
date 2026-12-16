import { describe, expect, it } from 'vitest';
import { planGameGif } from './gameGif.js';
import type { MoveClassification, MoveReview } from './types.js';

function move(ply: number, uci: string, san: string, cls: MoveClassification, isKeyMoment = false): MoveReview {
  return {
    ply,
    color: ply % 2 === 0 ? 'w' : 'b',
    uci,
    san,
    fenBefore: `before-${ply}`,
    fenAfter: `after-${ply}`,
    classificationEffective: cls,
    isKeyMoment,
  } as unknown as MoveReview;
}

const moves = [
  move(0, 'e2e4', 'e4', 'book'),
  move(1, 'e7e5', 'e5', 'book'),
  move(2, 'f1c4', 'Bc4', 'good'),
  move(3, 'g8f6', 'Nf6', 'blunder', true),
  move(4, 'd1h5', 'Qh5', 'brilliant'),
];

describe('planGameGif', () => {
  it('shows every move, with icons only on my moves', () => {
    const frames = planGameGif({ moves, keyMoments: [3] }, { scope: 'all', iconsFor: 'mine', speed: 'normal', orientation: 'white' });
    expect(frames[0].fen).toBe('before-0');
    const nonPulse = frames.filter((f) => f.pulse === undefined);
    expect(nonPulse.map((f) => f.fen)).toEqual(['before-0', 'after-0', 'after-1', 'after-2', 'after-3', 'after-4']);
    expect(frames.find((f) => f.fen === 'after-1')?.badge).toBeUndefined();
    expect(frames.find((f) => f.fen === 'after-2')?.badge).toEqual({ square: 'c4', cls: 'good' });
    expect(frames.find((f) => f.fen === 'after-2')?.lastMove).toEqual(['f1', 'c4']);
  });

  it('pulses Brilliant moves and holds the last frame', () => {
    const frames = planGameGif({ moves, keyMoments: [] }, { scope: 'all', iconsFor: 'all', speed: 'fast', orientation: 'white' });
    const pulses = frames.filter((f) => f.pulse !== undefined);
    expect(pulses.length).toBeGreaterThanOrEqual(10);
    expect(pulses.every((f) => f.fen === 'after-4' && f.badge?.cls === 'brilliant')).toBe(true);
    expect(pulses[0].pulse).toBe(0);
    expect(Math.max(...pulses.map((f) => f.pulse ?? 0))).toBe(1);
    expect(frames[frames.length - 1].delayMs).toBeGreaterThanOrEqual(2500);
    expect(frames[frames.length - 1].pulse).toBeUndefined();
  });

  it('does not pulse a Brilliant move when its icon is hidden', () => {
    const frames = planGameGif({ moves, keyMoments: [] }, { scope: 'all', iconsFor: 'mine', speed: 'fast', orientation: 'black' });
    expect(frames.some((f) => f.pulse !== undefined)).toBe(false);
  });

  it('keeps only key moments and shows the position before each jump', () => {
    const frames = planGameGif({ moves, keyMoments: [3] }, { scope: 'key', iconsFor: 'all', speed: 'normal', orientation: 'white' });
    const fens = frames.filter((f) => f.pulse === undefined).map((f) => f.fen);
    expect(fens).toEqual(['before-0', 'before-3', 'after-3', 'after-4']);
  });

  it('labels captions with the move number and grade', () => {
    const frames = planGameGif({ moves, keyMoments: [] }, { scope: 'all', iconsFor: 'all', speed: 'normal', orientation: 'white' }, (c) => c.toUpperCase());
    expect(frames.find((f) => f.fen === 'after-3')?.caption).toBe('2... Nf6 · BLUNDER');
  });

  it('handles an empty game', () => {
    expect(planGameGif({ moves: [], keyMoments: [] }, { scope: 'all', iconsFor: 'all', speed: 'normal', orientation: 'white' })).toEqual([]);
  });
});
