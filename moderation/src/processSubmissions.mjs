#!/usr/bin/env node
// Hourly moderation job (run by .github/workflows/plugin-moderation.yml).
//
//   node moderation/src/processSubmissions.mjs review   -> reviews submissions, writes registry/log changes
//                                                           and an outbox of GitHub actions to take
//   (the workflow commits + pushes the changes)
//   node moderation/src/processSubmissions.mjs notify   -> posts the comments/labels from the outbox
//
// Splitting the phases means nobody is told "approved" unless the registry change was actually pushed.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createNvidiaClient, FatalModelError } from './nvidiaClient.mjs';
import { createGitHub } from './github.mjs';
import { createRegistryStore, compareSemver } from './registry.mjs';
import { pathToFileURL } from 'node:url';
import { getManifestValidator, loadConfig, makeCaseId, reviewPluginDir, REPO_ROOT, loadPluginFiles } from './reviewPlugin.mjs';
import { BINARY_EXTENSIONS, extOf, isTextPath } from './staticAnalysis.mjs';
import {
  approvalComment,
  deferredGiveUpComment,
  invalidSubmissionComment,
  needsHumanComment,
  reinstatedComment,
  rejectionComment,
  takedownComment,
} from './messages.mjs';

export const LABELS = {
  submission: 'plugin-submission',
  report: 'plugin-report',
  approved: 'moderation:approved',
  rejected: 'moderation:rejected',
  needsHuman: 'moderation:needs-human',
  invalid: 'moderation:invalid',
  forceApprove: 'moderation:force-approve',
  recheck: 'moderation:recheck',
  takedown: 'moderation:takedown',
  takenDown: 'moderation:taken-down',
};

const LABEL_DEFS = [
  [LABELS.submission, '0e8a16', 'Community plugin submission'],
  [LABELS.report, 'b60205', 'Report about a published plugin'],
  [LABELS.approved, '2ea44f', 'Approved and published by moderation'],
  [LABELS.rejected, 'd73a4a', 'Rejected by moderation'],
  [LABELS.needsHuman, 'fbca04', 'Waiting for a maintainer'],
  [LABELS.invalid, 'cccccc', 'Submission could not be processed'],
  [LABELS.forceApprove, '5319e7', 'Maintainer: publish this submission'],
  [LABELS.recheck, '1d76db', 'Maintainer: run moderation again'],
  [LABELS.takedown, '000000', 'Maintainer: remove this plugin'],
  [LABELS.takenDown, '000000', 'Plugin was removed from the directory'],
];

const OUTBOX = path.join(REPO_ROOT, 'moderation/.outbox.json');
const DECIDED = [LABELS.approved, LABELS.rejected, LABELS.needsHuman, LABELS.invalid, LABELS.takenDown];

/** Parses a GitHub issue-form body ("### Label\n\nvalue") into { label: value }. */
export function parseIssueForm(body) {
  const out = {};
  const parts = String(body || '').split(/^###\s+/m).slice(1);
  for (const part of parts) {
    const nl = part.indexOf('\n');
    const label = (nl < 0 ? part : part.slice(0, nl)).trim();
    let value = nl < 0 ? '' : part.slice(nl + 1).trim();
    if (value === '_No response_') value = '';
    out[label] = value;
  }
  return out;
}

export function parseSubmission(issue) {
  const form = parseIssueForm(issue.body);
  const problems = [];
  const pluginId = (form['Plugin ID'] || '').trim();
  const repository = (form['Repository URL'] || '').trim().replace(/\.git$/, '').replace(/\/+$/, '');
  const pluginPath = (form['Plugin folder in repository'] || '').trim().replace(/^\/+|\/+$/g, '');
  const ref = (form['Branch, tag or commit'] || '').trim();

  if (!/^[a-z0-9][a-z0-9-]{1,48}[a-z0-9]$/.test(pluginId)) problems.push('"Plugin ID" must be 3–50 lowercase letters, numbers or hyphens.');
  const m = repository.match(/^https:\/\/github\.com\/([A-Za-z0-9-]+)\/([A-Za-z0-9._-]+)$/);
  if (!m || m[2] === '.' || m[2] === '..') problems.push('"Repository URL" must be a public GitHub repository like https://github.com/you/your-plugin.');
  if (pluginPath && (!/^[A-Za-z0-9._/-]+$/.test(pluginPath) || pluginPath.split('/').some((s) => s === '..' || s === '.' || s === ''))) {
    problems.push('"Plugin folder in repository" must be a plain relative folder path.');
  }
  if (ref && !/^[A-Za-z0-9._/-]{1,100}$/.test(ref)) problems.push('"Branch, tag or commit" contains unsupported characters.');
  return { problems, pluginId, owner: m?.[1], name: m?.[2], repository, pluginPath, ref };
}

/** Downloads exactly the plugin folder at a pinned commit, without following symlinks or submodules. */
async function fetchSubmission(gh, sub, config, caseId) {
  const problems = [];
  const repo = await gh.getRepo(sub.owner, sub.name);
  if (!repo || repo.private) return { problems: ['The repository was not found or is not public.'] };
  const sha = await gh.resolveCommit(sub.owner, sub.name, sub.ref || repo.default_branch);
  if (!sha) return { problems: [`Could not find "${sub.ref || repo.default_branch}" in the repository.`] };
  const tree = await gh.getTree(sub.owner, sub.name, sha);
  if (tree.truncated) return { problems: ['The repository is too large to read. Put the plugin in a smaller repository.'] };

  const prefix = sub.pluginPath ? `${sub.pluginPath}/` : '';
  const entries = (tree.tree || []).filter((e) => e.path.startsWith(prefix) && e.type !== 'tree');
  const visible = entries.filter((e) => !e.path.slice(prefix.length).split('/').some((s) => s.startsWith('.')));
  if (!visible.some((e) => e.path === `${prefix}manifest.json`)) {
    return { problems: [`No manifest.json found in ${sub.pluginPath ? `"${sub.pluginPath}"` : 'the repository root'} at commit ${sha.slice(0, 7)}.`] };
  }
  if (visible.length > config.limits.maxFiles) problems.push(`The plugin folder has ${visible.length} files; the limit is ${config.limits.maxFiles}.`);
  for (const e of visible) {
    const rel = e.path.slice(prefix.length);
    if (e.mode === '120000') problems.push(`"${rel}" is a symbolic link, which is not allowed.`);
    if (e.type === 'commit') problems.push(`"${rel}" is a git submodule, which is not allowed.`);
    if (e.size > config.limits.maxFileBytes) problems.push(`"${rel}" is larger than ${Math.round(config.limits.maxFileBytes / 1024)} KB.`);
    if (!/^[A-Za-z0-9._/-]+$/.test(rel)) problems.push(`"${rel}" has an unsupported file name.`);
  }
  if (problems.length) return { problems };

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `lcm-${caseId}-`));
  try {
    for (const e of visible) {
      const rel = e.path.slice(prefix.length);
      const target = path.join(dir, rel);
      if (!target.startsWith(dir + path.sep)) throw new Error(`Unsafe path ${rel}`);
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, await gh.downloadRaw(sub.owner, sub.name, sha, e.path, config.limits.maxFileBytes));
    }
    return { problems: [], dir, sha };
  } catch (err) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw err;
  }
}

function issueUrl(gh, number) {
  return `https://github.com/${gh.repo}/issues/${number}`;
}

export async function runReviewPhase({ env = process.env, log = console.log } = {}) {
  const config = loadConfig();
  const gh = createGitHub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY });
  const store = createRegistryStore(config);
  const outbox = { actions: [], fatal: null };
  let client = null;
  const getClient = () => {
    if (!client) {
      client = createNvidiaClient({ apiKey: env.NVIDIA_API_KEY, log, ...config.nvidia, models: config.nvidia.models });
    }
    return client;
  };

  for (const [name, color, desc] of LABEL_DEFS) await gh.ensureLabel(name, color, desc);

  try {
    // 1. Maintainer actions first (cheap, no AI).
    for (const issue of await gh.listOpenIssues(LABELS.submission)) {
      const labels = issue.labels.map((l) => l.name);
      try {
        if (labels.includes(LABELS.forceApprove)) await handleForceApprove({ gh, store, config, issue, outbox, log });
        else if (labels.includes(LABELS.takedown)) await handleManualTakedown({ gh, store, config, issue, outbox, log });
      } catch (err) {
        if (err instanceof FatalModelError) throw err;
        log(`[moderation] Error handling maintainer action on #${issue.number}: ${err?.message || err}`);
      }
    }

    // 2. New submissions and maintainer-requested rechecks.
    let processed = 0;
    for (const issue of await gh.listOpenIssues(LABELS.submission)) {
      if (processed >= config.review.maxSubmissionsPerRun) break;
      const labels = issue.labels.map((l) => l.name);
      if (labels.includes(LABELS.forceApprove) || labels.includes(LABELS.takedown)) continue;
      const recheck = labels.includes(LABELS.recheck);
      if (!recheck && labels.some((l) => DECIDED.includes(l))) continue;
      if (recheck && !(await gh.hasWriteAccess(await gh.whoAddedLabel(issue.number, LABELS.recheck)))) continue;
      processed++;
      try {
        await handleSubmission({ gh, store, config, issue, outbox, getClient, log, recheck });
      } catch (err) {
        if (err instanceof FatalModelError) throw err;
        log(`[moderation] Error handling submission #${issue.number}: ${err?.message || err}`);
      }
    }

    // 3. User reports about published plugins (bounded + deduplicated per run).
    let reportsProcessed = 0;
    const maxReportsPerRun = config.review.maxReportsPerRun ?? config.review.maxSubmissionsPerRun ?? 10;
    const reportedPluginsThisRun = new Set();
    for (const issue of await gh.listOpenIssues(LABELS.report)) {
      if (reportsProcessed >= maxReportsPerRun) break;
      const labels = issue.labels.map((l) => l.name);
      if (labels.some((l) => DECIDED.includes(l))) continue;
      const parsedReport = parseReport(issue.body);
      const reportKey = parsedReport.pluginId?.toLowerCase();
      if (reportKey && reportedPluginsThisRun.has(reportKey)) continue;
      if (reportKey) reportedPluginsThisRun.add(reportKey);
      reportsProcessed++;
      try {
        await handleReport({ gh, store, config, issue, outbox, getClient, log });
      } catch (err) {
        if (err instanceof FatalModelError) throw err;
        log(`[moderation] Error handling report #${issue.number}: ${err?.message || err}`);
      }
    }

    // 4. Re-audit published plugins when the rules version changes.
    let reaudits = 0;
    for (const entry of store.load().plugins) {
      if (reaudits >= config.review.maxReauditsPerRun) break;
      const mod = entry.moderation;
      if (!mod || !entry.issueNumber) continue; // first-party bundled examples
      if ((mod.rulesVersion ?? 0) >= config.rulesVersion || (mod.reauditHeldAt ?? 0) >= config.rulesVersion) continue;
      reaudits++;
      await reauditPublished({ gh, store, config, entry, outbox, getClient, log, trigger: 'rules-update' });
    }
  } catch (err) {
    if (err instanceof FatalModelError) {
      outbox.fatal = err.message;
      log(`::error::${err.message}`);
    } else {
      throw err;
    }
  }

  fs.writeFileSync(OUTBOX, JSON.stringify(outbox, null, 2));
  log(`[moderation] ${outbox.actions.length} GitHub action(s) queued.`);
}

async function handleSubmission({ gh, store, config, issue, outbox, getClient, log, recheck }) {
  const url = issueUrl(gh, issue.number);
  const sub = parseSubmission(issue);
  const caseId = makeCaseId();
  const base = { issue: issue.number, removeLabels: recheck ? [LABELS.recheck, LABELS.needsHuman, LABELS.rejected, LABELS.approved] : [] };

  const invalid = (problems) =>
    outbox.actions.push({ ...base, comment: invalidSubmissionComment({ problems, config }), addLabels: [LABELS.invalid], close: 'not_planned' });

  if (sub.problems.length) return invalid(sub.problems);

  const existing = store.findEntry(sub.pluginId);
  if (existing && existing.submittedBy && existing.submittedBy !== issue.user.login) {
    return invalid([`The plugin ID "${sub.pluginId}" already belongs to another author. Choose a different ID.`]);
  }

  const fetched = await fetchSubmission(gh, sub, config, caseId);
  if (fetched.problems.length) return invalid(fetched.problems);

  try {
    if (existing) {
      let submittedVersion = null;
      try {
        submittedVersion = JSON.parse(fs.readFileSync(path.join(fetched.dir, 'manifest.json'), 'utf-8')).version;
      } catch {
        // invalid manifests are reported by the review itself
      }
      if (typeof submittedVersion === 'string' && compareSemver(submittedVersion, existing.manifest.version) <= 0) {
        return invalid([`Version ${submittedVersion} is not newer than the published version ${existing.manifest.version}. Bump "version" in manifest.json.`]);
      }
    }
    const result = await reviewPluginDir({ dir: fetched.dir, client: getClient(), config, caseId, expectedId: sub.pluginId });
    const source = { repository: sub.repository, commit: fetched.sha, path: sub.pluginPath || '' };
    log(`[moderation] #${issue.number} ${sub.pluginId}: ${result.decision} (${result.decidedBy})`);

    if (result.decision === 'defer') {
      const ageHours = (Date.now() - Date.parse(issue.created_at)) / 3_600_000;
      if (ageHours >= config.review.maxDeferralsBeforeHuman) {
        store.writeLog(result, { issueNumber: issue.number, source, submittedBy: issue.user.login });
        outbox.actions.push({ ...base, comment: deferredGiveUpComment(), addLabels: [LABELS.needsHuman] });
      }
      return; // try again next hour
    }

    store.writeLog(result, { issueNumber: issue.number, source, submittedBy: issue.user.login });

    if (result.decision === 'approve') {
      const files = loadPluginFiles(fetched.dir, config.limits).filter((f) => !f.isSymlink);
      store.publish({
        manifest: result.manifest,
        sourceDir: fetched.dir,
        files,
        source,
        moderation: { caseId: result.caseId, reviewedAt: result.reviewedAt, rulesVersion: result.rulesVersion, models: result.ai?.models ?? [], by: 'ai' },
        submittedBy: issue.user.login,
        issueNumber: issue.number,
        repoSlug: gh.repo,
      });
      outbox.actions.push({ ...base, comment: approvalComment({ result, pluginId: result.manifest.id, version: result.manifest.version }), addLabels: [LABELS.approved], close: 'completed' });
    } else if (result.decision === 'reject') {
      outbox.actions.push({ ...base, comment: rejectionComment({ result, config, issueUrl: url, pluginId: sub.pluginId }), addLabels: [LABELS.rejected], close: 'not_planned' });
    } else {
      outbox.actions.push({ ...base, comment: needsHumanComment({ result }), addLabels: [LABELS.needsHuman] });
    }
  } finally {
    fs.rmSync(fetched.dir, { recursive: true, force: true });
  }
}

async function handleForceApprove({ gh, store, config, issue, outbox, log }) {
  const by = await gh.whoAddedLabel(issue.number, LABELS.forceApprove);
  if (!(await gh.hasWriteAccess(by))) {
    log(`[moderation] Ignoring ${LABELS.forceApprove} on #${issue.number}: added by ${by}, who lacks write access.`);
    outbox.actions.push({ issue: issue.number, removeLabels: [LABELS.forceApprove] });
    return;
  }
  const record = store.latestLogForIssue(issue.number);
  if (!record?.source) {
    outbox.actions.push({ issue: issue.number, removeLabels: [LABELS.forceApprove], comment: 'Could not force-approve: no earlier moderation case found for this issue. Add `moderation:recheck` instead.' });
    return;
  }
  const m = record.source.repository.match(/^https:\/\/github\.com\/([^/]+)\/([^/]+)$/);
  const sub = { owner: m[1], name: m[2], ref: record.source.commit, pluginPath: record.source.path };
  const caseId = makeCaseId();
  const fetched = await fetchSubmission(gh, sub, config, caseId);
  if (fetched.problems.length) {
    outbox.actions.push({ issue: issue.number, removeLabels: [LABELS.forceApprove], comment: `Could not force-approve: ${fetched.problems.join(' ')}` });
    return;
  }
  try {
    const files = loadPluginFiles(fetched.dir, config.limits).filter((f) => !f.isSymlink);
    const disallowed = files.find((f) => !isTextPath(f.path) && !BINARY_EXTENSIONS.has(extOf(f.path)));
    if (disallowed) {
      outbox.actions.push({
        issue: issue.number,
        removeLabels: [LABELS.forceApprove],
        comment: `Could not force-approve: disallowed file type "${disallowed.path}".`,
      });
      return;
    }
    const manifest = JSON.parse(fs.readFileSync(path.join(fetched.dir, 'manifest.json'), 'utf-8'));
    // Same manifest normalisation the clients use.
    const validated = (await getManifestValidator())(manifest);
    if (!validated.valid || !validated.manifest) {
      outbox.actions.push({
        issue: issue.number,
        removeLabels: [LABELS.forceApprove],
        comment: `Could not force-approve: invalid manifest (${(validated.errors || []).join('; ')}).`,
      });
      return;
    }
    if (validated.manifest.id === 'game-review') {
      outbox.actions.push({
        issue: issue.number,
        removeLabels: [LABELS.forceApprove],
        comment: 'Could not force-approve: "game-review" is a reserved built-in plugin ID.',
      });
      return;
    }
    if (record.pluginId && validated.manifest.id !== record.pluginId) {
      outbox.actions.push({
        issue: issue.number,
        removeLabels: [LABELS.forceApprove],
        comment: `Could not force-approve: manifest ID "${validated.manifest.id}" does not match logged plugin ID "${record.pluginId}".`,
      });
      return;
    }
    const existing = store.findEntry(validated.manifest.id);
    if (existing && existing.submittedBy && existing.submittedBy !== issue.user.login) {
      outbox.actions.push({
        issue: issue.number,
        removeLabels: [LABELS.forceApprove],
        comment: `Could not force-approve: plugin "${validated.manifest.id}" is already owned by @${existing.submittedBy}.`,
      });
      return;
    }
    const result = {
      caseId,
      decision: 'approve',
      decidedBy: `maintainer:${by}`,
      reasons: [`Approved by maintainer ${by} (previous case ${record.caseId}).`],
      manifest: validated.manifest,
      files: files.map(({ path: p, size, sha256 }) => ({ path: p, size, sha256 })),
      staticFindings: [],
      ai: null,
      rulesVersion: config.rulesVersion,
      reviewedAt: new Date().toISOString(),
    };
    store.writeLog(result, { issueNumber: issue.number, source: record.source, submittedBy: issue.user.login, previousCase: record.caseId });
    store.publish({
      manifest: validated.manifest,
      sourceDir: fetched.dir,
      files,
      source: record.source,
      moderation: { caseId, reviewedAt: result.reviewedAt, rulesVersion: config.rulesVersion, models: [], by: `maintainer:${by}` },
      submittedBy: issue.user.login,
      issueNumber: issue.number,
      repoSlug: gh.repo,
    });
    outbox.actions.push({
      issue: issue.number,
      comment: reinstatedComment({ pluginId: validated.manifest.id, version: validated.manifest.version, by }),
      addLabels: [LABELS.approved],
      removeLabels: [LABELS.forceApprove, LABELS.needsHuman, LABELS.rejected, LABELS.takenDown, LABELS.recheck],
      close: 'completed',
    });
  } finally {
    fs.rmSync(fetched.dir, { recursive: true, force: true });
  }
}

async function handleManualTakedown({ gh, store, config, issue, outbox, log }) {
  const by = await gh.whoAddedLabel(issue.number, LABELS.takedown);
  if (!(await gh.hasWriteAccess(by))) {
    outbox.actions.push({ issue: issue.number, removeLabels: [LABELS.takedown] });
    return;
  }
  const entry = store.findEntryByIssue(issue.number);
  if (!entry) {
    outbox.actions.push({ issue: issue.number, removeLabels: [LABELS.takedown], comment: 'Nothing to take down: no published plugin is linked to this issue.' });
    return;
  }
  const caseId = makeCaseId();
  const reasons = [`Removed by maintainer ${by}.`];
  const result = { caseId, decision: 'takedown', decidedBy: `maintainer:${by}`, reasons, manifest: entry.manifest, files: [], staticFindings: [], ai: null, rulesVersion: config.rulesVersion, reviewedAt: new Date().toISOString() };
  store.writeLog(result, { issueNumber: issue.number });
  store.revoke({ entry, caseId, reasons, by: `maintainer:${by}` });
  log(`[moderation] ${entry.manifest.id} taken down by ${by}`);
  outbox.actions.push({
    issue: issue.number,
    comment: takedownComment({ result, config, issueUrl: issueUrl(gh, issue.number), pluginId: entry.manifest.id, version: entry.manifest.version, by: 'a maintainer' }),
    addLabels: [LABELS.takenDown],
    removeLabels: [LABELS.takedown, LABELS.approved],
  });
}

async function reauditPublished({ gh, store, config, entry, outbox, getClient, log, trigger }) {
  const dir = path.join(store.communityDir, entry.manifest.id);
  if (!fs.existsSync(dir)) return { decision: 'missing' };
  const result = await reviewPluginDir({ dir, client: getClient(), config, expectedId: entry.manifest.id });
  log(`[moderation] re-audit (${trigger}) ${entry.manifest.id}: ${result.decision}`);
  if (result.decision === 'defer') return result;
  store.writeLog(result, { issueNumber: entry.issueNumber, source: entry.source, trigger });

  if (result.decision === 'approve') {
    store.updateModeration(entry.manifest.id, { rulesVersion: config.rulesVersion, lastReauditCase: result.caseId, lastReauditAt: result.reviewedAt });
  } else if (result.decision === 'reject') {
    store.revoke({ entry, caseId: result.caseId, reasons: result.reasons, by: 'ai' });
    outbox.actions.push({
      issue: entry.issueNumber,
      comment: takedownComment({ result, config, issueUrl: issueUrl(gh, entry.issueNumber), pluginId: entry.manifest.id, version: entry.manifest.version, by: 'AI moderation' }),
      addLabels: [LABELS.takenDown],
      removeLabels: [LABELS.approved],
    });
  } else {
    store.updateModeration(entry.manifest.id, { reauditHeldAt: config.rulesVersion, lastReauditCase: result.caseId });
    outbox.actions.push({ issue: entry.issueNumber, addLabels: [LABELS.needsHuman], comment: needsHumanComment({ result }) });
  }
  return result;
}

async function handleReport({ gh, store, config, issue, outbox, getClient, log }) {
  const form = parseIssueForm(issue.body);
  const id = (form['Plugin ID'] || '').trim();
  const entry = id ? store.findEntry(id) : null;
  if (!entry || !entry.issueNumber) {
    outbox.actions.push({
      issue: issue.number,
      comment: `No published community plugin with the ID \`${id || '(empty)'}\` was found. Check the ID in Outpost → Plugins.`,
      addLabels: [LABELS.invalid],
      close: 'not_planned',
    });
    return;
  }
  // The report text is never shown to the AI (it is untrusted and could be used to steer a takedown).
  const result = await reauditPublished({ gh, store, config, entry, outbox, getClient, log, trigger: `report #${issue.number}` });
  if (result.decision === 'missing') {
    outbox.actions.push({ issue: issue.number, comment: 'The reported plugin files could not be found; a maintainer will look at this by hand.', addLabels: [LABELS.needsHuman] });
  } else if (result.decision === 'reject') {
    outbox.actions.push({ issue: issue.number, comment: `Thanks for the report. The plugin was re-checked and removed (case \`${result.caseId}\`).`, addLabels: [LABELS.takenDown], close: 'completed' });
  } else if (result.decision !== 'defer') {
    outbox.actions.push({ issue: issue.number, comment: 'Thanks for the report. The automated re-check found no violation, so a maintainer will look at your report by hand.', addLabels: [LABELS.needsHuman] });
  }
}

export async function runNotifyPhase({ env = process.env, log = console.log } = {}) {
  if (!fs.existsSync(OUTBOX)) {
    log('[moderation] No outbox; nothing to notify.');
    return;
  }
  const outbox = JSON.parse(fs.readFileSync(OUTBOX, 'utf-8'));
  const gh = createGitHub({ token: env.GITHUB_TOKEN, repo: env.GITHUB_REPOSITORY });
  for (const a of outbox.actions) {
    try {
      for (const l of a.removeLabels || []) await gh.removeLabel(a.issue, l);
      if (a.comment) await gh.comment(a.issue, a.comment);
      if (a.addLabels?.length) await gh.addLabels(a.issue, a.addLabels);
      if (a.close) await gh.closeIssue(a.issue, a.close);
    } catch (err) {
      log(`::warning::Could not update issue #${a.issue}: ${err.message}`);
    }
  }
  fs.rmSync(OUTBOX, { force: true });
  if (outbox.fatal) {
    log(`::error::${outbox.fatal}`);
    process.exitCode = 1;
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const phase = process.argv[2];
  const run = phase === 'notify' ? runNotifyPhase : phase === 'review' ? runReviewPhase : null;
  if (!run) {
    console.error('Usage: processSubmissions.mjs <review|notify>');
    process.exit(2);
  }
  run().catch((err) => {
    console.error(err);
    process.exit(1);
  });
}
