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

function parseBoundedInt(
  value: unknown,
  fallback: number,
  min: number,
  max: number,
  fieldName: string
): number {
  if (value === undefined || value === null) return fallback;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new BadRequestError(`"${fieldName}" must be a finite number.`);
  }
  return Math.min(max, Math.max(min, Math.trunc(value)));
}

function isAllowedLoopbackHostHeader(hostHeader: string | undefined, port: number): boolean {
  if (!hostHeader) return true;
  const h = hostHeader.trim().toLowerCase();
  return (
    h === `127.0.0.1:${port}` ||
    h === `localhost:${port}` ||
    h === `[::1]:${port}` ||
    h === '127.0.0.1' ||
    h === 'localhost' ||
    h === '[::1]'
  );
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
        req.pause();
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

  const isLoopback = host === '127.0.0.1' || host === 'localhost' || host === '::1';

  const server = http.createServer(async (req, res) => {
    if (isLoopback && !isAllowedLoopbackHostHeader(req.headers.host, port)) {
      sendJson(req, res, 403, { error: 'Host header not allowed.' });
      return;
    }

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

    let pathname = '/';
    try {
      pathname = new URL(req.url ?? '/', 'http://127.0.0.1').pathname;
    } catch {
      sendJson(req, res, 400, { error: 'Malformed URL.' });
      return;
    }

    try {
      if (req.method === 'GET' && pathname === '/health') {
        sendJson(req, res, 200, {
          ok: true,
          engine: 'stockfish-native',
          workers: pool.workerCount,
          threadsPerWorker: pool.threadsPerWorker,
          host,
          port,
        });
        return;
      }

      if (req.method === 'POST' && pathname === '/evaluate') {
        const body = await readJsonBody<{ fens?: string[]; depth?: number; multiPv?: number }>(req);
        if (!Array.isArray(body.fens) || body.fens.length === 0) {
          sendJson(req, res, 400, { error: 'Expected non-empty "fens" array.' });
          return;
        }
        if (body.fens.length > MAX_FENS_PER_REQUEST) {
          sendJson(req, res, 400, { error: `Too many FENs (max ${MAX_FENS_PER_REQUEST}).` });
          return;
        }
        const safeDepth = parseBoundedInt(body.depth, 18, 8, 26, 'depth');
        const safeMultiPv = parseBoundedInt(body.multiPv, 2, 1, 3, 'multiPv');
        const safeFens = body.fens.map((f) => {
          try {
            return sanitizeFenForUci(f);
          } catch (e) {
            throw new BadRequestError(e instanceof Error ? e.message : 'Invalid FEN.');
          }
        });
        const t0 = Date.now();
        const results = await pool.evaluatePositions(safeFens, {
          depth: safeDepth,
          multiPv: safeMultiPv,
        });
        sendJson(req, res, 200, { results, elapsedMs: Date.now() - t0 });
        return;
      }

      if (req.method === 'POST' && pathname === '/review') {
        const body = await readJsonBody<{ game?: LichessGame; settings?: Partial<ReviewSettings> }>(req);
        if (!body.game || typeof body.game !== 'object') {
          sendJson(req, res, 400, { error: 'Expected "game" object.' });
          return;
        }
        const moveCount =
          typeof body.game.moves === 'string'
            ? body.game.moves.trim().split(/\s+/).filter(Boolean).length
            : 0;
        if (moveCount > MAX_FENS_PER_REQUEST) {
          sendJson(req, res, 400, { error: `Game exceeds max ply limit (${MAX_FENS_PER_REQUEST}).` });
          return;
        }
        const safeSettings: Partial<ReviewSettings> | undefined = body.settings
          ? {
              ...body.settings,
              depth: parseBoundedInt(body.settings.depth, 18, 8, 26, 'settings.depth'),
            }
          : undefined;
        const t0 = Date.now();
        const report = await analyzeGame(body.game, pool, safeSettings);
        sendJson(req, res, 200, { report, elapsedMs: Date.now() - t0 });
        return;
      }

      sendJson(req, res, 404, { error: 'Not found' });
    } catch (err) {
      if (err instanceof PayloadTooLargeError) {
        res.setHeader('Connection', 'close');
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
      new Promise<void>((resolve, reject) => {
        server.once('error', reject);
        server.listen(port, host, () => {
          server.off('error', reject);
          console.log(
            `[pc-daemon] Stockfish Turbo bridge listening on http://${host}:${port} (${pool.workerCount} workers x ${pool.threadsPerWorker} threads)`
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
