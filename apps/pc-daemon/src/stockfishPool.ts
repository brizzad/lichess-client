import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import os from 'node:os';
import {
  parseUciInfoLine,
  sanitizeFenForUci,
  type EngineLine,
  type PositionEval,
  type PositionEvaluator,
} from '@lichessreview/review-core';

export { parseUciInfoLine };

interface PendingJob {
  fen: string;
  depth: number;
  multiPv: number;
  resolve: (val: PositionEval) => void;
  reject: (err: Error) => void;
}

class StockfishWorker {
  private proc: ChildProcessWithoutNullStreams;
  private buffer = '';
  private ready = false;
  private busy = false;
  private dead = false;
  private currentJob: PendingJob | null = null;
  private linesByMultiPv = new Map<number, EngineLine>();
  private onIdle: () => void;
  private onDead: (err: Error) => void;

  constructor(
    binary: string,
    threads: number,
    hashMb: number,
    onIdle: () => void,
    onDead: (err: Error) => void
  ) {
    this.onIdle = onIdle;
    this.onDead = onDead;
    this.proc = spawn(binary, [], { stdio: 'pipe' });

    const failWorker = (err: Error) => {
      if (this.dead) return;
      this.dead = true;
      this.ready = false;
      this.busy = false;
      if (this.currentJob) {
        const job = this.currentJob;
        this.currentJob = null;
        job.reject(err);
      }
      this.onDead(err);
    };

    this.proc.on('error', (err) => {
      failWorker(new Error(`Failed to start Stockfish binary "${binary}": ${err.message}`));
    });
    this.proc.stdin.on('error', () => {
      // ignore EPIPE when worker exits
    });

    this.proc.stdout.setEncoding('utf8');
    this.proc.stdout.on('data', (chunk: string) => this.handleData(chunk));
    this.proc.stderr.setEncoding('utf8');
    this.proc.on('exit', (code) => {
      failWorker(new Error(`Stockfish exited unexpectedly with code ${code}`));
    });

    this.send('uci');
    this.send(`setoption name Threads value ${threads}`);
    this.send(`setoption name Hash value ${hashMb}`);
    this.send('setoption name MultiPV value 2');
    this.send('isready');
  }

  public isAlive(): boolean {
    return !this.dead;
  }

  public isAvailable(): boolean {
    return !this.dead && this.ready && !this.busy;
  }

  public runJob(job: PendingJob): void {
    this.busy = true;
    this.currentJob = job;
    this.linesByMultiPv.clear();
    this.send(`setoption name MultiPV value ${job.multiPv}`);
    this.send(`position fen ${job.fen}`);
    this.send(`go depth ${job.depth}`);
  }

  public destroy(): void {
    this.dead = true;
    this.ready = false;
    try {
      this.send('quit');
      this.proc.kill();
    } catch {
      // ignore
    }
  }

  private send(cmd: string): void {
    if (!this.proc.killed) {
      this.proc.stdin.write(`${cmd}\n`);
    }
  }

  private handleData(chunk: string): void {
    this.buffer += chunk;
    let idx = this.buffer.indexOf('\n');
    while (idx !== -1) {
      const line = this.buffer.slice(0, idx).trim();
      this.buffer = this.buffer.slice(idx + 1);
      if (line) this.handleLine(line);
      idx = this.buffer.indexOf('\n');
    }
  }

  private handleLine(line: string): void {
    if (line === 'readyok') {
      this.ready = true;
      this.onIdle();
      return;
    }

    if (!this.currentJob) return;

    if (
      line.startsWith('info ') &&
      line.includes(' score ') &&
      !line.includes(' upperbound') &&
      !line.includes(' lowerbound') &&
      (line.includes(' pv ') || line.includes(' score mate 0'))
    ) {
      const parsed = parseUciInfoLine(line, this.currentJob.fen);
      if (parsed) {
        this.linesByMultiPv.set(parsed.multipv, parsed);
      }
      return;
    }

    if (line.startsWith('bestmove ')) {
      const job = this.currentJob;
      this.currentJob = null;
      this.busy = false;

      const sortedLines = Array.from(this.linesByMultiPv.values()).sort(
        (a, b) => a.multipv - b.multipv
      );

      if (sortedLines.length === 0) {
        const bestToken = line.split(/\s+/)[1];
        sortedLines.push({
          multipv: 1,
          depth: 0,
          scoreCp: 0,
          pv: bestToken && bestToken !== '(none)' ? [bestToken] : [],
        });
      }

      job.resolve({
        fen: job.fen,
        depth: sortedLines[0]?.depth ?? job.depth,
        lines: sortedLines,
        source: 'local-daemon',
      });

      this.onIdle();
    }
  }
}

export class StockfishPool implements PositionEvaluator {
  public readonly binary: string;
  public readonly workerCount: number;
  public readonly threadsPerWorker: number;
  private workers: StockfishWorker[] = [];
  private queue: PendingJob[] = [];
  private lastWorkerError: Error | null = null;

  constructor(options?: { binary?: string; workers?: number; threadsPerWorker?: number; hashMb?: number }) {
    const cpus = Math.max(2, os.cpus().length);
    this.binary = options?.binary ?? process.env.STOCKFISH_PATH ?? 'stockfish';
    this.workerCount = options?.workers ?? Math.max(1, Math.min(4, Math.floor(cpus / 2)));
    this.threadsPerWorker = options?.threadsPerWorker ?? Math.max(1, Math.floor(cpus / this.workerCount));
    const hashMb = options?.hashMb ?? 64;

    for (let i = 0; i < this.workerCount; i++) {
      this.workers.push(
        new StockfishWorker(
          this.binary,
          this.threadsPerWorker,
          hashMb,
          () => this.dispatch(),
          (err) => this.handleWorkerDead(err)
        )
      );
    }
  }

  private handleWorkerDead(err: Error): void {
    this.lastWorkerError = err;
    this.dispatch();
  }

  private dispatch(): void {
    const hasAliveWorker = this.workers.some((w) => w.isAlive());
    if (!hasAliveWorker) {
      const err =
        this.lastWorkerError ?? new Error(`No live Stockfish workers available (binary="${this.binary}").`);
      while (this.queue.length > 0) {
        this.queue.shift()!.reject(err);
      }
      return;
    }

    while (this.queue.length > 0) {
      const worker = this.workers.find((w) => w.isAvailable());
      if (!worker) break;
      const job = this.queue.shift()!;
      worker.runJob(job);
    }
  }

  public evaluateFen(fen: string, depth = 18, multiPv = 2): Promise<PositionEval> {
    let safeFen: string;
    try {
      safeFen = sanitizeFenForUci(fen);
    } catch (err) {
      return Promise.reject(err instanceof Error ? err : new Error(String(err)));
    }
    return new Promise((resolve, reject) => {
      this.queue.push({ fen: safeFen, depth, multiPv, resolve, reject });
      this.dispatch();
    });
  }

  public async evaluatePositions(
    fens: string[],
    options: { depth: number; multiPv: number },
    onProgress?: (completed: number, total: number) => void
  ): Promise<PositionEval[]> {
    let completed = 0;
    const total = fens.length;
    const results = await Promise.all(
      fens.map(async (fen) => {
        const res = await this.evaluateFen(fen, options.depth, options.multiPv);
        completed++;
        onProgress?.(completed, total);
        return res;
      })
    );
    return results;
  }

  public shutdown(): void {
    const err = new Error('Stockfish pool shut down.');
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(err);
    }
    for (const w of this.workers) {
      w.destroy();
    }
    this.workers = [];
  }
}
