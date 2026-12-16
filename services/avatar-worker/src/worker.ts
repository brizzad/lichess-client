/**
 * Cloudflare entry point. Only the fetch handler and Durable Object classes may be exported
 * here: the runtime treats every named export as an entrypoint. index.ts keeps its helper
 * exports for tests.
 */
import { handleRequest } from './index.js';
import { VoiceRoom } from './voice.js';

export { VoiceRoom };

export default {
  fetch: handleRequest,
};
