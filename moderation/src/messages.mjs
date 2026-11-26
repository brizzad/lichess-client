// Comment templates posted on submission issues. Kept in one place so the wording stays consistent.

export const MARKER = '<!-- lichess-client-moderation -->';

function appealBlock({ config, caseId, pluginId, version, issueUrl, reasons }) {
  const discord = config.support.discordTicketUrl;
  const where = discord
    ? `open a support ticket in the **Lichess Client Discord**: ${discord}`
    : `open an appeal here: ${config.support.fallbackAppealUrl}`;
  const alt = discord ? `\n\nNo Discord account? You can also appeal here: ${config.support.fallbackAppealUrl}` : '';
  return `**If you believe this is a mistake,** ${where}${alt}

When you open the ticket, lead with this information so it can be looked up right away:

\`\`\`
Case ID:     ${caseId}
Plugin ID:   ${pluginId ?? 'unknown'}
Version:     ${version ?? 'unknown'}
Submission:  ${issueUrl}
Rule(s):     ${summarizeRules(reasons)}
Why I think this is a mistake: <your explanation>
\`\`\``;
}

function summarizeRules(reasons) {
  const rules = new Set();
  for (const r of reasons) {
    const m = String(r).match(/^(Rule \d)/);
    rules.add(m ? m[1] : String(r).split(' (')[0].slice(0, 60));
  }
  return [...rules].join(', ') || 'see above';
}

function reasonList(reasons) {
  return reasons.length ? reasons.map((r) => `- ${r}`).join('\n') : '- (no details)';
}

function modelLine(result) {
  const models = result.ai?.models?.length ? result.ai.models.join(', ') : 'automated rules';
  return `<sub>Case \`${result.caseId}\` · reviewed by ${models} · rules v${result.rulesVersion}</sub>`;
}

export function rejectionComment({ result, config, issueUrl, pluginId }) {
  return `${MARKER}
### ❌ Your plugin was rejected by AI moderation

Your plugin **${pluginId ?? 'submission'}** was reviewed automatically and was not published, for the following reason(s):

${reasonList(result.reasons)}

Fix the issue(s) above and submit again with a new issue, or:

${appealBlock({ config, caseId: result.caseId, pluginId, version: result.manifest?.version, issueUrl, reasons: result.reasons })}

${modelLine(result)}`;
}

export function takedownComment({ result, config, issueUrl, pluginId, version, by = 'AI moderation' }) {
  return `${MARKER}
### ⛔ Your plugin was taken down by ${by}

**${pluginId} v${version}** has been removed from the Lichess Client plugin directory and disabled for users who installed it, for the following reason(s):

${reasonList(result.reasons)}

${appealBlock({ config, caseId: result.caseId, pluginId, version, issueUrl, reasons: result.reasons })}

${modelLine(result)}`;
}

export function approvalComment({ result, pluginId, version }) {
  const summary = result.ai?.results?.[0]?.summary;
  return `${MARKER}
### ✅ Approved and published

**${pluginId} v${version}** passed automated moderation and is now in the Lichess Client plugin directory. Clients pick it up within a few hours.
${summary ? `\n> Reviewer summary: ${summary.replace(/\n/g, ' ')}\n` : ''}
To publish an update, open a new submission with a higher version number. Every version is reviewed before it is published.

${modelLine(result)}`;
}

export function needsHumanComment({ result }) {
  return `${MARKER}
### 🕵️ Held for maintainer review

Automated moderation could not make a final decision on this plugin, so a maintainer will review it by hand. You don't need to do anything; this issue will be updated with the result.

${reasonList(result.reasons)}

${modelLine(result)}`;
}

export function invalidSubmissionComment({ problems, config }) {
  return `${MARKER}
### ⚠️ Submission could not be processed

${problems.map((p) => `- ${p}`).join('\n')}

Please fix this and open a new submission. Questions? ${config.support.discordTicketUrl ? `Ask in the Lichess Client Discord: ${config.support.discordTicketUrl}` : `Open an issue: ${config.support.fallbackAppealUrl}`}`;
}

export function deferredGiveUpComment() {
  return `${MARKER}
### 🕵️ Held for maintainer review

The automated reviewer has been unavailable for a while, so this submission has been handed to a maintainer instead. You don't need to do anything.`;
}

export function reinstatedComment({ pluginId, version, by }) {
  return `${MARKER}
### ✅ Published after maintainer review

**${pluginId} v${version}** was reviewed by maintainer \`${by}\` and is now in the plugin directory.`;
}
