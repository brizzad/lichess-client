import {
  parseUciInfoLine,
  sanitizeFenForUci,
  type EngineLine,
  type PositionEval,
  type PositionEvaluator,
} from '@lichessreview/review-core';

interface PendingJob {
  fen: string;
  depth: number;
  multiPv: number;
  resolve: (val: PositionEval) => void;
  reject: (err: Error) => void;
}

class WasmStockfishWorker {
  private worker: Worker;
  private ready = false;
  private busy = false;
  private dead = false;
  private currentMultiPv = 2;
  private currentJob: PendingJob | null = null;
  private linesByMultiPv = new Map<number, EngineLine>();
  private initTimer: ReturnType<typeof setTimeout> | null = null;
  private onIdle: () => void;
  private onDead: (err: Error) => void;

  constructor(workerUrl: string, onIdle: () => void, onDead: (err: Error) => void) {
    this.onIdle = onIdle;
    this.onDead = onDead;
    this.worker = new Worker(workerUrl);

    const failWorker = (reason: string) => {
      if (this.dead) return;
      this.dead = true;
      this.ready = false;
      this.busy = false;
      if (this.initTimer !== null) {
        clearTimeout(this.initTimer);
        this.initTimer = null;
      }
      const workerErr = new Error(reason);
      if (this.currentJob) {
        const job = this.currentJob;
        this.currentJob = null;
        job.reject(workerErr);
      }
      try {
        this.worker.terminate();
      } catch {
        // ignore
      }
      this.onDead(workerErr);
    };

    this.worker.onmessage = (ev: MessageEvent<string>) => {
      const data = typeof ev.data === 'string' ? ev.data : String(ev.data ?? '');
      for (const rawLine of data.split('\n')) {
        const line = rawLine.trim();
        if (line) this.handleLine(line);
      }
    };

    this.worker.onerror = (err) => {
      failWorker(`Stockfish WASM worker error: ${err.message || 'unknown error'}`);
    };

    this.worker.onmessageerror = () => {
      failWorker('Stockfish WASM worker message deserialization error.');
    };

    this.initTimer = setTimeout(() => {
      if (!this.ready && !this.dead) {
        failWorker('Stockfish WASM worker timed out during initialization.');
      }
    }, 15_000);

    this.worker.postMessage('uci');
    this.worker.postMessage('setoption name Hash value 32');
    this.worker.postMessage('setoption name MultiPV value 2');
    this.worker.postMessage('isready');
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
    if (job.multiPv !== this.currentMultiPv) {
      this.currentMultiPv = job.multiPv;
      this.worker.postMessage(`setoption name MultiPV value ${job.multiPv}`);
    }
    this.worker.postMessage(`position fen ${job.fen}`);
    this.worker.postMessage(`go depth ${job.depth}`);
  }

  public destroy(reason?: Error): void {
    this.dead = true;
    this.ready = false;
    this.busy = false;
    if (this.initTimer !== null) {
      clearTimeout(this.initTimer);
      this.initTimer = null;
    }
    if (this.currentJob) {
      const job = this.currentJob;
      this.currentJob = null;
      job.reject(reason ?? new Error('Stockfish WASM worker destroyed.'));
    }
    this.worker.onmessage = null;
    this.worker.onerror = null;
    this.worker.onmessageerror = null;
    try {
      this.worker.postMessage('quit');
      this.worker.terminate();
    } catch {
      // ignore
    }
  }

  private handleLine(line: string): void {
    if (line === 'readyok') {
      if (this.initTimer !== null) {
        clearTimeout(this.initTimer);
        this.initTimer = null;
      }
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
        source: 'wasm',
      });

      this.onIdle();
    }
  }
}

/**
 * Multi-worker Stockfish 19 WASM Pool running 100% locally inside the browser extension.
 * Uses single-threaded `stockfish-19-lite-single.wasm` across multiple Web Workers in parallel
 * so it achieves multi-core speed WITHOUT needing SharedArrayBuffer or any external daemon.
 */
export class WasmStockfishPool implements PositionEvaluator {
  public readonly workerCount: number;
  private workers: WasmStockfishWorker[] = [];
  private queue: PendingJob[] = [];
  private lastWorkerError: Error | null = null;

  constructor(workerCount?: number) {
    const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
    this.workerCount = workerCount ?? Math.min(4, Math.max(2, Math.floor(hw / 2)));

    const workerUrl =
      typeof chrome !== 'undefined' && chrome.runtime?.getURL
        ? chrome.runtime.getURL('engine/stockfish-19-lite-single.js')
        : './engine/stockfish-19-lite-single.js';

    for (let i = 0; i < this.workerCount; i++) {
      this.workers.push(
        new WasmStockfishWorker(
          workerUrl,
          () => this.dispatch(),
          (err) => {
            this.lastWorkerError = err;
            this.dispatch();
          }
        )
      );
    }
  }

  private dispatch(): void {
    const hasAliveWorker = this.workers.some((w) => w.isAlive());
    if (!hasAliveWorker) {
      const err = this.lastWorkerError ?? new Error('No live Stockfish WASM workers available.');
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

  public evaluateFen(fen: string, depth = 14, multiPv = 2): Promise<PositionEval> {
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
    // Cap WASM depth at 15 while respecting lower depths requested by beginner coach bots
    const wasmDepth = Math.min(15, Math.max(1, options.depth));
    let completed = 0;
    const total = fens.length;

    const results = await Promise.all(
      fens.map(async (fen) => {
        const res = await this.evaluateFen(fen, wasmDepth, options.multiPv);
        completed++;
        onProgress?.(completed, total);
        return res;
      })
    );

    return results;
  }

  public shutdown(): void {
    const err = new Error('Stockfish WASM pool shut down.');
    while (this.queue.length > 0) {
      this.queue.shift()!.reject(err);
    }
    for (const w of this.workers) {
      w.destroy(err);
    }
    this.workers = [];
  }
}
