#!/usr/bin/env node
// Local maintainer tool.
//   node moderation/src/cli.mjs check <plugin-folder>     static checks only (no API key needed)
//   node moderation/src/cli.mjs review <plugin-folder>    full review (needs NVIDIA_API_KEY)
//   node moderation/src/cli.mjs models                    show which models would be used, in order

import path from 'node:path';
import { createNvidiaClient } from './nvidiaClient.mjs';
import { getManifestValidator, loadConfig, loadPluginFiles, reviewPluginDir } from './reviewPlugin.mjs';
import { runStaticAnalysis } from './staticAnalysis.mjs';

const [cmd, target] = process.argv.slice(2);
const config = loadConfig();

function client() {
  return createNvidiaClient({ apiKey: process.env.NVIDIA_API_KEY, ...config.nvidia });
}

if (cmd === 'models') {
  const list = await client().getCandidates();
  console.log(list.map((m, i) => `${i + 1}. ${m}`).join('\n'));
} else if (cmd === 'check' && target) {
  const dir = path.resolve(target);
  const files = loadPluginFiles(dir, config.limits);
  const validate = await getManifestValidator();
  const mf = files.find((f) => f.path === 'manifest.json');
  let manifest = null;
  let errors = ['manifest.json missing'];
  if (mf?.text) {
    try {
      const res = validate(JSON.parse(mf.text));
      manifest = res.valid ? res.manifest : null;
      errors = res.errors;
    } catch {
      errors = ['manifest.json is not valid JSON'];
    }
  }
  const findings = runStaticAnalysis({ files, manifest, manifestErrors: errors, limits: config.limits });
  if (!findings.length) console.log('No static findings.');
  for (const f of findings) console.log(`[${f.severity}] ${f.rule} ${f.file}:${f.line} — ${f.message}\n    ${f.evidence}`);
  process.exitCode = findings.some((f) => f.severity === 'block') ? 1 : 0;
} else if (cmd === 'review' && target) {
  const result = await reviewPluginDir({ dir: path.resolve(target), client: client(), config });
  console.log(`Decision: ${result.decision} (by ${result.decidedBy})  case ${result.caseId}`);
  for (const r of result.reasons) console.log(`- ${r}`);
  for (const r of result.ai?.results ?? []) {
    console.log(`\n[${r.model}] verdict=${r.verdict} confidence=${r.confidence}\n  ${r.summary}\n  live games: ${r.liveGameBehavior}`);
    for (const v of r.violations) console.log(`  - ${v.rule} ${v.file}:${v.line} ${v.evidence}${r.verifiedViolations.includes(v) ? '' : '  (UNVERIFIED)'}`);
  }
} else {
  console.log('Usage: cli.mjs check <dir> | review <dir> | models');
  process.exitCode = 2;
}
