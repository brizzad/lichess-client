/** Live plugin takedowns: the public revoked list and the staff revoke / unrevoke routes. */

import { appendAuditLog } from './audit.js';
import { jsonResponse } from './http.js';
import { LIVE_REVOKED_KEY } from './keys.js';
import { resolveCaller } from './lichessAuth.js';
import { getPermissionsForRole } from './roles.js';
import type { Env, LivePluginRevocation } from './types.js';

export const PLUGIN_ID_RE = /^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/;

/** GET /v1/plugins/revoked */
export async function handlePublicRevokedRoute(request: Request, env: Env, path: string): Promise<Response | null> {
  // Public live plugin revocations list (merged by Desktop/Extension/Android clients with GitHub revoked.json)
  if (request.method === 'GET' && path === '/v1/plugins/revoked') {
    const list = (await env.AVATARS_KV.get<LivePluginRevocation[]>(LIVE_REVOKED_KEY, 'json')) ?? [];
    return jsonResponse(
      {
        schemaVersion: 1,
        updatedAt: new Date().toISOString(),
        revoked: Array.isArray(list) ? list : [],
      },
      200,
      { 'Cache-Control': 'public, max-age=60' }
    );
  }
  return null;
}

/** POST /v1/staff/plugins/revoke, DELETE /v1/staff/plugins/revoke/:pluginId */
export async function handleStaffPluginRevocationRoutes(request: Request, env: Env, path: string): Promise<Response | null> {
  // POST /v1/staff/plugins/revoke — immediately take down any plugin for all clients (Owner & Moderator)
  if (request.method === 'POST' && path === '/v1/staff/plugins/revoke') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).revokePlugins) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    let body: { id?: unknown; versions?: unknown; reason?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const pluginId = typeof body.id === 'string' ? body.id.trim().toLowerCase() : '';
    if (!PLUGIN_ID_RE.test(pluginId) || pluginId === 'game-review') {
      return jsonResponse({ error: 'Invalid plugin ID (cannot revoke built-in game-review).' }, 400);
    }
    const reason =
      typeof body.reason === 'string' && body.reason.trim()
        ? body.reason.trim().slice(0, 280)
        : 'Removed by Outpost staff.';
    const versions = Array.isArray(body.versions)
      ? body.versions.filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
      : ['*'];

    const existing = (await env.AVATARS_KV.get<LivePluginRevocation[]>(LIVE_REVOKED_KEY, 'json')) ?? [];
    const filtered = (Array.isArray(existing) ? existing : []).filter((r) => r.id !== pluginId);
    const entry: LivePluginRevocation = {
      id: pluginId,
      versions: versions.length > 0 ? versions : ['*'],
      caseId: `staff-${Date.now().toString(36)}`,
      reason,
      revokedAt: new Date().toISOString(),
      by: `${caller.role}:${caller.id}`,
    };
    const next = [entry, ...filtered];
    await env.AVATARS_KV.put(LIVE_REVOKED_KEY, JSON.stringify(next));
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'plugin:revoke',
      target: pluginId,
      detail: reason,
    });
    return jsonResponse({ ok: true, revocation: entry, revoked: next });
  }

  // DELETE /v1/staff/plugins/revoke/:pluginId — lift a live plugin takedown (Owner ONLY)
  const unrevokeMatch = path.match(/^\/v1\/staff\/plugins\/revoke\/([^/]+)$/);
  if (request.method === 'DELETE' && unrevokeMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Unauthorized request.' }, 401);
    if (!getPermissionsForRole(caller.role).unrevokePlugins) {
      return jsonResponse({ error: 'Owner permissions required to lift a plugin takedown.' }, 403);
    }
    const pluginId = decodeURIComponent(unrevokeMatch[1]).trim().toLowerCase();
    const existing = (await env.AVATARS_KV.get<LivePluginRevocation[]>(LIVE_REVOKED_KEY, 'json')) ?? [];
    const next = (Array.isArray(existing) ? existing : []).filter((r) => r.id !== pluginId);
    await env.AVATARS_KV.put(LIVE_REVOKED_KEY, JSON.stringify(next));
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: 'plugin:unrevoke',
      target: pluginId,
    });
    return jsonResponse({ ok: true, id: pluginId, revoked: next });
  }

  return null;
}
