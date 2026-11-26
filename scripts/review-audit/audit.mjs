#!/usr/bin/env node
// Game Review audit harness.
//
// Runs the real review pipeline (packages/review-core) on Lichess games with a native
// Stockfish and prints every move's grade + coach text so a human can audit it.
// Engine evaluations are cached per FEN, so re-running after a code change is instant.
//
//   node scripts/review-audit/audit.mjs fetch <gameId...>      download games into the cache
//   node scripts/review-audit/audit.mjs fetch-user <user> <n>  download a user's recent games
//   node scripts/review-audit/audit.mjs run <gameId...|all> [--user name] [--only-notable]
//
// Requires: `npm run build:core && npm run build:daemon`, and `stockfish` on PATH (or STOCKFISH_PATH).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '../..');
const cacheDir = process.env.REVIEW_AUDIT_CACHE ?? path.join(repo, '.review-audit-cache');
const gamesDir = path.join(cacheDir, 'games');
const evalFile = process.env.REVIEW_AUDIT_EVALS ?? path.join(cacheDir, 'evals.json');
const READ_ONLY = process.argv.includes('--no-engine');
fs.mkdirSync(gamesDir, { recursive: true });

const core = await import(path.join(repo, 'packages/review-core/dist/index.js'));
const DEPTH = Number(process.env.REVIEW_AUDIT_DEPTH ?? 18);

function loadEvals() {
  try {
    return new Map(Object.entries(JSON.parse(fs.readFileSync(evalFile, 'utf-8'))));
  } catch {
    return new Map();
  }
}
function saveEvals(map) {
  // Atomic write so a concurrent reader never sees a half-written file.
  const tmp = `${evalFile}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(map)));
  fs.renameSync(tmp, evalFile);
}

/** Wraps the daemon's Stockfish pool with a persistent per-FEN cache. */
async function makeEvaluator() {
  const cache = loadEvals();
  let pool = null;
  return {
    cache,
    async evaluatePositions(fens, opts, onProgress) {
      const key = (f) => `${DEPTH}|${opts.multiPv}|${f}`;
      const missing = fens.filter((f) => !cache.has(key(f)));
      if (missing.length > 0) {
        if (READ_ONLY) throw new Error(`no cached evals for ${missing.length} positions (--no-engine)`);
        if (!pool) {
          const { StockfishPool } = await import(path.join(repo, 'apps/pc-daemon/dist/stockfishPool.js'));
          pool = new StockfishPool({ workers: 4, threadsPerWorker: 3, hashMb: 128 });
        }
        const res = await pool.evaluatePositions(missing, { ...opts, depth: DEPTH }, onProgress);
        for (const r of res) cache.set(key(r.fen), r);
        saveEvals(cache);
      }
      return fens.map((f) => cache.get(key(f)));
    },
    close() {
      pool?.dispose?.();
      pool?.destroy?.();
      pool?.shutdown?.();
    },
  };
}

async function fetchJson(url, accept = 'application/json') {
  for (let attempt = 0; attempt < 5; attempt++) {
    const res = await fetch(url, { headers: { Accept: accept } });
    if (res.status === 429) {
      await new Promise((r) => setTimeout(r, 61_000));
      continue;
    }
    if (!res.ok) throw new Error(`${url}: HTTP ${res.status}`);
    return accept === 'application/x-ndjson' ? res.text() : res.json();
  }
  throw new Error(`${url}: rate limited`);
}

function saveRawGame(raw) {
  fs.writeFileSync(path.join(gamesDir, `${raw.id}.json`), JSON.stringify(raw));
}

async function cmdFetch(ids) {
  for (const id of ids) {
    const raw = await fetchJson(
      `https://lichess.org/game/export/${encodeURIComponent(id)}?moves=true&opening=true&clocks=true`
    );
    saveRawGame(raw);
    console.log(`saved ${raw.id}  ${raw.players.white.user?.name} (${raw.players.white.rating}) vs ${raw.players.black.user?.name} (${raw.players.black.rating})  ${raw.speed}`);
  }
}

async function cmdFetchUser(user, n) {
  const text = await fetchJson(
    `https://lichess.org/api/games/user/${encodeURIComponent(user)}?max=${n}&moves=true&opening=true&clocks=true&finished=true&rated=true`,
    'application/x-ndjson'
  );
  for (const line of text.split('\n').filter(Boolean)) {
    const raw = JSON.parse(line);
    if (raw.variant && raw.variant !== 'standard') continue;
    saveRawGame(raw);
    console.log(`saved ${raw.id}  ${raw.players.white.user?.name} (${raw.players.white.rating}) vs ${raw.players.black.user?.name} (${raw.players.black.rating})  ${raw.speed}`);
  }
}

function fmtEval(pe) {
  const l = pe?.lines?.[0];
  if (!l) return '?';
  if (typeof l.mate === 'number') return `#${l.mate}`;
  return ((l.scoreCp ?? 0) / 100).toFixed(2);
}

async function cmdRun(ids, flags) {
  const evaluator = await makeEvaluator();
  const all = ids.length === 1 && ids[0] === 'all';
  const list = all ? fs.readdirSync(gamesDir).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)) : ids;
  const outDir = process.env.REVIEW_AUDIT_OUT ?? path.join(cacheDir, 'reports');
  fs.mkdirSync(outDir, { recursive: true });
  try {
    for (const id of list) {
      try {
      const raw = JSON.parse(fs.readFileSync(path.join(gamesDir, `${id}.json`), 'utf-8'));
      const game = core.normalizeLichessGame(raw);
      const report = await core.analyzeGame(game, evaluator, {
        mode: flags.mode ?? 'elo-auto',
        useCloudEval: false,
        username: flags.user,
        depth: DEPTH,
      });
      const lines = [];
      lines.push(`# ${id}  ${game.white.name} (${game.white.rating}) vs ${game.black.name} (${game.black.rating})  ${game.speed}  ${game.status} winner=${game.winner ?? '-'}`);
      lines.push(`# opening: ${game.opening?.name ?? '?'}  acc W ${report.summaryWhite.accuracy?.toFixed?.(1)} B ${report.summaryBlack.accuracy?.toFixed?.(1)}`);
      for (const m of report.moves) {
        const cls = m.classificationEffective;
        const notable = !['best', 'excellent', 'good', 'book'].includes(cls) || (m.motifs?.length ?? 0) > 0;
        if (flags.onlyNotable && !notable) continue;
        const mv = `${m.moveNumber}${m.color === 'w' ? '.' : '...'}${m.san}`;
        const motifs = (m.motifs ?? []).map((x) => x.motif).join(',');
        lines.push(
          `${String(m.ply).padStart(3)} ${mv.padEnd(12)} ${cls.padEnd(11)} ${fmtEval(m.evalBefore).padStart(6)}→${fmtEval(m.evalAfter).padEnd(6)} best=${m.bestMoveSan.padEnd(7)} [${motifs}]`
        );
        lines.push(`      ${m.coachHeadline}`);
        if (m.coachExplanation) lines.push(`      ${m.coachExplanation.replace(/\n/g, ' ')}`);
        if (flags.fen) lines.push(`      fen: ${m.fenBefore}`);
      }
      const text = lines.join('\n');
      fs.writeFileSync(path.join(outDir, `${id}.txt`), text + '\n');
      if (!flags.quiet) console.log(text + '\n');
      else console.log(`${id} done`);
      } catch (err) {
        console.log(`${id} skipped: ${err.message}`);
      }
    }
  } finally {
    evaluator.close();
  }
}

const [cmd, ...rest] = process.argv.slice(2);
const flags = {};
const pos = [];
for (let i = 0; i < rest.length; i++) {
  const a = rest[i];
  if (a === '--user') flags.user = rest[++i];
  else if (a === '--mode') flags.mode = rest[++i];
  else if (a === '--only-notable') flags.onlyNotable = true;
  else if (a === '--fen') flags.fen = true;
  else if (a === '--quiet') flags.quiet = true;
  else if (a === '--no-engine') continue;
  else pos.push(a);
}
if (cmd === 'fetch') await cmdFetch(pos);
else if (cmd === 'fetch-user') await cmdFetchUser(pos[0], Number(pos[1] ?? 10));
else if (cmd === 'run') await cmdRun(pos, flags);
else {
  console.error('usage: audit.mjs fetch <id...> | fetch-user <user> <n> | run <id...|all> [--user name] [--only-notable] [--fen]');
  process.exit(1);
}
process.exit(0);
