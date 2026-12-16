#!/usr/bin/env node
// Outpost developer tools for plugin and theme pack authors.
//
//   npm run outpost -- new-plugin <folder> [--type easy|css|page|full] [--name "My Plugin"]
//   npm run outpost -- check-plugin <folder>
//   npm run outpost -- new-theme <folder> [--name "My Theme"]
//   npm run outpost -- check-theme <folder|pack.zip>
//   npm run outpost -- pack-theme <folder> [out.zip]
//
// check-plugin runs the same manifest validation as the app and the same fixed safety rules as
// the directory's moderation bot (no AI, no network), so you can fix problems before submitting.
// The theme commands use the app's own importer, so a pack that passes here imports cleanly.

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, '..');
const coreEntry = path.join(repo, 'packages/review-core/dist/index.js');

const c = process.stdout.isTTY
  ? { red: (s) => `\x1b[31m${s}\x1b[0m`, yellow: (s) => `\x1b[33m${s}\x1b[0m`, green: (s) => `\x1b[32m${s}\x1b[0m`, dim: (s) => `\x1b[2m${s}\x1b[0m`, bold: (s) => `\x1b[1m${s}\x1b[0m` }
  : { red: String, yellow: String, green: String, dim: String, bold: String };

function usage(code = 1) {
  console.log(`Outpost developer tools

  npm run outpost -- new-plugin <folder> [--type easy|css|page|full] [--name "My Plugin"]
      Start a plugin: manifest.json (with editor autocomplete), code and editor types.
  npm run outpost -- check-plugin <folder>
      Validate manifest.json and run the directory's fixed safety rules.
  npm run outpost -- new-theme <folder> [--name "My Theme"]
      Start a theme pack folder you can edit by hand.
  npm run outpost -- check-theme <folder|pack.zip>
      Import a theme pack exactly like the app does and list problems.
  npm run outpost -- pack-theme <folder> [out.zip]
      Zip a theme pack folder for Theme Manager → Import .zip Pack.`);
  process.exit(code);
}

function parseArgs(argv) {
  const positional = [];
  const flags = {};
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a.startsWith('--')) {
      const [k, v] = a.slice(2).split('=');
      flags[k] = v ?? argv[++i];
    } else positional.push(a);
  }
  return { positional, flags };
}

async function loadCore() {
  if (!fs.existsSync(coreEntry)) {
    console.error(c.red('Build the shared code first: npm run build:core'));
    process.exit(1);
  }
  return import(pathToFileURL(coreEntry).href);
}

function slugify(name) {
  const s = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 50);
  return s.length >= 3 ? s : `${s || 'my'}-plugin`;
}

function writeNew(dir, files) {
  if (fs.existsSync(dir) && fs.readdirSync(dir).length) {
    console.error(c.red(`${dir} already exists and isn't empty.`));
    process.exit(1);
  }
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(dir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content);
  }
}

/* ------------------------------ plugins ------------------------------ */

function newPlugin(dir, flags) {
  const type = flags.type ?? 'easy';
  if (!['easy', 'css', 'page', 'full'].includes(type)) usage();
  const name = flags.name ?? path.basename(path.resolve(dir)).replace(/[-_]+/g, ' ').replace(/\b\w/g, (m) => m.toUpperCase());
  const id = slugify(name);
  const manifest = {
    $schema: 'https://raw.githubusercontent.com/brizzad/lichess-client/main/plugins/manifest.schema.json',
    id,
    name,
    version: '0.1.0',
    author: '@your_lichess_name',
    description: 'Describe what your plugin does in one or two sentences.',
    category: type === 'css' ? 'theme' : 'utility',
    permissions:
      type === 'css'
        ? ['lichess-dom']
        : type === 'page'
          ? ['custom-page', 'storage', 'menu']
          : type === 'full'
            ? ['lichess-dom', 'game-finished-hook', 'custom-page', 'network', 'background', 'notifications', 'storage']
            : ['lichess-dom', 'game-finished-hook', 'storage'],
    entry:
      type === 'css'
        ? { css: 'style.css' }
        : type === 'page'
          ? { page: 'index.html' }
          : type === 'full'
            ? { script: 'content.js', background: 'background.js', page: 'index.html' }
            : { script: 'content.js' },
    ...(type === 'full' ? { hosts: ['api.example.com', 'localhost:4455'] } : {}),
    repository: 'https://github.com/you/' + id,
    fairPlaySafe: true,
  };
  const files = { 'manifest.json': JSON.stringify(manifest, null, 2) + '\n' };
  if (type === 'easy') {
    files['outpost.d.ts'] = fs.readFileSync(path.join(repo, 'plugins/outpost.d.ts'), 'utf8');
    files['content.js'] = `/// <reference path="outpost.d.ts" />
// Runs on lichess.org. Scripts pause during live games (fair play) and start again afterwards.
// Every command is listed in plugins/EASY_SCRIPTING_API.md, and your editor autocompletes them.

const settings = Outpost.defineSettings(
  [{ key: 'chime', label: 'Play a chime after each game', type: 'boolean', default: true }],
  { showButton: true, title: '${name.replace(/'/g, "\\'")}' }
);

Outpost.onGameFinished((game) => {
  if (settings.get('chime')) Outpost.playTone('chime');
  Outpost.toast(game.result === 'win' ? 'Nice win! What went right?' : 'Good game. Review it while it is fresh.');
});
`;
  } else if (type === 'full') {
    files['outpost.d.ts'] = fs.readFileSync(path.join(repo, 'plugins/outpost.d.ts'), 'utf8');
    files['content.js'] = `/// <reference path="outpost.d.ts" />
// Runs on lichess.org (paused during live games). Talks to the background script, which keeps
// running while Outpost is open. Guide: plugins/PLUGIN_SDK.md#full-plugins

Outpost.onGameFinished((game) => {
  Outpost.messages.send({ type: 'game-finished', id: game.id, result: game.result });
});

Outpost.messages.on((message) => {
  if (message && message.type === 'stats') Outpost.toast('Games logged: ' + message.total);
});
`;
    files['background.js'] = `/// <reference path="outpost.d.ts" />
// Desktop: runs in a hidden page while Outpost is open, even when you aren't on Lichess.
// Plugins page -> Inspect background opens its developer tools; console.log also prints in the
// terminal when you run Outpost from source.

Outpost.messages.on(async (message, from) => {
  if (!message || message.type !== 'game-finished') return;
  const total = ((await Outpost.data.get('total')) || 0) + 1;
  await Outpost.data.set('total', total);
  Outpost.messages.send({ type: 'stats', total });
  Outpost.notify('Game logged', 'That makes ' + total + '.');

  // Send it to your own server or a local tool (each host must be listed in manifest.json "hosts"):
  // await Outpost.net.fetch('https://api.example.com/games', { method: 'POST', json: message });
  // const obs = Outpost.net.socket('ws://localhost:4455');
});
`;
    files['index.html'] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${name}</title>
    <style>
      body { margin: 0; padding: 24px; background: #161512; color: #ececec; font-family: system-ui, sans-serif; }
      .card { max-width: 640px; margin: 0 auto; background: #262421; border: 1px solid #3a3733; border-radius: 10px; padding: 16px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${name}</h1>
      <p>Games logged: <strong id="total">0</strong></p>
      <button id="back">Back to Lichess</button>
    </div>
    <script>
      // window.Outpost is ready here (net, data, messages, notify, openUrl, assets).
      // Plugin pages may also use WebAssembly, workers and libraries you bundle.
      const show = (n) => (document.getElementById('total').textContent = n || 0);
      Outpost.data.get('total').then(show);
      Outpost.data.onChange((key, value) => key === 'total' && show(value));
      document.getElementById('back').onclick = () => Outpost.back();
    </script>
  </body>
</html>
`;
  } else if (type === 'css') {
    files['style.css'] = `/* Injected on every lichess.org page. Keep selectors specific so you don't restyle more than you mean to. */

.site-title {
  letter-spacing: 0.04em;
}
`;
  } else {
    files['index.html'] = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <title>${name}</title>
    <style>
      body { margin: 0; padding: 24px; background: #161512; color: #ececec; font-family: system-ui, sans-serif; }
      .card { max-width: 640px; margin: 0 auto; background: #262421; border: 1px solid #3a3733; border-radius: 10px; padding: 16px; }
    </style>
  </head>
  <body>
    <div class="card">
      <h1>${name}</h1>
      <p>This page opens inside Outpost. Saved data stays on this device.</p>
      <textarea id="note" rows="6" style="width: 100%"></textarea>
    </div>
    <script>
      const box = document.getElementById('note');
      box.value = localStorage.getItem('note') || '';
      box.addEventListener('input', () => localStorage.setItem('note', box.value));
    </script>
  </body>
</html>
`;
  }
  files['README.md'] = `# ${name}

${manifest.description}

## Try it

1. In Outpost: **Plugins → Install Plugin from Folder…** and pick this folder.
2. On **Installed Plugins**, click **Open Folder** and edit the copy there. The desktop app reloads Lichess when you save.
3. Check it before submitting: \`npm run outpost -- check-plugin <folder>\` (from the Outpost repo).
`;
  writeNew(dir, files);
  console.log(c.green(`Created ${type} plugin "${name}" (${id}) in ${dir}`));
  console.log(c.dim('Next: set "author" and "description" in manifest.json, then run check-plugin.'));
}

const PERMISSION_FOR_ENTRY = { css: 'lichess-dom', script: 'lichess-dom', page: 'custom-page', background: 'background' };

async function checkPlugin(dir) {
  const abs = path.resolve(dir);
  if (!fs.existsSync(path.join(abs, 'manifest.json'))) {
    console.error(c.red(`No manifest.json in ${abs}`));
    process.exit(1);
  }
  const core = await loadCore();
  const { loadConfig, loadPluginFiles, getManifestValidator } = await import(pathToFileURL(path.join(repo, 'moderation/src/reviewPlugin.mjs')).href);
  const { runStaticAnalysis } = await import(pathToFileURL(path.join(repo, 'moderation/src/staticAnalysis.mjs')).href);
  const config = loadConfig();
  const errors = [];
  const warnings = [];

  let raw;
  try {
    raw = JSON.parse(fs.readFileSync(path.join(abs, 'manifest.json'), 'utf8'));
  } catch (e) {
    console.error(c.red(`manifest.json is not valid JSON: ${e.message}`));
    process.exit(1);
  }
  const result = core.validatePluginManifest(raw);
  errors.push(...result.errors.map((e) => `manifest.json: ${e}`));
  const manifest = result.manifest;

  if (manifest) {
    for (const [key, value] of Object.entries(manifest.entry ?? {})) {
      for (const rel of [].concat(value)) {
        if (!fs.existsSync(path.join(abs, rel))) errors.push(`entry.${key} points to ${rel}, which doesn't exist.`);
      }
      const needed = PERMISSION_FOR_ENTRY[key];
      if (needed && !manifest.permissions.includes(needed)) errors.push(`entry.${key} needs the "${needed}" permission.`);
    }
    if (!manifest.entry || !Object.keys(manifest.entry).length) warnings.push('No entry files: the plugin does nothing yet.');
    if (!manifest.repository) warnings.push('No "repository": the directory needs a public repository to review.');
    if (/your_lichess_name/.test(manifest.author)) warnings.push('"author" is still the placeholder.');
    if (/^Describe what your plugin does/.test(manifest.description)) warnings.push('"description" is still the placeholder.');
    if (manifest.permissions.includes('live-game-qol')) {
      warnings.push('live-game-qol: only works for directory plugins after a maintainer check. Local copies still pause during games.');
    }
  }

  const files = loadPluginFiles(abs, config.limits);
  const validate = await getManifestValidator();
  const modManifest = validate(raw);
  const findings = runStaticAnalysis({
    files,
    manifest: modManifest.valid ? modManifest.manifest : null,
    manifestErrors: modManifest.errors,
    limits: config.limits,
  });

  console.log(c.bold(`${manifest?.name ?? path.basename(abs)} ${manifest ? c.dim(`(${manifest.id} v${manifest.version})`) : ''}`));
  console.log(c.dim(`${files.length} file(s): ${files.map((f) => f.path).join(', ')}`));
  for (const e of errors) console.log(c.red(`  ✗ ${e}`));
  for (const f of findings) {
    const paint = f.severity === 'block' ? c.red : f.severity === 'review' ? c.yellow : c.dim;
    console.log(paint(`  ${f.severity.padEnd(6)} ${f.rule}  ${f.file}${f.line ? `:${f.line}` : ''}  ${f.message}`));
    if (f.evidence) console.log(c.dim(`         ${String(f.evidence).slice(0, 160)}`));
  }
  for (const w of warnings) console.log(c.yellow(`  ! ${w}`));
  const blocking = errors.length + findings.filter((f) => f.severity === 'block').length;
  const held = findings.filter((f) => f.severity === 'review').length;
  if (!blocking && !findings.length && !warnings.length) console.log(c.green('  ✓ No problems found.'));
  else if (!blocking) {
    console.log(c.green('  ✓ No blocking problems.') + c.dim(' Review the notes above before submitting.'));
    if (held) console.log(c.yellow(`  ${held} finding(s) marked "review" mean a maintainer will look at the plugin before it's published.`));
  } else console.log(c.red(`  ${blocking} problem(s) would block this plugin.`));
  console.log(c.dim('\nThe directory also runs an AI review and, for live-game or network plugins, a maintainer check. See plugins/RULES.md.'));
  process.exit(blocking ? 1 : 0);
}

/* ------------------------------ themes ------------------------------ */

function newTheme(dir, flags) {
  const name = flags.name ?? 'My Theme';
  const id = slugify(name);
  writeNew(dir, {
    'pack.json': JSON.stringify(
      { id, name, author: '@your_lichess_name', version: '1.0.0', description: 'A short description of the look.', mode: 'dark' },
      null,
      2
    ) + '\n',
    'assets/palette.json': JSON.stringify({ bgPage: '#161512', bgSurface: '#262421', text: '#e8e6e3', primary: '#3692e7' }, null, 2) + '\n',
    'assets/board.json': JSON.stringify({ lightSquare: '#eeeed2', darkSquare: '#769656' }, null, 2) + '\n',
    'assets/pieces/meta.json': JSON.stringify({ scope: 'both' }, null, 2) + '\n',
    'README.txt': `Outpost theme pack. Every file in assets/ is optional; delete what you don't want.
Add pieces as assets/pieces/wK.svg ... bP.svg (or .png/.webp/.jpg), a board image as assets/board.png,
a background as assets/background.jpg and extra CSS as assets/custom.css.

Check it:  npm run outpost -- check-theme <this folder>
Zip it:    npm run outpost -- pack-theme <this folder>
Then import the .zip in Theme Manager. Full guide: plugins/THEMES.md
`,
  });
  console.log(c.green(`Created theme pack "${name}" in ${dir}`));
}

function folderToEntries(dir) {
  const entries = [];
  const walk = (abs, rel) => {
    for (const e of fs.readdirSync(abs, { withFileTypes: true })) {
      if (e.name.startsWith('.')) continue;
      const childAbs = path.join(abs, e.name);
      const childRel = rel ? `${rel}/${e.name}` : e.name;
      if (e.isDirectory()) walk(childAbs, childRel);
      else if (e.isFile()) entries.push({ path: childRel, bytes: new Uint8Array(fs.readFileSync(childAbs)) });
    }
  };
  walk(dir, '');
  return entries;
}

async function themeBytes(target, core) {
  const abs = path.resolve(target);
  if (fs.statSync(abs).isDirectory()) return { bytes: core.buildZipArchive(folderToEntries(abs)), name: path.basename(abs) + '.zip' };
  return { bytes: new Uint8Array(fs.readFileSync(abs)), name: path.basename(abs) };
}

async function checkTheme(target) {
  const core = await loadCore();
  const { bytes, name } = await themeBytes(target, core);
  const result = await core.unpackThemeFromZip(bytes, name);
  const t = result.theme;
  if (t) {
    const parts = [
      t.palette && Object.keys(t.palette).length && 'colors',
      t.board && 'board',
      t.pieces && `${Object.keys(t.pieces.images ?? {}).length} piece image(s)`,
      t.backgroundImageUrl && 'background',
      t.customCss && 'custom CSS',
      t.sounds && 'sounds',
    ].filter(Boolean);
    console.log(c.bold(`${t.name} ${c.dim(`(${t.id} v${t.version ?? '?'})`)}`));
    console.log(c.dim(`Contains: ${parts.join(', ') || 'nothing yet'}  •  ${(bytes.length / 1024).toFixed(0)} KB zipped`));
  }
  for (const e of result.errors) console.log(c.red(`  ✗ ${e}`));
  for (const w of result.warnings ?? []) console.log(c.yellow(`  ! ${w}`));
  if (result.valid) console.log(c.green(`  ✓ Imports cleanly${result.warnings?.length ? ' (see notes above)' : ''}.`));
  process.exit(result.valid ? 0 : 1);
}

async function packTheme(dir, out) {
  const core = await loadCore();
  const abs = path.resolve(dir);
  if (!fs.existsSync(path.join(abs, 'pack.json'))) {
    console.error(c.red(`${abs} has no pack.json. Is it a theme pack folder?`));
    process.exit(1);
  }
  const bytes = core.buildZipArchive(folderToEntries(abs));
  const check = await core.unpackThemeFromZip(bytes, path.basename(abs) + '.zip');
  if (!check.valid) {
    for (const e of check.errors) console.log(c.red(`  ✗ ${e}`));
    console.error(c.red('Not packed: fix the problems above first.'));
    process.exit(1);
  }
  const target = path.resolve(out ?? `${abs.replace(/[\\/]+$/, '')}.zip`);
  fs.writeFileSync(target, bytes);
  console.log(c.green(`Packed ${target} (${(bytes.length / 1024).toFixed(0)} KB). Import it in Theme Manager → Import .zip Pack.`));
}

/* ------------------------------- main -------------------------------- */

const [cmd, ...rest] = process.argv.slice(2);
const { positional, flags } = parseArgs(rest);
const target = positional[0];
if (!cmd || cmd === 'help' || cmd === '--help') usage(0);
if (!target) usage();
switch (cmd) {
  case 'new-plugin':
    newPlugin(target, flags);
    break;
  case 'check-plugin':
    await checkPlugin(target);
    break;
  case 'new-theme':
    newTheme(target, flags);
    break;
  case 'check-theme':
    await checkTheme(target);
    break;
  case 'pack-theme':
    await packTheme(target, positional[1]);
    break;
  default:
    usage();
}
