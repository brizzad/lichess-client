/**
 * Places Outpost's "Game Review" button on lichess.org, directly below the board, built from
 * Lichess's own button classes and icon font so it looks native in every Lichess theme.
 *
 * - Analysis / finished-game page: top of `.analyse__underboard` (the area under the board).
 * - Game just finished (round page): top of `.round__underboard`.
 * - Otherwise: inline in the post-game `.follow-up` buttons, if present.
 * Never floats over the page.
 *
 * The Android app has a JavaScript copy of this logic (MainActivity.kt, INJECT_LICHESS_BUTTON_JS);
 * keep them in step.
 */

/** Lichess icon font glyph (lila ui/lib/src/licon.ts: GraduateCap = e018). */
export const GAME_REVIEW_ICON = '';
export const GAME_REVIEW_WRAP_CLASS = 'outpost-review-bar';

const UNDERBOARD_SELECTORS = ['.analyse__underboard', '.round__underboard'];

function createButton(doc: Document, id: string, onClick: () => void): HTMLButtonElement {
  const btn = doc.createElement('button');
  btn.id = id;
  btn.type = 'button';
  btn.className = 'button button-metal text';
  btn.setAttribute('data-icon', GAME_REVIEW_ICON);
  btn.title = 'Open Outpost Game Review for this game';
  btn.textContent = 'Game Review';
  btn.addEventListener('click', (ev) => {
    ev.preventDefault();
    ev.stopPropagation();
    onClick();
  });
  return btn;
}

/**
 * Makes sure the button is in the right place (idempotent; call on every DOM change).
 * Returns the button, or null if there is nowhere suitable on this page yet.
 */
export function mountGameReviewButton(doc: Document, id: string, onClick: () => void): HTMLElement | null {
  const existing = doc.getElementById(id);
  const underboard = UNDERBOARD_SELECTORS.map((s) => doc.querySelector<HTMLElement>(s)).find(Boolean) ?? null;

  if (underboard) {
    const wrap = existing?.parentElement;
    if (existing && wrap?.classList.contains(GAME_REVIEW_WRAP_CLASS) && wrap.parentElement === underboard) {
      if (underboard.firstElementChild !== wrap) underboard.prepend(wrap);
      return existing;
    }
    removeGameReviewButton(doc, id);
    const bar = doc.createElement('div');
    bar.className = GAME_REVIEW_WRAP_CLASS;
    bar.style.cssText = 'display:flex;margin:0 0 1em;';
    const btn = createButton(doc, id, onClick);
    btn.style.cssText = 'flex:1 1 auto;';
    bar.appendChild(btn);
    underboard.prepend(bar);
    return btn;
  }

  const followUp = doc.querySelector<HTMLElement>('.follow-up');
  if (followUp) {
    if (existing && existing.parentElement === followUp) return existing;
    removeGameReviewButton(doc, id);
    const btn = createButton(doc, id, onClick);
    btn.className = 'fbt';
    btn.removeAttribute('data-icon');
    followUp.appendChild(btn);
    return btn;
  }

  removeGameReviewButton(doc, id);
  return null;
}

export function removeGameReviewButton(doc: Document, id: string): void {
  const el = doc.getElementById(id);
  if (!el) return;
  const wrap = el.parentElement;
  if (wrap?.classList.contains(GAME_REVIEW_WRAP_CLASS)) wrap.remove();
  else el.remove();
}
