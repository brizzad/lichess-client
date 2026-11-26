import fs from 'node:fs';
import path from 'node:path';
import { REPO_ROOT, sha256Hex, toLogRecord } from './reviewPlugin.mjs';

export function compareSemver(a, b) {
  const parse = (v) => {
    const [core, pre = ''] = String(v).split('-', 2);
    return { nums: core.split('.').map((n) => Number.parseInt(n, 10) || 0), pre };
  };
  const pa = parse(a);
  const pb = parse(b);
  for (let i = 0; i < 3; i++) {
    if ((pa.nums[i] || 0) !== (pb.nums[i] || 0)) return (pa.nums[i] || 0) - (pb.nums[i] || 0);
  }
  if (pa.pre === pb.pre) return 0;
  if (!pa.pre) return 1;
  if (!pb.pre) return -1;
  return pa.pre < pb.pre ? -1 : 1;
}

function readJson(file, fallback) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf-8'));
  } catch {
    return fallback;
  }
}

function writeJson(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify(data, null, 2) + '\n', 'utf-8');
}

export function createRegistryStore(config, root = REPO_ROOT) {
  const regFile = path.join(root, config.registry.registryFile);
  const revokedFile = path.join(root, config.registry.revokedFile);
  const communityDir = path.join(root, config.registry.communityDir);
  const logDir = path.join(root, config.registry.logDir);

  const load = () => readJson(regFile, { schemaVersion: 1, updatedAt: new Date().toISOString(), plugins: [] });
  const loadRevoked = () => readJson(revokedFile, { schemaVersion: 1, updatedAt: new Date().toISOString(), revoked: [] });

  return {
    communityDir,
    load,
    loadRevoked,
    findEntry(id) {
      return load().plugins.find((p) => p?.manifest?.id === id) ?? null;
    },
    findEntryByIssue(issueNumber) {
      return load().plugins.find((p) => p?.issueNumber === issueNumber) ?? null;
    },

    /**
     * Copies approved files into plugins/community/<id>/ and adds/updates the registry entry,
     * pinning every file by SHA-256 so clients refuse anything that differs from what was reviewed.
     */
    publish({ manifest, sourceDir, files, source, moderation, submittedBy, issueNumber, repoSlug }) {
      const id = manifest.id;
      const dest = path.join(communityDir, id);
      fs.rmSync(dest, { recursive: true, force: true });
      const fileHashes = {};
      for (const f of files) {
        const from = path.join(sourceDir, f.path);
        const to = path.join(dest, f.path);
        if (!to.startsWith(dest + path.sep)) throw new Error(`Refusing to write outside plugin folder: ${f.path}`);
        fs.mkdirSync(path.dirname(to), { recursive: true });
        const bytes = fs.readFileSync(from);
        fs.writeFileSync(to, bytes);
        fileHashes[f.path] = sha256Hex(bytes);
      }
      const registry = load();
      const entry = {
        manifest,
        rawBaseUrl: `https://raw.githubusercontent.com/${repoSlug}/${config.registry.branch}/${config.registry.communityDir}/${id}`,
        files: Object.keys(fileHashes).sort(),
        fileHashes,
        source,
        moderation,
        submittedBy,
        issueNumber,
      };
      const idx = registry.plugins.findIndex((p) => p?.manifest?.id === id);
      if (idx >= 0) registry.plugins[idx] = { ...entry, featured: registry.plugins[idx].featured };
      else registry.plugins.push(entry);
      registry.updatedAt = new Date().toISOString();
      writeJson(regFile, registry);

      // An approved version is no longer revoked (e.g. after a successful appeal).
      const revoked = loadRevoked();
      const before = revoked.revoked.length;
      revoked.revoked = revoked.revoked.filter(
        (r) => !(r.id === id && (r.versions || []).includes(manifest.version))
      );
      if (revoked.revoked.length !== before) {
        revoked.updatedAt = new Date().toISOString();
        writeJson(revokedFile, revoked);
      }
      return entry;
    },

    updateModeration(id, patch) {
      const registry = load();
      const entry = registry.plugins.find((p) => p?.manifest?.id === id);
      if (!entry) return;
      entry.moderation = { ...(entry.moderation || {}), ...patch };
      registry.updatedAt = new Date().toISOString();
      writeJson(regFile, registry);
    },

    /** Removes a plugin from the directory and tells every client to disable it. */
    revoke({ entry, caseId, reasons, by }) {
      const id = entry.manifest.id;
      const registry = load();
      registry.plugins = registry.plugins.filter((p) => p?.manifest?.id !== id);
      registry.updatedAt = new Date().toISOString();
      writeJson(regFile, registry);
      fs.rmSync(path.join(communityDir, id), { recursive: true, force: true });

      const revoked = loadRevoked();
      revoked.revoked.push({
        id,
        versions: [entry.manifest.version],
        fileHashes: entry.fileHashes || {},
        caseId,
        reason: String(reasons[0] || 'Removed by moderation.').slice(0, 280),
        revokedAt: new Date().toISOString(),
        by,
      });
      revoked.updatedAt = new Date().toISOString();
      writeJson(revokedFile, revoked);
    },

    writeLog(result, extra) {
      const record = toLogRecord(result, extra);
      writeJson(path.join(logDir, `${result.caseId}.json`), record);
      return record;
    },

    /** Most recent log record for an issue (used when a maintainer force-approves). */
    latestLogForIssue(issueNumber) {
      if (!fs.existsSync(logDir)) return null;
      let best = null;
      for (const name of fs.readdirSync(logDir)) {
        if (!name.endsWith('.json')) continue;
        const rec = readJson(path.join(logDir, name), null);
        if (rec?.issueNumber === issueNumber && rec.source && (!best || rec.reviewedAt > best.reviewedAt)) best = rec;
      }
      return best;
    },
  };
}
