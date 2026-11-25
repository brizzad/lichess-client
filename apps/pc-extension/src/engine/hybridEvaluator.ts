import type { PositionEval, PositionEvaluator } from '@lichessreview/review-core';
import { WasmStockfishPool } from './wasmStockfishPool';

export interface EngineStatus {
  mode: 'wasm-builtin';
  label: string;
  workers: number;
}

export async function getEngineStatus(): Promise<EngineStatus> {
  const hw = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 4 : 4;
  const workers = Math.min(4, Math.max(2, Math.floor(hw / 2)));
  return {
    mode: 'wasm-builtin',
    label: `Stockfish 19 Built-in (${workers} workers)`,
    workers,
  };
}

/**
 * 100% Standalone Browser Extension Evaluator.
 * Runs real Stockfish 19 NNUE WASM in parallel Web Workers directly inside the extension —
 * zero terminal commands, zero external daemon, zero setup.
 */
export class StandaloneEvaluator implements PositionEvaluator {
  private pool: WasmStockfishPool | null = null;

  public async evaluatePositions(
    fens: string[],
    options: { depth: number; multiPv: number },
    onProgress?: (completed: number, total: number) => void
  ): Promise<PositionEval[]> {
    if (!this.pool) {
      this.pool = new WasmStockfishPool();
    }
    return this.pool.evaluatePositions(fens, options, onProgress);
  }

  public shutdown(): void {
    this.pool?.shutdown();
    this.pool = null;
  }
}
