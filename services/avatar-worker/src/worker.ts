/**
 * Cloudflare entry point. Only the fetch handler and Durable Object classes may be exported
 * here: the runtime treats every named export as an entrypoint. index.ts keeps its helper
 * exports for tests.
 */
import { handleRequest } from './index.js';
import { VoiceRoom } from './voice.js';
import { PluginStats } from './pluginStats.js';

export { VoiceRoom, PluginStats };

export default {
  fetch: handleRequest,
};
