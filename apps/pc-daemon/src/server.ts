import http from 'node:http';
import {
  analyzeGame,
  FairPlayViolationError,
  sanitizeFenForUci,
  type LichessGame,
  type ReviewSettings,
} from '@lichessreview/review-core';
import { StockfishPool } from './stockfishPool.js';

export interface DaemonOptions {
  host?: string;
  port?: number;
  binary?: string;
}

const MAX_BODY_BYTES = 2 * 1024 * 1024; // 2 MB
const MAX_FENS_PER_REQUEST = 500;

class PayloadTooLargeError extends Error {
  constructor() {
    super('Request body exceeds 2 MB limit.');
    this.name = 'PayloadTooLargeError';
  }
}

class BadRequestError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BadRequestError';
  }
}

function getAllowedCorsOrigin(origin?: string): string | null {
  if (!origin) return null;
  if (
    origin.startsWith('chrome-extension://') ||
    origin.startsWith('moz-extension://') ||
    origin === 'https://lichess.org' ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(origin)
  ) {
    return origin;
  }
  return null;
}

function buildCorsHeaders(req: http.IncomingMessage): Record<string, string> {
  const allowed = getAllowedCorsOrigin(req.headers.origin);
  const headers: Record<string, string> = {
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    Vary: 'Origin',
  };
  if (allowed) {
    headers['Access-Control-Allow-Origin'] = allowed;
  }
  return headers;
}

function sendJson(
  req: http.IncomingMessage,
  res: http.ServerResponse,
  status: number,
  body: unknown
): void {
  const payload = JSON.stringify(body);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    ...buildCorsHeaders(req),
  });
  res.end(payload);
}

function readJsonBody<T>(req: http.IncomingMessage): Promise<T> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (c: Buffer) => {
      if (settled) return;
      totalBytes += c.length;
      if (totalBytes > MAX_BODY_BYTES) {
        settled = true;
        req.destroy();
        reject(new PayloadTooLargeError());
        return;
      }
      chunks.push(c);
    });
    req.on('end', () => {
      if (settled) return;
      settled = true;
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve((raw ? JSON.parse(raw) : {}) as T);
      } catch {
        reject(new BadRequestError('Malformed JSON body.'));
      }
    });
    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

export function createDaemonServer(options: DaemonOptions = {}) {
  const host = options.host ?? (process.env.LAN_MODE === '1' ? '0.0.0.0' : '127.0.0.1');
  const port = options.port ?? Number(process.env.PORT ?? 7331);
  const pool = new StockfishPool({ binary: options.binary });

  const server = http.createServer(async (req, res) => {
    const origin = req.headers.origin;
    if (origin && !getAllowedCorsOrigin(origin)) {
      sendJson(req, res, 403, { error: 'Origin not allowed.' });
      return;
    }

    if (req.method === 'OPTIONS') {
      res.writeHead(204, buildCorsHeaders(req));
      res.end();
      return;
    }

    const url = req.url ?? '/';

    try {
      if (req.method === 'GET' && url === '/health') {
        sendJson(req, res, 200, {
          ok: true,
          engine: 'stockfish-native',
          binary: pool.binary,
          workers: pool.workerCount,
          threadsPerWorker: pool.threadsPerWorker,
          host,
          port,
        });
        return;
      }

      if (req.method === 'POST' && url === '/evaluate') {
        const body = await readJsonBody<{ fens?: string[]; depth?: number; multiPv?: number }>(req);
        if (!Array.isArray(body.fens) || body.fens.length === 0) {
          sendJson(req, res, 400, { error: 'Expected non-empty "fens" array.' });
          return;
        }
        if (body.fens.length > MAX_FENS_PER_REQUEST) {
          sendJson(req, res, 400, { error: `Too many FENs (max ${MAX_FENS_PER_REQUEST}).` });
          return;
        }
        const safeFens = body.fens.map((f) => {
          try {
            return sanitizeFenForUci(f);
          } catch (e) {
            throw new BadRequestError(e instanceof Error ? e.message : 'Invalid FEN.');
          }
        });
        const t0 = Date.now();
        const results = await pool.evaluatePositions(safeFens, {
          depth: Math.min(26, Math.max(8, body.depth ?? 18)),
          multiPv: Math.min(3, Math.max(1, body.multiPv ?? 2)),
        });
        sendJson(req, res, 200, { results, elapsedMs: Date.now() - t0 });
        return;
      }

      if (req.method === 'POST' && url === '/review') {
        const body = await readJsonBody<{ game?: LichessGame; settings?: Partial<ReviewSettings> }>(req);
        if (!body.game) {
          sendJson(req, res, 400, { error: 'Expected "game" object.' });
          return;
        }
        const t0 = Date.now();
        const report = await analyzeGame(body.game, pool, body.settings);
        sendJson(req, res, 200, { report, elapsedMs: Date.now() - t0 });
        return;
      }

      sendJson(req, res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        sendJson(req, res, 413, { error: err.message });
        return;
      }
      if (err instanceof BadRequestError) {
        sendJson(req, res, 400, { error: err.message });
        return;
      }
      if (err instanceof FairPlayViolationError) {
        sendJson(req, res, 403, { error: err.message, code: 'FAIR_PLAY_BLOCKED' });
        return;
      }
      const message = err instanceof Error ? err.message : String(err);
      sendJson(req, res, 500, { error: message });
    }
  });

  return {
    server,
    pool,
    start: () =>
      new Promise<void>((resolve) => {
        server.listen(port, host, () => {
          console.log(
            `[pc-daemon] Stockfish Turbo bridge listening on http://${host}:${port} (${pool.workerCount} workers x ${pool.threadsPerWorker} threads, binary=${pool.binary})`
          );
          resolve();
        });
      }),
    stop: () =>
      new Promise<void>((resolve) => {
        pool.shutdown();
        server.close(() => resolve());
      }),
  };
}
