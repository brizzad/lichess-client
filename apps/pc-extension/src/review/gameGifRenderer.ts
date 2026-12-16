import { GIFEncoder, applyPalette, quantize } from 'gifenc';
import cburnettCss from 'chessground/assets/chessground.cburnett.css?raw';
import type { GifFrame, MoveClassification } from '@lichessreview/review-core';

export interface GifPlayers {
  top: { name: string; rating?: number };
  bottom: { name: string; rating?: number };
}

export interface RenderGifOptions {
  frames: GifFrame[];
  orientation: 'white' | 'black';
  players: GifPlayers;
  boardSize: number;
  watermark: string;
  classColors: Record<MoveClassification, { color: string; textColor?: string }>;
  onProgress?: (fraction: number) => void;
}

const LIGHT = '#f0d9b5';
const DARK = '#b58863';
const LAST_MOVE = 'rgba(155, 199, 0, 0.41)';
const PULSE_BLUE = '42, 169, 255';
const BG = '#262421';
const TEXT = '#e8e6e3';
const MUTED = '#a3a09c';

type PieceKey = `${'w' | 'b'}${'p' | 'n' | 'b' | 'r' | 'q' | 'k'}`;

const ROLE_LETTER: Record<string, string> = { pawn: 'p', knight: 'n', bishop: 'b', rook: 'r', queen: 'q', king: 'k' };

let pieceImagesPromise: Promise<Map<PieceKey, HTMLImageElement>> | null = null;

/** The cburnett set Lichess uses, read from the stylesheet the review board already ships. */
function loadPieceImages(): Promise<Map<PieceKey, HTMLImageElement>> {
  if (pieceImagesPromise) return pieceImagesPromise;
  pieceImagesPromise = (async () => {
    const map = new Map<PieceKey, HTMLImageElement>();
    const re = /piece\.(pawn|knight|bishop|rook|queen|king)\.(white|black)\s*\{\s*background-image:\s*url\('([^']+)'\)/g;
    const loads: Promise<void>[] = [];
    let m: RegExpExecArray | null;
    while ((m = re.exec(cburnettCss))) {
      const key = `${m[2] === 'white' ? 'w' : 'b'}${ROLE_LETTER[m[1]]}` as PieceKey;
      const img = new Image();
      img.src = m[3];
      map.set(key, img);
      loads.push(img.decode().catch(() => undefined));
    }
    await Promise.all(loads);
    return map;
  })();
  return pieceImagesPromise;
}

function parsePlacement(fen: string): Array<{ square: string; piece: PieceKey }> {
  const out: Array<{ square: string; piece: PieceKey }> = [];
  const rows = (fen.split(' ')[0] ?? '').split('/');
  rows.forEach((row, r) => {
    let file = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        file += Number(ch);
        continue;
      }
      const color = ch === ch.toUpperCase() ? 'w' : 'b';
      out.push({ square: `${'abcdefgh'[file]}${8 - r}`, piece: `${color}${ch.toLowerCase()}` as PieceKey });
      file++;
    }
  });
  return out;
}

function squareXY(square: string, orientation: 'white' | 'black', sq: number): { x: number; y: number } {
  const file = square.charCodeAt(0) - 97;
  const rank = Number(square[1]) - 1;
  const col = orientation === 'white' ? file : 7 - file;
  const row = orientation === 'white' ? 7 - rank : rank;
  return { x: col * sq, y: row * sq };
}

function drawStar(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number): void {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const rad = i % 2 === 0 ? r : r * 0.45;
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    ctx.lineTo(cx + Math.cos(a) * rad, cy + Math.sin(a) * rad);
  }
  ctx.closePath();
  ctx.fill();
}

function drawBadge(
  ctx: CanvasRenderingContext2D,
  cls: MoveClassification,
  cx: number,
  cy: number,
  r: number,
  colors: { color: string; textColor?: string }
): void {
  ctx.save();
  ctx.shadowColor = 'rgba(0,0,0,0.45)';
  ctx.shadowBlur = r * 0.4;
  ctx.fillStyle = colors.color;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.shadowBlur = 0;
  ctx.lineWidth = Math.max(1, r * 0.14);
  ctx.strokeStyle = '#ffffff';
  ctx.stroke();
  const ink = colors.textColor ?? '#ffffff';
  ctx.fillStyle = ink;
  ctx.strokeStyle = ink;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.lineWidth = r * 0.26;
  switch (cls) {
    case 'best':
      drawStar(ctx, cx, cy + r * 0.04, r * 0.62);
      break;
    case 'excellent':
    case 'solid_missed_line':
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.45, cy + r * 0.02);
      ctx.lineTo(cx - r * 0.12, cy + r * 0.35);
      ctx.lineTo(cx + r * 0.48, cy - r * 0.32);
      ctx.stroke();
      break;
    case 'miss':
      ctx.beginPath();
      ctx.moveTo(cx - r * 0.36, cy - r * 0.36);
      ctx.lineTo(cx + r * 0.36, cy + r * 0.36);
      ctx.moveTo(cx + r * 0.36, cy - r * 0.36);
      ctx.lineTo(cx - r * 0.36, cy + r * 0.36);
      ctx.stroke();
      break;
    case 'book':
      ctx.lineWidth = r * 0.14;
      ctx.strokeRect(cx - r * 0.5, cy - r * 0.38, r * 0.48, r * 0.76);
      ctx.strokeRect(cx + r * 0.02, cy - r * 0.38, r * 0.48, r * 0.76);
      break;
    default: {
      const glyph: Partial<Record<MoveClassification, string>> = {
        brilliant: '!!',
        great: '!',
        good: '•',
        forced: '→',
        inaccuracy: '?!',
        mistake: '?',
        blunder: '??',
      };
      const text = glyph[cls] ?? '';
      ctx.font = `700 ${Math.round(r * (text.length > 1 ? 1.0 : 1.25))}px system-ui, -apple-system, "Segoe UI", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(text, cx, cy + r * 0.06);
    }
  }
  ctx.restore();
}

function drawPlayerBar(
  ctx: CanvasRenderingContext2D,
  player: { name: string; rating?: number },
  y: number,
  width: number,
  height: number
): void {
  ctx.fillStyle = BG;
  ctx.fillRect(0, y, width, height);
  const pad = height * 0.35;
  ctx.font = `600 ${Math.round(height * 0.46)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = TEXT;
  const name = player.name.length > 28 ? `${player.name.slice(0, 27)}…` : player.name;
  ctx.fillText(name, pad, y + height / 2);
  if (player.rating) {
    const w = ctx.measureText(name).width;
    ctx.fillStyle = MUTED;
    ctx.font = `400 ${Math.round(height * 0.42)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.fillText(`(${player.rating})`, pad + w + height * 0.25, y + height / 2);
  }
}

function drawFrame(
  ctx: CanvasRenderingContext2D,
  frame: GifFrame,
  pieces: Map<PieceKey, HTMLImageElement>,
  opts: RenderGifOptions,
  layout: { bar: number; footer: number }
): void {
  const S = opts.boardSize;
  const sq = S / 8;
  const width = S;
  const boardY = layout.bar;

  drawPlayerBar(ctx, opts.players.top, 0, width, layout.bar);

  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      ctx.fillStyle = (r + c) % 2 === 0 ? LIGHT : DARK;
      ctx.fillRect(c * sq, boardY + r * sq, sq, sq);
    }
  }

  if (frame.lastMove) {
    ctx.fillStyle = LAST_MOVE;
    for (const s of frame.lastMove) {
      const p = squareXY(s, opts.orientation, sq);
      ctx.fillRect(p.x, boardY + p.y, sq, sq);
    }
  }

  // Blue Brilliant pulse: the square glows, then a ring expands and fades.
  if (frame.pulse !== undefined && frame.badge) {
    const p = squareXY(frame.badge.square, opts.orientation, sq);
    const cx = p.x + sq / 2;
    const cy = boardY + p.y + sq / 2;
    const t = frame.pulse;
    ctx.fillStyle = `rgba(${PULSE_BLUE}, ${0.5 * (1 - t)})`;
    ctx.fillRect(p.x, boardY + p.y, sq, sq);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, boardY, S, S);
    ctx.clip();
    ctx.lineWidth = sq * 0.12 * (1 - t) + 1;
    ctx.strokeStyle = `rgba(${PULSE_BLUE}, ${0.95 * (1 - t)})`;
    ctx.beginPath();
    ctx.arc(cx, cy, sq * (0.45 + 0.75 * t), 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  for (const { square, piece } of parsePlacement(frame.fen)) {
    const img = pieces.get(piece);
    if (!img) continue;
    const p = squareXY(square, opts.orientation, sq);
    ctx.drawImage(img, p.x, boardY + p.y, sq, sq);
  }

  if (frame.badge) {
    const p = squareXY(frame.badge.square, opts.orientation, sq);
    const r = sq * 0.2;
    const cx = Math.min(p.x + sq - r * 0.7, S - r - 1);
    const cy = Math.max(boardY + p.y + r * 0.7, boardY + r + 1);
    drawBadge(ctx, frame.badge.cls, cx, cy, r, opts.classColors[frame.badge.cls]);
  }

  drawPlayerBar(ctx, opts.players.bottom, boardY + S, width, layout.bar);

  // Footer: move caption on the left, watermark on the right.
  const fy = boardY + S + layout.bar;
  ctx.fillStyle = '#1a1917';
  ctx.fillRect(0, fy, width, layout.footer);
  ctx.textBaseline = 'middle';
  const pad = layout.footer * 0.35;
  if (frame.caption) {
    ctx.fillStyle = frame.badge ? opts.classColors[frame.badge.cls].color : TEXT;
    ctx.font = `700 ${Math.round(layout.footer * 0.42)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
    ctx.textAlign = 'left';
    ctx.fillText(frame.caption, pad, fy + layout.footer / 2);
  }
  ctx.fillStyle = MUTED;
  ctx.font = `500 ${Math.round(layout.footer * 0.34)}px system-ui, -apple-system, "Segoe UI", sans-serif`;
  ctx.textAlign = 'right';
  ctx.fillText(opts.watermark, width - pad, fy + layout.footer / 2);
}

const yieldToUi = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** Draws every frame and encodes an animated GIF. */
export async function renderGameGif(opts: RenderGifOptions): Promise<Blob> {
  if (opts.frames.length === 0) throw new Error('No moves to draw.');
  const pieces = await loadPieceImages();
  const S = Math.round(opts.boardSize / 8) * 8;
  const layout = { bar: Math.round(S * 0.075), footer: Math.round(S * 0.085) };
  const width = S;
  const height = layout.bar * 2 + S + layout.footer;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) throw new Error('Canvas is not available.');
  const renderOpts = { ...opts, boardSize: S };

  // One palette for the whole GIF, built from a few representative frames, so colors don't flicker.
  const samples = [opts.frames[0], opts.frames.find((f) => f.pulse !== undefined && f.pulse < 0.4), opts.frames[opts.frames.length - 1]]
    .filter((f): f is GifFrame => Boolean(f));
  const sampleData = new Uint8ClampedArray(width * height * 4 * samples.length);
  samples.forEach((frame, i) => {
    drawFrame(ctx, frame, pieces, renderOpts, layout);
    sampleData.set(ctx.getImageData(0, 0, width, height).data, i * width * height * 4);
  });
  const palette = quantize(sampleData, 256);

  const gif = GIFEncoder();
  for (let i = 0; i < opts.frames.length; i++) {
    const frame = opts.frames[i];
    drawFrame(ctx, frame, pieces, renderOpts, layout);
    const { data } = ctx.getImageData(0, 0, width, height);
    const index = applyPalette(data, palette);
    gif.writeFrame(index, width, height, i === 0 ? { palette, delay: frame.delayMs, repeat: 0 } : { delay: frame.delayMs });
    opts.onProgress?.((i + 1) / opts.frames.length);
    if (i % 4 === 3) await yieldToUi();
  }
  gif.finish();
  return new Blob([new Uint8Array(gif.bytes())], { type: 'image/gif' });
}

/** Saves or shares a file. Android has no downloads in its web view, so it uses the share sheet. */
export async function deliverFile(blob: Blob, fileName: string, mode: 'download' | 'share'): Promise<void> {
  const android = (window as unknown as { LichessClientPluginsAndroid?: { shareFile?: (b64: string, mime: string, name: string) => void } })
    .LichessClientPluginsAndroid;
  if (android?.shareFile) {
    const buf = new Uint8Array(await blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < buf.length; i += 0x8000) {
      binary += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    }
    android.shareFile(btoa(binary), blob.type, fileName);
    return;
  }
  if (mode === 'share') {
    const file = new File([blob], fileName, { type: blob.type });
    const nav = navigator as Partial<Pick<Navigator, 'share' | 'canShare'>>;
    if (nav.share && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file] });
      return;
    }
  }
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

export function canShareFiles(): boolean {
  const android = (window as unknown as { LichessClientPluginsAndroid?: { shareFile?: unknown } }).LichessClientPluginsAndroid;
  if (android?.shareFile) return true;
  const nav = navigator as Partial<Pick<Navigator, 'share' | 'canShare'>>;
  try {
    return Boolean(nav.share && nav.canShare?.({ files: [new File([new Uint8Array(1)], 'x.gif', { type: 'image/gif' })] }));
  } catch {
    return false;
  }
}

export function isAndroidApp(): boolean {
  return Boolean((window as unknown as { LichessClientPluginsAndroid?: unknown }).LichessClientPluginsAndroid);
}
