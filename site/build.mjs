// Builds the userscripts site into _site/.
// Every *.user.js file at the top of the repo or in scripts/ gets a card with an Install button.
// The published copy gets @downloadURL and @updateURL, so Tampermonkey and Violentmonkey keep it updated.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '_site');
const repo = process.env.GITHUB_REPOSITORY || 'mofdabo/dgg-multistream';
const [owner, name] = repo.split('/');
const baseUrl = (process.env.SITE_URL || `https://${owner.toLowerCase()}.github.io/${name}`).replace(/\/$/, '');

const sources = ['.', 'scripts']
  .map((d) => join(root, d))
  .filter((d) => existsSync(d))
  .flatMap((d) => readdirSync(d).filter((f) => f.endsWith('.user.js')).map((f) => join(d, f)));

function parseMeta(code) {
  const block = code.match(/\/\/\s*==UserScript==([\s\S]*?)\/\/\s*==\/UserScript==/);
  if (!block) return null;
  const meta = {};
  for (const line of block[1].split('\n')) {
    const m = line.match(/^\s*\/\/\s*@(\S+)\s*(.*?)\s*$/);
    if (m) (meta[m[1]] ||= []).push(m[2]);
  }
  return { meta, block: block[0] };
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);

// Turn match patterns into short, readable site names.
function sites(matches) {
  const hosts = matches.map((m) => {
    const u = m.replace(/^\*?:?\/\//, '').replace(/^https?:\/\//, '');
    const [host, ...path] = u.split('/');
    return host.replace(/^www\./, '').replace(/^\*\./, '') + (path.join('/').replace(/\*$/, '') ? '/' + path.join('/').replace(/\*$/, '') : '');
  });
  return [...new Set(hosts)];
}

rmSync(out, { recursive: true, force: true });
mkdirSync(out, { recursive: true });

const scripts = [];
for (const file of sources) {
  const code = readFileSync(file, 'utf8');
  const parsed = parseMeta(code);
  if (!parsed) { console.warn(`skipped ${file}: no ==UserScript== block`); continue; }
  const { meta, block } = parsed;
  const fileName = basename(file);
  const url = `${baseUrl}/${fileName}`;
  // Replace any existing update lines with ones that point at this site.
  const lines = block.split('\n').filter((l) => !/@(downloadURL|updateURL)\b/.test(l));
  const end = lines.findIndex((l) => /==\/UserScript==/.test(l));
  lines.splice(end, 0, `// @downloadURL  ${url}`, `// @updateURL    ${url}`);
  writeFileSync(join(out, fileName), code.replace(block, lines.join('\n')));
  scripts.push({
    fileName,
    url,
    name: meta.name?.[0] || fileName,
    version: meta.version?.[0] || '',
    description: meta.description?.[0] || '',
    sites: sites([...(meta.match || []), ...(meta.include || [])]),
    source: `https://github.com/${repo}/blob/main/${file.slice(root.length + 1)}`,
  });
}
scripts.sort((a, b) => a.name.localeCompare(b.name));

const cards = scripts.map((s) => `
      <article class="card">
        <header>
          <h2>${esc(s.name)}</h2>
          ${s.version ? `<span class="version">v${esc(s.version)}</span>` : ''}
        </header>
        <p>${esc(s.description)}</p>
        ${s.sites.length ? `<p class="sites">Runs on ${s.sites.map((x) => `<code>${esc(x)}</code>`).join(' ')}</p>` : ''}
        <div class="actions">
          <a class="button primary" href="${esc(s.fileName)}">Install</a>
          <a class="button" href="${esc(s.source)}">Source</a>
        </div>
      </article>`).join('\n');

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Userscripts</title>
  <meta name="description" content="Userscripts for destiny.gg and friends. Install with Tampermonkey or Violentmonkey.">
  <style>
    :root { color-scheme: dark; --bg: #0e0e10; --panel: #18181b; --line: #2a2a30; --text: #e7e7ea; --dim: #9a9aa3; --accent: #3e8ef7; }
    * { box-sizing: border-box; }
    body { margin: 0; background: var(--bg); color: var(--text); font: 16px/1.55 system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
    main { max-width: 760px; margin: 0 auto; padding: 56px 20px 80px; }
    h1 { font-size: 28px; margin: 0 0 8px; letter-spacing: -0.01em; }
    .lede { color: var(--dim); margin: 0 0 32px; }
    .card { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 20px 22px; margin-bottom: 16px; }
    .card header { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
    .card h2 { font-size: 19px; margin: 0; }
    .version { color: var(--dim); font: 13px ui-monospace, "JetBrains Mono", monospace; }
    .card p { margin: 8px 0 0; }
    .sites { color: var(--dim); font-size: 14px; }
    code { font: 13px ui-monospace, "JetBrains Mono", monospace; background: #222227; border: 1px solid var(--line); border-radius: 4px; padding: 1px 5px; }
    .actions { display: flex; gap: 10px; margin-top: 16px; }
    .button { display: inline-block; padding: 8px 16px; border-radius: 6px; border: 1px solid var(--line); color: var(--text); text-decoration: none; font-weight: 600; font-size: 14px; }
    .button:hover { border-color: #44444c; background: #202024; }
    .button.primary { background: var(--accent); border-color: var(--accent); color: #fff; }
    .button.primary:hover { background: #2f7de6; }
    .help { margin-top: 40px; color: var(--dim); font-size: 15px; }
    .help h3 { color: var(--text); font-size: 16px; margin: 0 0 8px; }
    .help ol { padding-left: 20px; margin: 0; }
    .help li { margin-bottom: 6px; }
    a { color: var(--accent); }
  </style>
</head>
<body>
  <main>
    <h1>Userscripts</h1>
    <p class="lede">Small add-ons for destiny.gg and the sites around it. They update themselves once installed.</p>
${cards || '    <p>No scripts yet.</p>'}
    <section class="help">
      <h3>How to install</h3>
      <ol>
        <li>Install <a href="https://www.tampermonkey.net/">Tampermonkey</a> or <a href="https://violentmonkey.github.io/">Violentmonkey</a> in your browser.</li>
        <li>On Chrome or Edge, turn on <strong>Developer Mode</strong> on the extensions page, and Tampermonkey's <strong>Allow User Scripts</strong> setting.</li>
        <li>Click <strong>Install</strong> on a script above, then confirm in the tab that opens.</li>
      </ol>
      <p>Unofficial. Not affiliated with destiny.gg.</p>
    </section>
  </main>
</body>
</html>
`;
writeFileSync(join(out, 'index.html'), html);
writeFileSync(join(out, '.nojekyll'), '');
console.log(`built ${scripts.length} script(s) into _site/ for ${baseUrl}`);
