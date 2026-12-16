import { ipcRenderer } from 'electron';

/**
 * Runs in the lichess.org preload. Reads the user's Lichess background setting
 * (`<body data-theme="light|dark|system|transp …">`) and reports it to the main process so
 * Outpost's own pages can match it. Re-reports when the user changes it in the Lichess menu.
 */
type LichessBg = 'light' | 'dark' | 'system';

function readBg(): LichessBg | null {
  const data = document.body?.dataset?.theme ?? '';
  if (data.includes('light')) return 'light';
  if (data.includes('dark')) return 'dark';
  if (data.includes('system')) return 'system';
  return null;
}

export function initLichessBgReporter(): void {
  if (window.location.origin !== 'https://lichess.org') return;
  let last: LichessBg | null = null;
  const report = () => {
    const bg = readBg();
    if (!bg || bg === last) return;
    last = bg;
    ipcRenderer.send('lichess-bg', bg);
  };
  const start = () => {
    report();
    if (document.body) {
      new MutationObserver(report).observe(document.body, { attributes: true, attributeFilter: ['data-theme'] });
    }
  };
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start, { once: true });
  else start();
}
