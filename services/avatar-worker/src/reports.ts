/** In-app reporting: submit, list and resolve User Reports and Helper Reports. */

import { appendAuditLog } from './audit.js';
import { jsonResponse, rateLimitedResponse } from './http.js';
import { REPORT_KEY_PREFIX, REPORTS_INDEX_KEY, reportKey } from './keys.js';
import { resolveCaller } from './lichessAuth.js';
import { checkRateLimit } from './rateLimit.js';
import { getPermissionsForRole } from './roles.js';
import type { Env, ModerationReport, ReportCategory, ReportQueue, ReportStatus } from './types.js';

const VALID_REPORT_CATEGORIES = new Set<ReportCategory>(['pfp', 'theme', 'plugin', 'badge', 'voice', 'other']);
const VALID_REPORT_STATUSES = new Set<ReportStatus>(['open', 'resolved', 'dismissed']);
const MAX_REPORTS_STORED = 300;
const MAX_REPORTS_PAGE = 30;

/** POST /v1/reports, GET /v1/reports, PATCH /v1/reports/:id */
export async function handleReportRoutes(request: Request, env: Env, path: string, url: URL): Promise<Response | null> {
  // =========================================================================
  // In-App Reporting System (User Reports & Helper Reports)
  // =========================================================================

  // POST /v1/reports — submit a report (PFPs, themes, plugins, badges — NOT chess cheating)
  if (request.method === 'POST' && path === '/v1/reports') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Sign in with Lichess to submit a report.' }, 401);
    if (caller.role === 'user') {
      const rl = checkRateLimit(`report:${caller.id}`, 5, 15 * 60_000);
      if (!rl.allowed) {
        return rateLimitedResponse(rl.retryAfterSec, 'Too many reports submitted recently. Please wait before submitting another.');
      }
    }
    let body: { category?: unknown; target?: unknown; reason?: unknown; queue?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const category = typeof body.category === 'string' ? (body.category.trim().toLowerCase() as ReportCategory) : 'other';
    if (!VALID_REPORT_CATEGORIES.has(category)) {
      return jsonResponse({ error: 'Invalid report category.' }, 400);
    }
    const target = typeof body.target === 'string' ? body.target.trim().slice(0, 120) : '';
    const reason = typeof body.reason === 'string' ? body.reason.trim().slice(0, 1000) : '';
    if (!target || reason.length < 5) {
      return jsonResponse({ error: 'Please provide a target and a brief reason (at least 5 characters).' }, 400);
    }
    const requestedQueue: ReportQueue = body.queue === 'helper' ? 'helper' : 'user';
    if (requestedQueue === 'helper' && !getPermissionsForRole(caller.role).submitHelperReports) {
      return jsonResponse({ error: 'Only Helpers, Moderators, and the Owner can post to Helper Reports.' }, 403);
    }

    // Reverse-timestamped ID ensures lexicographical KV.list() returns newest reports first
    const revTs = String(9_999_999_999_999 - Date.now()).padStart(13, '0');
    const report: ModerationReport = {
      id: `rep_${revTs}_${Math.random().toString(36).slice(2, 7)}`,
      queue: requestedQueue,
      category,
      target,
      reason,
      reporterUsername: caller.id,
      reporterRole: caller.role,
      status: 'open',
      createdAt: new Date().toISOString(),
    };
    // Atomic single-key write (no read-modify-write race on a shared index)
    await env.AVATARS_KV.put(reportKey(report.id), JSON.stringify(report));
    return jsonResponse({ ok: true, report }, 201);
  }

  // GET /v1/reports — list reports (Owner/Mod see all; Helpers see Helper Reports queue)
  if (request.method === 'GET' && path === '/v1/reports') {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    const perms = getPermissionsForRole(caller.role);
    if (!perms.viewUserReports && !perms.viewHelperReports) {
      return jsonResponse({ error: 'Staff permissions required to view reports.' }, 403);
    }
    const queueFilter = (url.searchParams.get('queue') || 'all').toLowerCase();
    const statusFilter = (url.searchParams.get('status') || 'all').toLowerCase();

    const perKeyReports: ModerationReport[] = [];
    if (typeof env.AVATARS_KV.list === 'function') {
      const listed = await env.AVATARS_KV.list({ prefix: REPORT_KEY_PREFIX, limit: MAX_REPORTS_PAGE });
      const fetched = await Promise.all(
        listed.keys.map((k) => env.AVATARS_KV.get<ModerationReport>(k.name, 'json'))
      );
      for (const r of fetched) {
        if (r && typeof r.id === 'string') perKeyReports.push(r);
      }
    }
    const legacy = (await env.AVATARS_KV.get<ModerationReport[]>(REPORTS_INDEX_KEY, 'json')) ?? [];
    const seenIds = new Set(perKeyReports.map((r) => r.id));
    const all: ModerationReport[] = [...perKeyReports];
    for (const r of Array.isArray(legacy) ? legacy : []) {
      if (r && typeof r.id === 'string' && !seenIds.has(r.id)) {
        seenIds.add(r.id);
        all.push(r);
      }
    }
    all.sort((a, b) => (b.createdAt || '').localeCompare(a.createdAt || ''));

    const filtered = all.slice(0, MAX_REPORTS_STORED).filter((r) => {
      if (!perms.viewUserReports && r.queue !== 'helper') return false;
      if (queueFilter === 'user' && r.queue !== 'user') return false;
      if (queueFilter === 'helper' && r.queue !== 'helper') return false;
      if (statusFilter !== 'all' && r.status !== statusFilter) return false;
      return true;
    });
    return jsonResponse({ reports: filtered });
  }

  // PATCH /v1/reports/:id — resolve / dismiss / reopen a report (Owner & Moderator)
  const reportPatchMatch = path.match(/^\/v1\/reports\/([^/]+)$/);
  if (request.method === 'PATCH' && reportPatchMatch) {
    const caller = await resolveCaller(request, env);
    if (!caller) return jsonResponse({ error: 'Valid Lichess OAuth Bearer token required.' }, 401);
    if (!getPermissionsForRole(caller.role).viewUserReports) {
      return jsonResponse({ error: 'Moderator or Owner permissions required.' }, 403);
    }
    const reportId = decodeURIComponent(reportPatchMatch[1]);
    let body: { status?: unknown; resolutionNote?: unknown };
    try {
      body = (await request.json()) as typeof body;
    } catch {
      return jsonResponse({ error: 'Invalid JSON body.' }, 400);
    }
    const status = typeof body.status === 'string' ? (body.status.trim().toLowerCase() as ReportStatus) : 'resolved';
    if (!VALID_REPORT_STATUSES.has(status)) {
      return jsonResponse({ error: 'Status must be open, resolved, or dismissed.' }, 400);
    }
    const note = typeof body.resolutionNote === 'string' ? body.resolutionNote.trim().slice(0, 300) : undefined;

    const existingPerKey = await env.AVATARS_KV.get<ModerationReport>(reportKey(reportId), 'json');
    let updatedReport: ModerationReport | null = null;
    if (existingPerKey) {
      updatedReport = {
        ...existingPerKey,
        status,
        resolvedAt: status === 'open' ? undefined : new Date().toISOString(),
        resolvedBy: status === 'open' ? undefined : caller.id,
        ...(note ? { resolutionNote: note } : {}),
      };
      await env.AVATARS_KV.put(reportKey(reportId), JSON.stringify(updatedReport));
    } else {
      const all = (await env.AVATARS_KV.get<ModerationReport[]>(REPORTS_INDEX_KEY, 'json')) ?? [];
      const idx = all.findIndex((r) => r.id === reportId);
      if (idx < 0) return jsonResponse({ error: 'Report not found.' }, 404);
      updatedReport = {
        ...all[idx],
        status,
        resolvedAt: status === 'open' ? undefined : new Date().toISOString(),
        resolvedBy: status === 'open' ? undefined : caller.id,
        ...(note ? { resolutionNote: note } : {}),
      };
      all[idx] = updatedReport;
      await env.AVATARS_KV.put(REPORTS_INDEX_KEY, JSON.stringify(all));
    }
    await appendAuditLog(env, {
      actor: caller.id,
      actorRole: caller.role,
      action: `report:${status}`,
      target: `${updatedReport.category}:${updatedReport.target}`,
      detail: note || updatedReport.id,
    });
    return jsonResponse({ ok: true, report: updatedReport });
  }

  return null;
}
