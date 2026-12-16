import { describe, expect, it } from 'vitest';
import { isImportedGameId, looksLikePgn, parsePgnGame } from './pgnImport.js';

const SCHOLARS_MATE = `[Event "Club night"]
[Site "Local club"]
[Date "2026.03.14"]
[White "Alice"]
[Black "Bob"]
[Result "1-0"]
[WhiteElo "1450"]
[BlackElo "1390"]
[TimeControl "300+3"]

1. e4 { [%clk 0:05:00] } 1... e5 { [%clk 0:05:00] } 2. Bc4 { [%clk 0:04:58] } 2... Nc6 { [%clk 0:04:55] }
3. Qh5 { [%clk 0:04:50] } 3... Nf6?? { [%clk 0:04:40] } (3... g6 4. Qf3) 4. Qxf7# { [%clk 0:04:45] } 1-0`;

describe('parsePgnGame', () => {
  it('reads players, ratings, result, clocks and moves', () => {
    const res = parsePgnGame(SCHOLARS_MATE);
    expect(res.ok).toBe(true);
    if (!res.ok || !('game' in res)) throw new Error('expected a game');
    const g = res.game;
    expect(isImportedGameId(g.id)).toBe(true);
    expect(g.white).toEqual({ name: 'Alice', rating: 1450 });
    expect(g.black).toEqual({ name: 'Bob', rating: 1390 });
    expect(g.winner).toBe('white');
    expect(g.status).toBe('mate');
    expect(g.moves).toBe('e4 e5 Bc4 Nc6 Qh5 Nf6 Qxf7#');
    expect(g.clock).toMatchObject({ initial: 300, increment: 3 });
    expect(g.speed).toBe('blitz');
    expect(g.clocks).toEqual([30000, 30000, 29800, 29500, 29000, 28000, 28500]);
    expect(g.url).toBe('');
  });

  it('gives the same id for the same game and a different id for a different one', () => {
    const a = parsePgnGame(SCHOLARS_MATE);
    const b = parsePgnGame(SCHOLARS_MATE);
    const c = parsePgnGame(SCHOLARS_MATE.replace('Bob', 'Carol'));
    if (!a.ok || !b.ok || !c.ok || !('game' in a) || !('game' in b) || !('game' in c)) throw new Error('expected games');
    expect(a.game.id).toBe(b.game.id);
    expect(a.game.id).not.toBe(c.game.id);
  });

  it('drops clocks when some moves have none', () => {
    const res = parsePgnGame('[Result "0-1"]\n\n1. f3 { [%clk 0:01:00] } e5 2. g4 Qh4# 0-1');
    if (!res.ok || !('game' in res)) throw new Error('expected a game');
    expect(res.game.clocks).toBeUndefined();
    expect(res.game.status).toBe('mate');
    expect(res.game.white.name).toBe('White');
  });

  it('refuses games without a final result', () => {
    const res = parsePgnGame('[Result "*"]\n\n1. e4 e5 2. Nf3 *');
    expect(res.ok).toBe(false);
  });

  it('sends Lichess games back through Lichess', () => {
    const res = parsePgnGame('[Site "https://lichess.org/abcdEFGH"]\n[Result "*"]\n\n1. e4 e5 *');
    expect(res).toEqual({ ok: true, lichessGameId: 'abcdEFGH' });
  });

  it('refuses variants and illegal moves', () => {
    expect(parsePgnGame('[Variant "Atomic"]\n[Result "1-0"]\n\n1. e4 e5 1-0').ok).toBe(false);
    expect(parsePgnGame('[Result "1-0"]\n\n1. e4 e5 2. Ke3 Ke6 3. Qxh8 1-0').ok).toBe(false);
  });

  it('only reads the first game of a file', () => {
    const two = `${SCHOLARS_MATE}\n\n[Event "Second"]\n[Result "0-1"]\n\n1. f3 e5 2. g4 Qh4# 0-1`;
    const res = parsePgnGame(two);
    if (!res.ok || !('game' in res)) throw new Error('expected a game');
    expect(res.game.white.name).toBe('Alice');
  });
});

describe('looksLikePgn', () => {
  it('tells PGN apart from links and ids', () => {
    expect(looksLikePgn(SCHOLARS_MATE)).toBe(true);
    expect(looksLikePgn('1. e4 e5 2. Nf3 Nc6')).toBe(true);
    expect(looksLikePgn('https://lichess.org/abcdEFGH')).toBe(false);
    expect(looksLikePgn('abcdEFGH')).toBe(false);
  });
});
