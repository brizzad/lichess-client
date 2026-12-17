// Public entry point for the coach. The implementation lives in ./coach/.
export { generateCoachGameReviewSummary, generateGameSummary, type CoachGameSummary } from './coach/gameSummary.js';
export type { CoachInput, CoachOutput } from './coach/noteTypes.js';
export { generateCoachNote } from './coach/coachNote.js';
