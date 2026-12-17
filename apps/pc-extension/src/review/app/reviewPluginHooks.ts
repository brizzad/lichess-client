import {
  buildEasyPluginApiRuntimeScript,
  buildVisualCoachArrows,
  type GameReviewReport,
  type MoveReview,
} from '@lichessreview/review-core';
import { formatEvalBarText } from './reviewFormat';

// Glue between built-in Game Review and plugins that modify it through the Easy Scripting API
// (`window.__lichessClientReviewHooks`).

export interface PluginPanelSection {
  id: string;
  title: string;
  lines: string[];
  accentColor?: string;
}

/**
 * Bootstraps the Easy Scripting API + OutpostSDK runtime inside Game Review and registers the
 * callback plugins use to tell the review that their hooks changed.
 */
export function bootstrapReviewPluginRuntime(notifyChanged: () => void): void {
  try {
    const w = window as unknown as {
      __lichessClientEasyApiReady?: boolean;
      __lichessClientReviewHooks?: {
        modifiers: Map<string, Record<string, (...args: unknown[]) => unknown>>;
        moveListeners: Map<string, Array<(ctx: unknown) => void>>;
        loadListeners: Map<string, Array<(ctx: unknown) => void>>;
        customArrows: Map<string, Array<{ orig: string; dest?: string; brush?: string }>>;
        notifyChanged: (() => void) | null;
      };
    };
    if (!w.__lichessClientEasyApiReady) {
      // Initialize runtime once for ReviewApp context
      new Function(buildEasyPluginApiRuntimeScript())();
    }
    w.__lichessClientReviewHooks = w.__lichessClientReviewHooks || {
      modifiers: new Map(),
      moveListeners: new Map(),
      loadListeners: new Map(),
      customArrows: new Map(),
      notifyChanged: null,
    };
    w.__lichessClientReviewHooks.notifyChanged = notifyChanged;
  } catch {
    // ignore runtime bootstrap errors
  }
}

/** Appends the custom arrows registered by plugins for the current move to `shapes`. */
export function appendPluginBoardArrows(
  shapes: Array<{ orig: never; dest?: never; brush: string }>,
  currentMove: MoveReview
): void {
  const reg = (
    window as unknown as {
      __lichessClientReviewHooks?: {
        modifiers: Map<string, { addBoardArrows?: (ctx: unknown) => Array<{ orig: string; dest?: string; brush?: string }> }>;
        customArrows: Map<string, Array<{ orig: string; dest?: string; brush?: string }>>;
      };
    }
  ).__lichessClientReviewHooks;
  if (reg) {
    const hookCtx = {
      ply: currentMove.ply,
      moveNumber: currentMove.moveNumber,
      color: currentMove.color,
      san: currentMove.san,
      uci: currentMove.uci,
      classification: currentMove.classificationEffective,
      bestMoveSan: currentMove.bestMoveSan,
      bestMoveUci: currentMove.bestMoveUci,
      headline: currentMove.coachHeadline,
      explanation: currentMove.coachExplanation,
      evalText: formatEvalBarText(currentMove),
      fenBefore: currentMove.fenBefore,
      fenAfter: currentMove.fenAfter,
    };
    for (const mod of reg.modifiers.values()) {
      if (typeof mod?.addBoardArrows === 'function') {
        try {
          const extra = mod.addBoardArrows(hookCtx);
          if (Array.isArray(extra)) {
            for (const a of extra) {
              if (a?.orig) {
                shapes.push({
                  orig: a.orig as never,
                  ...(a.dest ? { dest: a.dest as never } : {}),
                  brush: a.brush || 'blue',
                });
              }
            }
          }
        } catch {
          // ignore plugin hook error
        }
      }
    }
    for (const list of reg.customArrows.values()) {
      for (const a of list) {
        if (a?.orig) {
          shapes.push({
            orig: a.orig as never,
            ...(a.dest ? { dest: a.dest as never } : {}),
            brush: a.brush || 'blue',
          });
        }
      }
    }
  }
}

/** Fires plugin onReviewLoaded listeners for a freshly loaded report. */
export function dispatchReviewLoaded(report: GameReviewReport): void {
  const reg = (
    window as unknown as {
      __lichessClientReviewHooks?: {
        loadListeners: Map<string, Array<(ctx: unknown) => void>>;
      };
    }
  ).__lichessClientReviewHooks;
  if (!reg) return;
  const payload = {
    gameId: report.gameId,
    white: report.white.name,
    black: report.black.name,
    accuracyWhite: report.summaryWhite.accuracy,
    accuracyBlack: report.summaryBlack.accuracy,
    moveCount: report.moves.length,
    speed: report.speed,
  };
  for (const listeners of reg.loadListeners.values()) {
    for (const fn of listeners) {
      try {
        fn(payload);
      } catch {
        // ignore plugin listener error
      }
    }
  }
}

/** Computes active visual coach arrows & plugin Coach overrides + custom panel sections for a move. */
export function computeCoachOverrides(
  currentMove: MoveReview | undefined,
  showBestArrow: boolean,
  effectiveShowThreatArrows: boolean
) {
  if (!currentMove) {
    return {
      effectiveCoachHeadline: '',
      effectiveCoachExplanation: '',
      pluginPanelSections: [] as Array<{ id: string; title: string; lines: string[]; accentColor?: string }>,
      activeVisualArrows: [] as ReturnType<typeof buildVisualCoachArrows>,
    };
  }

  const moveIsImprovable =
    currentMove.classificationEffective === 'inaccuracy' ||
    currentMove.classificationEffective === 'mistake' ||
    currentMove.classificationEffective === 'miss' ||
    currentMove.classificationEffective === 'blunder';

  const arrows = buildVisualCoachArrows(currentMove, {
    showBest: showBestArrow,
    showWhy: showBestArrow,
    showThreats: effectiveShowThreatArrows || moveIsImprovable,
  });

  let headline = currentMove.coachHeadline;
  let explanation = currentMove.coachExplanation;
  const sections: Array<{ id: string; title: string; lines: string[]; accentColor?: string }> = [];

  const reg = (
    window as unknown as {
      __lichessClientReviewHooks?: {
        modifiers: Map<
          string,
          {
            modifyCoachNote?: (ctx: unknown) => { headline?: string; explanation?: string } | void;
            addPanelSection?: (ctx: unknown) => { title: string; lines: string[]; accentColor?: string } | null | void;
          }
        >;
        moveListeners: Map<string, Array<(ctx: unknown) => void>>;
      };
    }
  ).__lichessClientReviewHooks;

  if (reg) {
    const hookCtx = {
      ply: currentMove.ply,
      moveNumber: currentMove.moveNumber,
      color: currentMove.color,
      san: currentMove.san,
      uci: currentMove.uci,
      classification: currentMove.classificationEffective,
      bestMoveSan: currentMove.bestMoveSan,
      bestMoveUci: currentMove.bestMoveUci,
      headline,
      explanation,
      evalText: formatEvalBarText(currentMove),
      fenBefore: currentMove.fenBefore,
      fenAfter: currentMove.fenAfter,
    };
    for (const [pluginId, mod] of reg.modifiers.entries()) {
      if (typeof mod?.modifyCoachNote === 'function') {
        try {
          const res = mod.modifyCoachNote({ ...hookCtx, headline, explanation });
          if (res && typeof res.headline === 'string') headline = res.headline;
          if (res && typeof res.explanation === 'string') explanation = res.explanation;
        } catch {
          // ignore plugin error
        }
      }
      if (typeof mod?.addPanelSection === 'function') {
        try {
          const sec = mod.addPanelSection({ ...hookCtx, headline, explanation });
          if (sec && typeof sec.title === 'string' && Array.isArray(sec.lines)) {
            sections.push({
              id: pluginId,
              title: sec.title,
              lines: sec.lines.map((l) => String(l)),
              accentColor: sec.accentColor,
            });
          }
        } catch {
          // ignore plugin error
        }
      }
    }
  }

  return {
    effectiveCoachHeadline: headline,
    effectiveCoachExplanation: explanation,
    pluginPanelSections: sections,
    activeVisualArrows: arrows,
  };
}

/** Dispatches plugin move listeners for the current move. */
export function dispatchMoveListeners(
  currentMove: MoveReview,
  effectiveCoachHeadline: string,
  effectiveCoachExplanation: string
): void {
  const reg = (
    window as unknown as {
      __lichessClientReviewHooks?: {
        moveListeners: Map<string, Array<(ctx: unknown) => void>>;
      };
    }
  ).__lichessClientReviewHooks;
  if (!reg) return;
  const hookCtx = {
    ply: currentMove.ply,
    moveNumber: currentMove.moveNumber,
    color: currentMove.color,
    san: currentMove.san,
    uci: currentMove.uci,
    fenBefore: currentMove.fenBefore,
    fenAfter: currentMove.fenAfter,
    bestMoveSan: currentMove.bestMoveSan,
    bestMoveUci: currentMove.bestMoveUci,
    classification: currentMove.classificationEffective,
    epLoss: currentMove.epLoss,
    motifs: currentMove.motifs,
    headline: effectiveCoachHeadline,
    explanation: effectiveCoachExplanation,
  };
  for (const listeners of reg.moveListeners.values()) {
    for (const fn of listeners) {
      try {
        fn(hookCtx);
      } catch {
        // ignore plugin listener error
      }
    }
  }
}
