// Builds the userscripts site into _site/.
// Every *.user.js file at the top of the repo or in scripts/ gets a card with an Install button.
// A drawing in site/previews/<script name>.svg shows on its card; without one, the card shows its name.
// The published copy gets @downloadURL and @updateURL, so Tampermonkey and Violentmonkey keep it updated.
import { readdirSync, readFileSync, writeFileSync, mkdirSync, rmSync, existsSync, cpSync } from 'node:fs';
import { join, basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, '_site');
const repo = process.env.GITHUB_REPOSITORY || 'mofdabo/userscripts';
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
    const rest = path.join('/').replace(/\/?\*?$/, '');
    return host.replace(/^www\./, '').replace(/^\*\./, '') + (rest ? '/' + rest : '');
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
  const preview = join(root, 'site', 'previews', fileName.replace(/\.user\.js$/, '.svg'));
  scripts.push({
    preview: existsSync(preview) ? readFileSync(preview, 'utf8') : '',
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

// Keep hyphenated words like Multi-Stream on one line.
const unbroken = (s) => esc(s).replace(/\S+-\S+/g, '<span class="unbroken">$&</span>');

const cards = scripts.map((s) => `
        <article class="card">
          <div class="card-text">
            <h2 class="display">${unbroken(s.name)}${s.version ? ` <span class="tag version">v${esc(s.version)}</span>` : ''}</h2>
            <p>${esc(s.description)}</p>
            ${s.sites.length ? `<div class="runs">Runs on<ul>${s.sites.map((x) => `<li class="tag">${esc(x)}</li>`).join('')}</ul></div>` : ''}
            <div class="actions">
              <a class="button primary" href="${esc(s.fileName)}" aria-label="Install ${esc(s.name)}">Install</a>
              <a class="button" href="${esc(s.source)}" aria-label="Source of ${esc(s.name)}">Source</a>
            </div>
          </div>
          ${s.preview ? `<div class="preview">${s.preview}</div>` : `<div class="preview preview-name display" aria-hidden="true">${esc(s.name)}</div>`}
        </article>`).join('\n');

const home = 'https://mdabo.me';
const links = ['About', 'Dashboard', 'Blog', 'Projects', 'Games', 'Contact']
  .map((l) => `<a href="${home}/${l.toLowerCase()}">${l}</a>`).join('');
const css = readFileSync(join(root, 'site', 'style.css'), 'utf8');
const description = 'Small scripts that add features to the websites I use. Install with Tampermonkey or Violentmonkey.';

const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Userscripts | M. Dabo</title>
  <meta name="description" content="${description}">
  <meta property="og:title" content="Userscripts by M. Dabo">
  <meta property="og:description" content="${description}">
  <meta property="og:url" content="${esc(baseUrl)}/">
  <meta name="theme-color" content="#f4f3ef">
  <link rel="icon" type="image/svg+xml" href="assets/favicon.svg">
  <link rel="preload" href="assets/anton.woff2" as="font" type="font/woff2" crossorigin>
  <style>
${css}  </style>
  <script>
    // Light unless the visitor chose dark, like mdabo.me. Runs before paint, so there's no flash.
    function setTheme(dark) {
      document.documentElement.classList.toggle('dark', dark);
      document.querySelector('meta[name="theme-color"]').content = dark ? '#121311' : '#f4f3ef';
    }
    try { setTheme(localStorage.getItem('theme') === 'dark'); } catch {}
  </script>
</head>
<body>
  <a class="skip" href="#main">Skip to content</a>
  <header class="top">
    <div class="wrap">
      <a class="home" href="${home}"><img src="assets/robot-logo.webp" width="44" height="44" alt="">mdabo.me</a>
      <nav class="links" aria-label="mdabo.me">${links}</nav>
      <div class="tools">
        <button class="icon-button" id="theme" type="button" aria-label="Switch between light and dark">
          <svg class="moon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/></svg>
          <svg class="sun" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="5"/><path d="M12 1v2M12 21v2M4.2 4.2l1.4 1.4M18.4 18.4l1.4 1.4M1 12h2M21 12h2M4.2 19.800l1.4-1.4M18.4 5.600l1.4-1.4"/></svg>
        </button>
        <a class="button" href="https://github.com/${esc(repo)}">GitHub</a>
      </div>
    </div>
  </header>
  <main id="main">
    <div class="first">
      <header class="page-header">
        <div class="wrap">
          <div>
            <p class="eyebrow">Browser add-ons</p>
            <h1 class="display">Userscripts</h1>
          </div>
          <p class="blurb">Small scripts that add features to the websites I use. They update themselves once installed.</p>
        </div>
      </header>
      <div class="wrap scripts">
${cards || '        <p>No scripts yet.</p>'}
      </div>
    </div>
    <section class="band">
      <div class="wrap">
        <h2 class="display">How to install</h2>
        <ol class="steps">
          <li><span class="display" aria-hidden="true">1</span><p>Install <a href="https://www.tampermonkey.net/">Tampermonkey</a> or <a href="https://violentmonkey.github.io/">Violentmonkey</a> in your browser.</p></li>
          <li><span class="display" aria-hidden="true">2</span><p>On Chrome or Edge, turn on <strong>Developer Mode</strong> on the extensions page, and Tampermonkey's <strong>Allow User Scripts</strong> setting.</p></li>
          <li><span class="display" aria-hidden="true">3</span><p>Click <strong>Install</strong> on a script above, then confirm in the tab that opens.</p></li>
        </ol>
      </div>
    </section>
  </main>
  <footer>
    <div class="wrap">
      <div>
        <p class="display">M. Dabo</p>
        <p>Unofficial. Not affiliated with the sites these scripts run on.</p>
      </div>
      <nav class="links" aria-label="Footer">${links}</nav>
    </div>
  </footer>
  <script>
    document.getElementById('theme').addEventListener('click', () => {
      const dark = !document.documentElement.classList.contains('dark');
      setTheme(dark);
      try { localStorage.setItem('theme', dark ? 'dark' : 'light'); } catch {}
    });
  </script>
</body>
</html>
`;
cpSync(join(root, 'site', 'assets'), join(out, 'assets'), { recursive: true });
writeFileSync(join(out, 'index.html'), html);
writeFileSync(join(out, '.nojekyll'), '');
console.log(`built ${scripts.length} script(s) into _site/ for ${baseUrl}`);
