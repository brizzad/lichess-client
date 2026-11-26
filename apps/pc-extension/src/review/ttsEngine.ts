/**
 * Optional, zero-dependency Coach Text-to-Speech (TTS) engine using Web Speech API.
 * Designed for concise Chess.com-style short ('simple') responses so the coach never rambles.
 */

const PIECE_SPOKEN: Record<string, string> = {
  K: 'King',
  Q: 'Queen',
  R: 'Rook',
  B: 'Bishop',
  N: 'Knight',
};

/**
 * Converts chess notation (e.g. "Nxf7+", "O-O", "e8=Q#", "M3") into natural spoken English
 * and trims to a punchy length so speech stays brief and pleasant.
 */
export function formatChessTextForSpeech(raw: string): string {
  if (!raw) return '';
  let text = raw
    // Castling first
    .replace(/\bO-O-O\b/g, 'castles queenside')
    .replace(/\bO-O\b/g, 'castles kingside')
    // Mate notation like +M3 or M2
    .replace(/[+-]?M(\d+)\b/g, 'mate in $1')
    // Piece moves / captures / promotions: e.g. Nxf7+, Qh5#, Nbd7, R1e2, e8=Q+
    .replace(
      /\b([KQRBN])([a-h]?[1-8]?)(x?)([a-h][1-8])(=[QRBN])?([+#])?/g,
      (_m, piece: string, disambig: string, cap: string, sq: string, promo?: string, chk?: string) => {
        const parts = [PIECE_SPOKEN[piece] ?? piece];
        if (disambig) parts.push(disambig);
        if (cap) parts.push('takes');
        parts.push(sq);
        if (promo) {
          const p = promo.slice(1);
          parts.push('promotes to', PIECE_SPOKEN[p] ?? p);
        }
        if (chk === '#') parts.push('checkmate');
        else if (chk === '+') parts.push('check');
        return parts.join(' ');
      }
    )
    // Pawn captures / promotions: e.g. exd5, e8=Q+
    .replace(
      /\b([a-h])x([a-h][1-8])(=[QRBN])?([+#])?/g,
      (_m, file: string, sq: string, promo?: string, chk?: string) => {
        const parts = [file, 'takes', sq];
        if (promo) {
          const p = promo.slice(1);
          parts.push('promotes to', PIECE_SPOKEN[p] ?? p);
        }
        if (chk === '#') parts.push('checkmate');
        else if (chk === '+') parts.push('check');
        return parts.join(' ');
      }
    )
    // Remove move-number prefixes like "14..." or "14."
    .replace(/\b\d+\.{1,3}\s*/g, '')
    // Clean punctuation/symbols that sound awkward when read aloud
    .replace(/[—–]/g, ', ')
    .replace(/[·•]/g, ', ')
    .replace(/\s+/g, ' ')
    .trim();

  // Keep speech snappy — never ramble past 2 sentences / ~220 chars
  if (text.length > 220) {
    const cut = text.slice(0, 220);
    const lastPeriod = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('! '), cut.lastIndexOf('? '));
    text = lastPeriod > 60 ? cut.slice(0, lastPeriod + 1) : cut.trim();
  }
  return text;
}

export function isTtsSupported(): boolean {
  return (
    typeof window !== 'undefined' &&
    'speechSynthesis' in window &&
    typeof window.SpeechSynthesisUtterance !== 'undefined'
  );
}

let cachedVoice: SpeechSynthesisVoice | null = null;

function pickCoachVoice(): SpeechSynthesisVoice | null {
  if (!isTtsSupported()) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return cachedVoice;

  const preferred =
    voices.find((v) => /en[-_](US|GB)/i.test(v.lang) && /natural|google|samantha|daniel|aria|guy/i.test(v.name)) ||
    voices.find((v) => /en[-_]US/i.test(v.lang)) ||
    voices.find((v) => /^en/i.test(v.lang)) ||
    voices[0];

  cachedVoice = preferred ?? null;
  return cachedVoice;
}

export function stopCoachSpeech(): void {
  if (!isTtsSupported()) return;
  try {
    window.speechSynthesis.cancel();
  } catch {
    // ignore speech errors
  }
}

export function speakCoachText(
  rawText: string,
  onSpeakingChange?: (speaking: boolean) => void
): void {
  if (!isTtsSupported()) return;
  const spoken = formatChessTextForSpeech(rawText);
  if (!spoken) return;

  try {
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(spoken);
    const voice = pickCoachVoice();
    if (voice) utter.voice = voice;
    utter.lang = voice?.lang || 'en-US';
    utter.rate = 1.04;
    utter.pitch = 1.0;
    utter.volume = 0.95;

    utter.onstart = () => onSpeakingChange?.(true);
    utter.onend = () => onSpeakingChange?.(false);
    utter.onerror = () => onSpeakingChange?.(false);

    window.speechSynthesis.speak(utter);
  } catch {
    onSpeakingChange?.(false);
  }
}
