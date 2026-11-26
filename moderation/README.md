# Plugin Moderation (maintainer guide)

**Currently disabled** (the hourly schedule is commented out in the workflow until public release). When enabled, an hourly GitHub Action (`.github/workflows/plugin-moderation.yml`) reviews plugin submissions and reports, publishes approved plugins to `plugins/registry.json`, and takes down plugins that break the rules. The public rules are in [`plugins/RULES.md`](../plugins/RULES.md).

## Setup (one time)

1. Get an API key at <https://build.nvidia.com> (it starts with `nvapi-`).
2. In the GitHub repo, go to **Settings → Secrets and variables → Actions → New repository secret**. Name it `NVIDIA_API_KEY` and paste the key.
3. Set your Discord ticket link in `moderation/config.json` → `support.discordTicketUrl`. Until it's set, messages point to the GitHub appeal form instead.
4. Optional: run it once by hand with **Actions → Plugin Moderation → Run workflow**.

The job creates the labels it needs the first time it runs.

## Models and fallback

`config.json → nvidia.models` is the order of preference. The default is `z-ai/glm-5.3-flash`, followed by five other models.

- Configured models that disappear from NVIDIA's catalog are skipped automatically.
- A model that returns "not found / deprecated" is dropped for that run, and the next one is used.
- Rate limits and server errors are retried, then the next model is tried.
- If **every** configured model is gone, `autoDiscoverFallbacks` picks other chat models from NVIDIA's live catalog.
- If no model is reachable at all, submissions wait for the next hour. Nothing is approved without a review. After `maxDeferralsBeforeHuman` hours, a submission is handed to you.
- A bad or missing API key stops the run and fails the workflow, so you get GitHub's failure email.

Check the order from your own machine:

```bash
NVIDIA_API_KEY=nvapi-... node moderation/src/cli.mjs models
```

## How a decision is made

| Step | Outcome |
|---|---|
| Fixed safety rules find a **block** issue (engine, eval, obfuscation, cookie access, reviewer manipulation, wrong permissions, bad files) | Rejected without asking the AI |
| Source over `maxReviewableSourceChars` | Held for you |
| AI rejects **and** quotes text that really exists in the file | Rejected |
| AI rejects without verifiable evidence | Held for you |
| AI approves with confidence ≥ 0.8, a **second model** agrees, and nothing was flagged | **Published** |
| AI approves but the rules flagged something for review (non-Lichess network requests, simulated input, board reading in a live-game plugin) | Held for you |
| Plugin uses a permission in `requireHumanForPermissions` (default: `live-game-qol`) | Held for you |

The AI can only make a decision stricter, never looser. Prompt-injection defenses are described at the top of `src/aiReviewer.mjs`. The short version: plugin text is wrapped in nonce-tagged untrusted blocks, issue text is never sent to the model, any text aimed at the reviewer gets the plugin rejected, replies must be strict JSON, and cited evidence is checked against the real file.

Every decision is logged in `plugins/moderation-log/<case-id>.json`: the verdict, reasons, models, file hashes and the reviewed commit.

## Your controls (labels on the submission issue)

You need write access for these. Labels added by anyone else are ignored.

| Label | Effect (on the next hourly run) |
|---|---|
| `moderation:force-approve` | Publishes the exact commit from the last case on this issue. Use it for held plugins and successful appeals. **Reopen the issue first** if it was closed. |
| `moderation:recheck` | Runs the full review again (for example after changing the rules or the config). |
| `moderation:takedown` | Removes the plugin from the directory and disables it for everyone who installed it. |

## Handling an appeal

1. Look up the case: `plugins/moderation-log/<case-id>.json`.
2. If the decision was wrong, reopen the original submission issue and add `moderation:force-approve`. That also lifts a takedown for that version.
3. If the decision was right, reply in the ticket with the reason.
4. If the AI keeps making the same mistake, adjust the prompt in `src/aiReviewer.mjs` or the patterns in `src/staticAnalysis.mjs`, then add a test.

## Changing the rules

Edit `plugins/RULES.md`, update the prompt in `src/aiReviewer.mjs` to match, and **increase `rulesVersion`** in `config.json`. Every published plugin is then re-checked under the new rules, `maxReauditsPerRun` at a time.

## Local tools

```bash
npm run build:core                                   # once: builds the shared manifest validator
node moderation/src/cli.mjs check path/to/plugin     # fixed safety rules only (no key needed)
NVIDIA_API_KEY=... node moderation/src/cli.mjs review path/to/plugin   # full review
npm run test:moderation
```

## How clients use this

- `plugins/registry.json`: directory entries with `fileHashes`. Clients refuse a remote install unless every file matches its hash.
- `plugins/revoked.json`: taken-down plugins (by ID and version, or file hash). Desktop and Android check it on start and every few hours, disable matching plugins, and won't let users turn them back on.
