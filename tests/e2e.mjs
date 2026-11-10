// End-to-end tests for dgg-multistream.user.js against the live destiny.gg/bigscreen page.
// Runs in the installed Microsoft Edge via playwright-core and injects the userscript file
// from disk after the page loads (the same moment Tampermonkey's @run-at document-idle would).
//
//   npm test            (headless)
//   HEADED=1 npm test   (watch it run)

import { chromium } from 'playwright-core';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import fs from 'node:fs';

const SCRIPT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'dgg-multistream.user.js');
const BASE = 'https://www.destiny.gg/bigscreen';
const headed = !!process.env.HEADED;

// ---------- tiny harness ----------
const results = [];
let current = '';
async function test(name, fn) {
  current = name;
  const t0 = Date.now();
  try {
    await fn();
    results.push({ name, ok: true, ms: Date.now() - t0 });
    console.log(`  ✓ ${name}`);
  } catch (e) {
    results.push({ name, ok: false, ms: Date.now() - t0, err: e.message });
    console.log(`  ✗ ${name}\n      ${e.message.split('\n').join('\n      ')}`);
  }
}
function assert(cond, msg) { if (!cond) throw new Error(msg); }
function eq(a, b, msg) {
  const A = JSON.stringify(a), B = JSON.stringify(b);
  if (A !== B) throw new Error(`${msg}\n      expected ${B}\n      got      ${A}`);
}
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
async function until(fn, msg, timeout = 8000) {
  const end = Date.now() + timeout;
  let last;
  while (Date.now() < end) {
    last = await fn();
    if (last) return last;
    await sleep(150);
  }
  throw new Error(`timed out: ${msg}`);
}

// ---------- page helpers ----------
const browser = await chromium.launch({ channel: 'msedge', headless: !headed, args: ['--autoplay-policy=no-user-gesture-required'] });
const context = await browser.newContext({ viewport: { width: 1400, height: 900 } });
const page = await context.newPage();
const dialogs = [];
page.on('dialog', async (d) => { const answer = dialogs.shift(); answer == null ? await d.dismiss() : await d.accept(answer); });
const pageErrors = [];
page.on('pageerror', (e) => { if (/dggm|dggMulti/.test(e.stack || e.message)) pageErrors.push(e.message); });

async function inject() {
  await page.addScriptTag({ path: SCRIPT });
  await page.waitForFunction(() => !!window.dggMulti);
}
// Tampermonkey also runs the script inside YouTube embeds (its second @match). YouTube's CSP and
// Trusted Types block <script> tags there, so evaluate the file in each YouTube frame directly.
const SCRIPT_SRC = fs.readFileSync(SCRIPT, 'utf8');
const ytFrames = () => page.frames().filter((f) => /^https:\/\/www\.youtube\.com\/embed\//.test(f.url()));
async function injectYouTube(minFrames = 1) {
  await until(() => ytFrames().length >= minFrames, `${minFrames} YouTube frame(s)`, 15000);
  for (const f of ytFrames()) await f.evaluate(SCRIPT_SRC).catch(() => {});
  for (const f of ytFrames()) await f.waitForFunction(() => !!document.querySelector('.ks'), null, { timeout: 20000 });
}
const ytFrame = (id) => page.frames().find((f) => f.url().startsWith(`https://www.youtube.com/embed/${id}`));
async function open(hash = '', { clear = true } = {}) {
  if (clear) {
    await page.goto(BASE, { waitUntil: 'domcontentloaded' });
    await page.evaluate(() => Object.keys(localStorage).filter((k) => k.startsWith('dggMulti.')).forEach((k) => localStorage.removeItem(k)));
  }
  await page.goto('about:blank');
  await page.goto(BASE + hash, { waitUntil: 'domcontentloaded' });
  await page.waitForSelector('#embed');
  await page.waitForSelector('#control-buttons');
  await page.waitForFunction(() => {
    const f = document.querySelector('#chat-wrap iframe');
    return f && f.contentDocument && f.contentDocument.querySelector('#chat-win-main');
  }, null, { timeout: 30000 });
  if (hash) await page.waitForSelector('#embed > iframe.embed-frame', { timeout: 15000 });
  await inject();
}
const chat = () => page.frameLocator('#chat-wrap iframe');
// Puts a real, clickable embed link into the chat iframe (as a chat message would render it).
async function chatLink(key) {
  const f = page.frames().find((fr) => fr.url().includes('/embed/chat'));
  await f.evaluate((key) => {
    document.getElementById('dggm-test-link')?.remove();
    const a = document.createElement('a');
    a.id = 'dggm-test-link';
    a.href = 'https://www.destiny.gg/bigscreen#' + key;
    a.target = '_top';
    a.className = 'externallink bookmarklink';
    a.textContent = '#' + key;
    Object.assign(a.style, { position: 'fixed', top: '60px', left: '10px', zIndex: 99999, background: '#fff', color: '#000', padding: '6px' });
    document.body.appendChild(a);
  }, key);
  return chat().locator('#dggm-test-link');
}
const state = () => page.evaluate(() => {
  const tiles = [...(window.dggMulti.root || document).querySelectorAll('.dggm-tile')].map((t) => ({
    key: t.dataset.key,
    src: t.querySelector('iframe').src,
    col: t.style.gridColumn,
    row: t.style.gridRow,
    audio: t.classList.contains('dggm-tile--audio'),
    compact: t.classList.contains('dggm-tile--compact'),
    tiny: t.classList.contains('dggm-tile--tiny'),
    name: t.querySelector('.dggm-info__name-text')?.textContent,
    meta: t.querySelector('.dggm-info__meta')?.textContent,
  }));
  const native = document.querySelector('#embed > iframe.embed-frame');
  const g = (window.dggMulti.root || document).querySelector('.dggm-grid');
  const btn = (txt) => [...document.querySelectorAll('.dggm-page-btn')].find((b) => b.textContent.includes(txt));
  return {
    list: window.dggMulti.list,
    tiles,
    hash: location.hash,
    native: native ? native.getAttribute('src') : null,
    active: document.getElementById('embed').classList.contains('dggm-active'),
    gridCols: g?.style.gridTemplateColumns, gridRows: g?.style.gridTemplateRows,
    singleShown: btn('Exit Grid') ? btn('Exit Grid').style.display !== 'none' : null,
    count: (() => { const c = document.querySelector('.dggm-count'); return c && c.style.display !== 'none' ? c.textContent : null; })(),
    labels: Object.fromEntries([...(window.dggMulti.root || document).querySelectorAll('.dggm-tile')].map((t) => [t.dataset.key,
      [...t.querySelectorAll('.dggm-bar__right button')].filter((b) => !b.hidden).map((b) => b.querySelector('.dggm-btn-text')?.textContent || b.getAttribute('aria-label'))])),
    sliders: Object.fromEntries([...(window.dggMulti.root || document).querySelectorAll('.dggm-tile')].map((t) => [t.dataset.key, !t.querySelector('.dggm-slider').hidden])),
    focus: (() => { const g2 = (window.dggMulti.root || document).querySelector('.dggm-grid'); if (!g2 || !/3fr/.test(g2.style.gridTemplateColumns + g2.style.gridTemplateRows)) return null;
      return [...(window.dggMulti.root || document).querySelectorAll('.dggm-tile')].find((t) => t.style.gridRow === '1 / -1' || t.style.gridColumn === '1 / -1')?.dataset.key ?? null; })(),
    title: document.getElementById('control-title')?.textContent.trim(),
  };
});
const currentHashKeyOf = (u) => (new URL(u).hash.match(/^#([a-z-]+\/[^?#]+)/i) || [])[1];
const player = (key) => page.evaluate((k) => window.dggMulti.player(k), key);
// Add Stream popover: type into its field and submit; returns the error it shows ('' when added).
async function addViaPopover(text) {
  if (!(await page.locator('.dggm-pop').isVisible().catch(() => false))) await pageBtn('Add Stream').click();
  const input = page.locator('.dggm-pop .dggm-input');
  await input.fill(text);
  await input.press('Enter');
  await sleep(300);
  return (await page.locator('.dggm-pop__error').textContent()).trim();
}
async function closePopover() { if (await page.locator('.dggm-pop').isVisible().catch(() => false)) await page.keyboard.press('Escape'); }
// Puts keyboard focus on the page itself (not a player or chat), like clicking an empty spot.
async function focusPage() { await page.locator('#control-title').click(); }
// Open a tile's controls the way a person does: move the pointer onto its corner handle.
async function openBar(key) {
  const hb = await page.locator(`.dggm-tile[data-key="${key}"] .dggm-handle`).boundingBox();
  await page.mouse.move(hb.x + hb.width / 2, hb.y + hb.height / 2, { steps: 3 });
  await until(() => page.locator(`.dggm-tile[data-key="${key}"] .dggm-bar`).evaluate((b) => getComputedStyle(b).opacity === '1'), `bar for ${key} opens`, 2000);
}
const tileBtn = (key, kind) => page.locator(`.dggm-tile[data-key="${key}"] ${{ audio: '.dggm-btn-audio', focus: '.dggm-btn-focus', main: '.dggm-btn-main', remove: '.dggm-icon-btn--remove', slider: '.dggm-slider' }[kind]}`);
async function clickTileBtn(key, kind) { await openBar(key); await tileBtn(key, kind).click(); }
// Snapshot of the tile players: each iframe gets a permanent tag (to spot recreated players) and
// we record its current address (to spot reloads). Compare two snapshots with `reloaded`.
const tileIds = () => page.evaluate(() => [...(window.dggMulti.root || document).querySelectorAll('.dggm-tile')].map((t) => {
  const f = t.querySelector('iframe');
  if (!f.dataset.testId) f.dataset.testId = Math.random().toString(36).slice(2, 8);
  return { key: t.dataset.key, id: f.dataset.testId, src: f.src };
}));
// Keys whose player was recreated or reloaded between two snapshots (only keys present in both).
const reloaded = (before, after) => after.filter((a) => { const b = before.find((x) => x.key === a.key); return b && (b.id !== a.id || b.src !== a.src); }).map((a) => a.key).sort();
const toastShown = (text) => until(() => page.evaluate((t) => [...document.querySelectorAll('.dggm-toast')].some((e) => e.textContent.includes(t)), text), `toast "${text}"`, 3000);
const pageBtn = (txt) => page.locator('.dggm-page-btn', { hasText: txt });
const isMuted = (src) => /[?&](muted=true|mute=1)/.test(src);

// ======================================================================
console.log(`\nDGG multi-stream e2e  (Edge, ${headed ? 'headed' : 'headless'})\n`);

await open('#twitch/xqc');

await test('page buttons sit after the site\'s own buttons, using the site\'s button classes', async () => {
  const order = await page.$$eval('#control-buttons button, #control-buttons a', (els) => els.map((e) => ({ text: e.innerText.trim().replace(/\s+/g, ' '), cls: e.className, shown: getComputedStyle(e).display !== 'none' })));
  const names = order.map((o) => o.text);
  const iSub = names.indexOf('Subscribe'), iAdd = names.indexOf('Add Stream');
  assert(iSub === 0, `Subscribe should stay first, got ${names.join(', ')}`);
  assert(iAdd > names.indexOf('Close Embed'), `our buttons should come after the site's, got ${names.join(', ')}`);
  for (const t of ['Add Stream', 'Exit Grid']) {
    const o = order.find((x) => x.text === t);
    assert(o && /\bbutton\b/.test(o.cls) && /button--secondary/.test(o.cls), `${t} should use .button.button--secondary`);
  }
  assert(!order.find((x) => x.text === 'Exit Grid').shown, 'Exit Grid hidden while no grid');
  const s = await state();
  eq(s.count, null, 'no counter yet');
  assert(!names.includes('Click to Add'), 'no Click to Add button');
  eq(await page.locator('.dggm-hint').count(), 0, 'no hint line under the title');
});

await test('plain click on an embed link keeps the site\'s default (replace player)', async () => {
  const link = await chatLink('kick/destiny');
  await link.click();
  await until(async () => (await state()).hash === '#kick/destiny', 'hash to change');
  await until(() => page.evaluate(() => /player\.kick\.com\/destiny/.test(document.querySelector('#embed > iframe.embed-frame')?.src || '')), 'site player switched to kick/destiny', 10000);
  const s = await state();
  eq(s.list, [], 'no grid should be created');
  assert(!s.active, 'grid should not be active');
});

await test('Shift+click adds the stream next to the current one', async () => {
  const link = await chatLink('twitch/xqc');
  await link.click({ modifiers: ['Shift'] });
  await until(async () => (await state()).tiles.length === 2, '2 tiles');
  const s = await state();
  eq(s.list, ['kick/destiny', 'twitch/xqc'], 'list');
  eq(s.hash, '#kick/destiny', 'hash unchanged by the shift-click');
  assert(s.active, 'grid active');
  eq(s.native, 'about:blank', 'site player blanked');
  assert(!isMuted(s.tiles[0].src) && s.tiles[0].audio, 'first stream has the audio');
  assert(isMuted(s.tiles[1].src) && !s.tiles[1].audio, 'second stream muted');
  eq(s.tiles[1].src, 'https://player.twitch.tv/?channel=xqc&parent=www.destiny.gg&parent=stage.destiny.gg&muted=true', 'twitch src');
  assert(s.singleShown, 'Exit Grid visible while grid is up');
  eq(s.count, '2/4', 'Add Stream shows how many streams are in the grid');
  eq([s.gridCols, s.gridRows], ['1fr 1fr', '1fr'], '2 streams side by side');
  eq(s.tiles.map((t) => [t.name.toLowerCase(), t.meta]), [['destiny', 'Kick'], ['xqc', 'Twitch']], 'channel info in the bars');
  eq(s.labels, { 'kick/destiny': ['Listening', 'Enlarge', 'Remove from grid'], 'twitch/xqc': ['Listen', 'Enlarge', 'Main', 'Remove from grid'] }, 'buttons say what they do (Main only on non-main streams)');
  await toastShown('Added');
});

await test('chat marks embed links already in the grid, and says how to add the rest', async () => {
  const f = page.frames().find((fr) => fr.url().includes('/embed/chat'));
  const mark = (key) => f.evaluate((key) => {
    document.getElementById('dggm-test-link')?.remove();
    const a = document.createElement('a');
    a.id = 'dggm-test-link'; a.className = 'embed-button'; a.target = '_top';
    a.href = 'https://www.destiny.gg/bigscreen#' + key; a.textContent = '📺';
    document.body.appendChild(a); // arrives like a new chat message
    return new Promise((r) => setTimeout(() => r({ inGrid: a.classList.contains('dggm-in-grid'), title: a.title, outline: getComputedStyle(a).outlineStyle === 'none' ? 'none' : getComputedStyle(a).outlineColor }), 400));
  }, key);
  eq(await mark('twitch/xqc'), { inGrid: true, title: 'In your grid', outline: 'rgb(0, 144, 255)' }, 'link to a stream in the grid is outlined');
  eq(await mark('kick/itspagi'), { inGrid: false, title: 'Shift+click to add to your grid', outline: 'none' }, 'other embed links explain Shift+click');
});

await test('edge tab shows who has sound and opens the bar, clear of the players\' own controls', async () => {
  const bar = page.locator('.dggm-tile[data-key="twitch/xqc"] .dggm-bar');
  const opacity = () => bar.evaluate((b) => getComputedStyle(b).opacity);
  await page.mouse.move(5, 5);
  eq(await opacity(), '1', 'bar peeks right after the stream is added');
  await until(async () => (await opacity()) === '0', 'bar hides after the peek', 5000);
  // Let the cross-origin players finish loading, which is when :hover on the tile stops working.
  await sleep(4000);
  const handles = await page.$$eval('.dggm-handle', (hs) => hs.map((h) => ({
    key: h.closest('.dggm-tile').dataset.key, opacity: getComputedStyle(h).opacity, color: getComputedStyle(h).color,
    icon: h.querySelectorAll('line').length ? 'muted' : 'sound' })));
  eq(handles, [
    { key: 'kick/destiny', opacity: '1', color: 'rgb(237, 238, 240)', icon: 'sound' },
    { key: 'twitch/xqc', opacity: '0.75', color: 'rgb(119, 123, 132)', icon: 'muted' },
  ], 'handles are always visible: bright speaker on the stream you hear, dim muted icon on the rest');
  const tileBox = await page.locator('.dggm-tile[data-key="twitch/xqc"]').boundingBox();
  const hit = await page.evaluate(([x, y]) => (window.dggMulti.root || document).elementFromPoint(x, y)?.tagName, [tileBox.x + tileBox.width / 2, tileBox.y + tileBox.height / 2]);
  eq(hit, 'IFRAME', 'centre of the tile is the player itself (still clickable)');
  const topLeft = await page.evaluate(([x, y]) => (window.dggMulti.root || document).elementFromPoint(x, y)?.tagName, [tileBox.x + tileBox.width / 2, tileBox.y + 20]);
  eq(topLeft, 'IFRAME', 'the hidden bar does not block the top of the player');
  await openBar('twitch/xqc');
  const barBox = await bar.boundingBox();
  assert(barBox.x + barBox.width > tileBox.x + tileBox.width - 20 && barBox.width < tileBox.width - 16, 'bar is a pill at the right edge, not full width');
  // Players keep their own controls in the corners and along the top and bottom (YouTube's mute/CC/settings,
  // Twitch's LIVE badge, Kick's HD link, progress bars): our tab and bar stay in the middle band.
  for (const k of ['kick/destiny', 'twitch/xqc']) {
    const tb = await page.locator(`.dggm-tile[data-key="${k}"]`).boundingBox();
    const hb = await page.locator(`.dggm-tile[data-key="${k}"] .dggm-handle`).boundingBox();
    assert(Math.abs(hb.x + hb.width - (tb.x + tb.width)) <= 1, `${k}: tab sits on the right edge`);
    assert(hb.y > tb.y + tb.height * 0.25 && hb.y + hb.height < tb.y + tb.height * 0.75, `${k}: tab is in the middle band, got ${JSON.stringify(hb)} in ${JSON.stringify(tb)}`);
  }
  assert(barBox.y > tileBox.y + tileBox.height * 0.25 && barBox.y + barBox.height < tileBox.y + tileBox.height * 0.75, 'open bar is in the middle band too');
  const st = await bar.evaluate((b) => {
    const c = getComputedStyle(b);
    const btn = b.querySelector('.dggm-icon-btn');
    const name = b.querySelector('.dggm-info__name');
    return { bg: c.backgroundColor, border: c.borderTopColor, bw: c.borderTopWidth, radius: c.borderTopLeftRadius,
      btnH: getComputedStyle(btn).height, btnR: getComputedStyle(btn).borderTopLeftRadius, mono: getComputedStyle(name).fontFamily, weight: getComputedStyle(name).fontWeight };
  });
  eq([st.bg, st.border, st.bw, st.radius], ['rgb(24, 25, 27)', 'rgb(54, 58, 63)', '1px', '8px'], 'bar surface/border/radius (libstiny tokens)');
  assert(/JetBrains Mono/.test(st.mono) && st.weight === '700', `channel name in bold mono, got ${st.mono} ${st.weight}`);
  const listenBtn = tileBtn('twitch/xqc', 'audio');
  await listenBtn.hover();
  await until(() => listenBtn.evaluate((b) => getComputedStyle(b, '::after').opacity === '1'), 'tooltip appears', 2000);
  const tip = await listenBtn.evaluate((b) => { const c = getComputedStyle(b, '::after'); return [c.content, c.backgroundColor, c.color]; });
  eq(tip, ['"Hear this stream instead, muting the other (key 2)"', 'rgb(237, 238, 240)', 'rgb(17, 17, 19)'], 'tooltip explains the button and its key, kickstiny colours');
  const look = await listenBtn.evaluate((b) => [getComputedStyle(b).backgroundColor, getComputedStyle(b).color, getComputedStyle(b).height]);
  eq(look, ['rgb(46, 49, 53)', 'rgb(237, 238, 240)', '32px'], 'labelled button: hover fill #2e3135, full-strength text, small button height');
  const remove = tileBtn('twitch/xqc', 'remove');
  await remove.hover();
  await until(() => remove.evaluate((b) => getComputedStyle(b).color === 'rgb(229, 72, 77)'), 'remove turns red on hover', 2000);
  await page.mouse.move(5, 5);
  await until(async () => (await opacity()) === '0', 'bar closes when the pointer leaves', 2000);
});

await test('Shift+click a third stream: existing players keep playing', async () => {
  let s;
  const before = await tileIds();
  const link = await chatLink('kick/itspagi');
  await link.click({ modifiers: ['Shift'] });
  await until(async () => (await state()).tiles.length === 3, '3 tiles');
  s = await state();
  eq(s.list, ['kick/destiny', 'twitch/xqc', 'kick/itspagi'], 'list');
  eq(s.hash, '#kick/destiny', 'link click did not navigate');
  const after = await tileIds();
  eq(reloaded(before, after), [], 'existing players were not recreated or reloaded');
  eq([s.gridCols, s.gridRows], ['2fr 1fr', '1fr 1fr'], '3-stream layout: one big + two stacked');
  eq(s.tiles.map((t) => [t.col, t.row]), [['1', '1 / -1'], ['2', '1'], ['2', '2']], '3-stream placement');
});

await test('Add Stream popover: paste a link, inline errors, styled like the site', async () => {
  await pageBtn('Add Stream').click();
  const pop = page.locator('.dggm-pop');
  assert(await pop.isVisible(), 'popover opens');
  eq(await pageBtn('Add Stream').getAttribute('aria-expanded'), 'true', 'button shows it is open');
  eq(await page.evaluate(() => document.activeElement?.classList.contains('dggm-input')), true, 'cursor is in the link field');
  const look = await pop.evaluate((p) => { const c = getComputedStyle(p); return [c.backgroundColor, c.borderTopColor, c.borderTopLeftRadius]; });
  eq(look, ['rgb(24, 25, 27)', 'rgb(54, 58, 63)', '12px'], 'popover uses the libstiny surface, border and radius');
  const popBox = await pop.boundingBox();
  assert(popBox.y >= 0 && popBox.y + popBox.height <= 900, `popover fits on screen: ${JSON.stringify(popBox)}`);
  eq(await addViaPopover('not a stream'), "That doesn't look like a Twitch, Kick, YouTube, Rumble or Vimeo stream", 'bad input explained inline');
  eq((await state()).list.length, 3, 'nothing added for bad input');
  eq(await addViaPopover('https://www.youtube.com/watch?v=dQw4w9WgXcQ'), '', 'pasted YouTube link accepted');
  await until(async () => (await state()).tiles.length === 4, '4 tiles');
  eq(await page.locator('.dggm-pop .dggm-input').inputValue(), '', 'field clears after adding');
  await closePopover();
  assert(!(await pop.isVisible()), 'Esc closes the popover');
  const s = await state();
  eq(s.list[3], 'youtube/dQw4w9WgXcQ', 'youtube key parsed from URL');
  const yt = new URL(s.tiles[3].src);
  eq([yt.origin + yt.pathname, yt.searchParams.get('mute'), yt.searchParams.get('enablejsapi'), yt.searchParams.get('origin')],
    ['https://www.youtube.com/embed/dQw4w9WgXcQ', '1', '1', 'https://www.destiny.gg'], 'youtube src: starts muted, player API enabled');
  eq([s.gridCols, s.gridRows], ['1fr 1fr', '1fr 1fr'], '2x2 layout');
  eq(s.tiles.map((t) => [t.col, t.row]), [['1', '1'], ['2', '1'], ['1', '2'], ['2', '2']], '2x2 placement');
  assert(s.tiles.every((t) => t.compact), 'small tiles use the compact bar');
  eq(s.count, '4/4', 'counter shows the grid is full');
  const fits = await page.$$eval('.dggm-tile', (ts) => ts.every((t) => t.querySelector('.dggm-bar').offsetWidth <= t.clientWidth - 4));
  assert(fits, 'every bar fits inside its tile');
});

await test('YouTube tiles show the video title, not its ID', async () => {
  const yt = await until(async () => { const t = (await state()).tiles.find((x) => x.key === 'youtube/dQw4w9WgXcQ'); return /Rick Astley/.test(t.name) && t; }, 'video title loads', 8000);
  assert(/Never Gonna Give You Up/.test(yt.name), `title shown, got "${yt.name}"`);
  const full = await page.locator('.dggm-tile[data-key="youtube/dQw4w9WgXcQ"] .dggm-bar__left').getAttribute('title');
  assert(/Rick Astley/.test(full) && full.includes(' · '), `full title and channel on hover, got "${full}"`);
});

await test('duplicates, the 4-stream cap and blocked streams are refused', async () => {
  const link = await chatLink('twitch/xqc');
  await link.click({ modifiers: ['Shift'] });
  await toastShown('Already in the grid');
  eq(await addViaPopover('twitch/xqc'), 'Already in your grid', 'duplicate explained in the popover');
  eq(await addViaPopover('twitch/kaicenat'), 'Grid is full (4 streams max). Remove one first.', 'full grid explained in the popover');
  const disabled = await page.$$eval('.dggm-sug', (bs) => bs.every((b) => b.disabled));
  assert(disabled, 'suggestions are disabled while the grid is full');
  await closePopover();
  const banned = await until(() => page.evaluate(() => window.dggMulti.feed.banned.find((b) => b.platform === 'twitch')), 'banned list from the live feed', 10000);
  const err = await addViaPopover('twitch/' + banned.name);
  assert(err.startsWith('Blocked on bigscreen'), `banned stream refused with its reason, got "${err}"`);
  await closePopover();
  assert(!(await state()).list.includes('twitch/' + banned.name), 'banned stream not added');
});

await test('Kick has no player API: moving the sound there reloads only those two players', async () => {
  const before = await tileIds();
  await clickTileBtn('kick/itspagi', 'audio');
  const s = await state();
  const byKey = Object.fromEntries(s.tiles.map((t) => [t.key, t]));
  assert(byKey['kick/itspagi'].audio && !isMuted(byKey['kick/itspagi'].src), 'itspagi now has audio');
  assert(!byKey['kick/destiny'].audio && isMuted(byKey['kick/destiny'].src), 'destiny now muted');
  assert(isMuted(byKey['twitch/xqc'].src) && isMuted(byKey['youtube/dQw4w9WgXcQ'].src), 'others stay muted');
  eq(s.tiles.filter((t) => t.audio).length, 1, 'exactly one audio stream');
  const after = await tileIds();
  const changed = reloaded(before, after);
  eq(changed, ['kick/destiny', 'kick/itspagi'], 'only the two affected players reloaded');
  eq([s.labels['kick/itspagi'][0], s.labels['kick/destiny'][0]], ['Listening', 'Listen'], 'button text follows the sound');
  eq(await tileBtn('kick/itspagi', 'audio').getAttribute('aria-pressed'), 'true', 'Listening is shown as pressed');
  const handleIcons = await page.$$eval('.dggm-handle', (hs) => hs.map((h) => [h.closest('.dggm-tile').dataset.key, h.querySelectorAll('line').length ? 'muted' : 'sound']));
  eq(handleIcons.filter(([, i]) => i === 'sound').map(([k]) => k), ['kick/itspagi'], 'corner speaker moved to the stream you hear');
  eq(s.sliders['kick/itspagi'], false, 'no volume slider where the player cannot take one');
});

await test('Twitch and YouTube switch sound instantly, with no reload', async () => {
  // wait until both players have told us their audio state
  await until(async () => (await player('twitch/xqc'))?.ready && (await player('youtube/dQw4w9WgXcQ'))?.ready && 'muted' in (await player('youtube/dQw4w9WgXcQ')), 'players report state', 20000);
  const before = await tileIds();
  await clickTileBtn('youtube/dQw4w9WgXcQ', 'audio');
  await until(async () => (await player('youtube/dQw4w9WgXcQ')).muted === false, 'YouTube unmuted via its API', 5000);
  let after = await tileIds();
  eq(reloaded(before, after), ['kick/itspagi'], 'only the Kick player (no API) reloaded to mute; YouTube did not reload');
  const before2 = await tileIds();
  await clickTileBtn('twitch/xqc', 'audio');
  await until(async () => (await player('twitch/xqc')).muted === false && (await player('youtube/dQw4w9WgXcQ')).muted === true, 'Twitch unmuted and YouTube muted via their APIs', 5000);
  after = await tileIds();
  eq(reloaded(before2, after), [], 'Twitch ↔ YouTube switch reloaded nothing');
  const s = await state();
  eq(s.tiles.filter((t) => t.audio).map((t) => t.key), ['twitch/xqc'], 'exactly one stream has the sound');
});

await test('volume slider on the stream you hear sets the player volume', async () => {
  const s = await state();
  eq(Object.entries(s.sliders).filter(([, v]) => v).map(([k]) => k), ['twitch/xqc'], 'slider only on the stream you hear');
  await openBar('twitch/xqc');
  const slider = tileBtn('twitch/xqc', 'slider');
  await slider.fill('30');
  await until(async () => (await player('twitch/xqc')).volume === 30, 'Twitch volume follows the slider', 5000);
  eq(await page.evaluate(() => JSON.parse(localStorage.getItem('dggMulti.volumes'))['twitch/xqc']), 30, 'volume remembered');
  const box = await slider.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.wheel(0, -100);
  await until(async () => (await player('twitch/xqc')).volume === 35, 'mouse wheel on the slider nudges volume', 5000);
  await page.mouse.move(5, 5);
});

await test('focus makes one stream big; clicking again restores the grid', async () => {
  const before = await tileIds();
  await clickTileBtn('youtube/dQw4w9WgXcQ', 'focus');
  let s = await state();
  eq([s.gridCols, s.gridRows], ['3fr 1fr', 'repeat(3, 1fr)'], 'focus layout');
  eq(s.tiles.map((t) => [t.key, t.col, t.row]), [
    ['kick/destiny', '2', '1'], ['twitch/xqc', '2', '2'], ['kick/itspagi', '2', '3'], ['youtube/dQw4w9WgXcQ', '1', '1 / -1'],
  ], 'focused stream spans the left column');
  eq((await tileIds()).map((t) => t.id), before.map((t) => t.id), 'no player recreated by focusing');
  eq(s.labels['youtube/dQw4w9WgXcQ'][1], 'Shrink', 'focused stream offers Shrink');
  await sleep(300);
  const small = await page.$$eval('.dggm-tile', (ts) => ts.filter((t) => t.dataset.key !== 'youtube/dQw4w9WgXcQ').map((t) => ({
    narrow: t.classList.contains('dggm-tile--narrow'),
    textShown: [...t.querySelectorAll('.dggm-btn-text')].some((x) => getComputedStyle(x).display !== 'none'),
    named: [...t.querySelectorAll('.dggm-bar__right button')].every((b) => b.getAttribute('aria-label') && b.dataset.tip),
  })));
  assert(small.every((x) => x.narrow && !x.textShown && x.named), `small side tiles go icon-only but keep tooltips: ${JSON.stringify(small)}`);
  await clickTileBtn('youtube/dQw4w9WgXcQ', 'focus');
  s = await state();
  eq([s.gridCols, s.gridRows], ['1fr 1fr', '1fr 1fr'], 'back to 2x2');
  await clickTileBtn('youtube/dQw4w9WgXcQ', 'focus'); // leave focused for the persistence test
});

await test('Main moves a stream to slot 1 and the page title follows, without reloading', async () => {
  const before = await tileIds();
  await clickTileBtn('kick/itspagi', 'main');
  let s = await state();
  eq(s.list, ['kick/itspagi', 'kick/destiny', 'twitch/xqc', 'youtube/dQw4w9WgXcQ'], 'itspagi is now slot 1');
  eq(s.hash, '#kick/itspagi', 'address follows the main stream');
  await until(async () => /itspagi/i.test((await state()).title || ''), 'site title shows the main stream', 8000);
  eq(reloaded(before, await tileIds()), [], 'no player reloaded');
  await sleep(1500);
  const outside = await page.$$eval('#embed > iframe.embed-frame', (fs) => fs.map((f) => f.getAttribute('src')));
  assert(outside.every((x) => !x || x === 'about:blank'), `site player stays silent after the re-route, got ${outside}`);
  eq(s.labels['kick/itspagi'].includes('Main'), false, 'no Main button on the main stream');
  await page.evaluate(() => { window.dggMulti.main('twitch/xqc'); window.dggMulti.main('kick/destiny'); }); // restore order for the following tests
  s = await state();
  eq(s.list, ['kick/destiny', 'twitch/xqc', 'kick/itspagi', 'youtube/dQw4w9WgXcQ'], 'order restored');
});

await test('site\'s hidden player stays silent when the site re-routes in the background', async () => {
  await page.evaluate(() => window.dispatchEvent(new PopStateEvent('popstate', { state: null })));
  await sleep(3000);
  const frames = await page.$$eval('#embed iframe', (fs) => fs.map((f) => ({ inGrid: !!f.closest('.dggm-grid'), src: f.getAttribute('src') })));
  const outside = frames.filter((f) => !f.inGrid);
  assert(outside.every((f) => !f.src || f.src === 'about:blank'), `site player should stay blank, got ${JSON.stringify(outside)}`);
  eq(frames.filter((f) => f.inGrid).length, 4, 'grid untouched');
});

await test('grid, focus, audio and volume survive a page reload', async () => {
  await open('#kick/destiny', { clear: false });
  await until(async () => (await state()).tiles.length === 4, 'grid restored');
  const s = await state();
  eq(s.list, ['kick/destiny', 'twitch/xqc', 'kick/itspagi', 'youtube/dQw4w9WgXcQ'], 'list restored');
  eq(s.tiles.find((t) => t.audio)?.key, 'twitch/xqc', 'audio restored');
  eq(s.sliders['twitch/xqc'], true, 'volume slider back on the stream you hear');
  await until(async () => (await player('twitch/xqc'))?.volume === 35, 'saved volume re-applied to the player', 20000);
  eq(s.tiles.find((t) => t.col === '1' && t.row === '1 / -1')?.key, 'youtube/dQw4w9WgXcQ', 'focus restored');
  eq(s.native, 'about:blank', 'site player blanked');
});

await test('normal click on an embed link while the grid is up replaces stream 1 only', async () => {
  const before = await tileIds();
  const link = await chatLink('twitch/kaicenat');
  await link.click();
  await until(async () => (await state()).list[0] === 'twitch/kaicenat', 'stream 1 replaced');
  await sleep(1500); // let the site's own (async) re-render run
  const s = await state();
  eq(s.list, ['twitch/kaicenat', 'twitch/xqc', 'kick/itspagi', 'youtube/dQw4w9WgXcQ'], 'list');
  const after = await tileIds();
  const kept = after.filter((t) => t.key !== 'twitch/kaicenat');
  eq(reloaded(before, kept), [], 'other players untouched');
  const outside = await page.$$eval('#embed > iframe.embed-frame', (fs) => fs.map((f) => f.getAttribute('src')));
  assert(outside.every((x) => !x || x === 'about:blank'), `site player stays blank, got ${outside}`);
});

await test('removing streams; dropping to one hands back to the site player', async () => {
  for (const k of ['youtube/dQw4w9WgXcQ', 'twitch/kaicenat']) {
    await clickTileBtn(k, 'remove');
  }
  let s = await state();
  eq(s.list, ['twitch/xqc', 'kick/itspagi'], 'two left');
  eq([s.gridCols, s.gridRows], ['1fr 1fr', '1fr'], 'back to side by side');
  eq(s.tiles.find((t) => t.audio)?.key, 'twitch/xqc', 'audio stays with xqc');
  await clickTileBtn('twitch/xqc', 'remove');
  await until(async () => /player\.kick\.com\/itspagi/.test((await state()).native || ''), 'site player shows kick/itspagi', 10000);
  s = await state();
  eq([s.list, s.active, s.tiles.length, s.hash, s.singleShown], [[], false, 0, '#kick/itspagi', false], 'single view restored');
  eq(await page.$$eval('#embed > iframe.embed-frame', (f) => f.length), 1, 'exactly one site player');
  const stored = await page.evaluate(() => localStorage.getItem('dggMulti.list'));
  eq(stored, '[]', 'storage cleared');
});

await test('Exit Grid button returns to the focused stream', async () => {
  await (await chatLink('twitch/xqc')).click({ modifiers: ['Shift'] });
  await (await chatLink('kick/destiny')).click({ modifiers: ['Shift'] });
  await until(async () => (await state()).tiles.length === 3, '3 tiles');
  await clickTileBtn('twitch/xqc', 'focus');
  await pageBtn('Exit Grid').click();
  await until(async () => /player\.twitch\.tv\/\?channel=xqc/.test((await state()).native || ''), 'site player shows xqc', 10000);
  const s = await state();
  eq([s.list, s.active, s.hash], [[], false, '#twitch/xqc'], 'single view on the focused stream');
  eq(await page.$$eval('#embed > iframe.embed-frame', (f) => f.length), 1, 'exactly one site player');
});

await test('keyboard: 1–4 pick the sound, F enlarges it, Esc exits; ignored while typing', async () => {
  await page.evaluate(() => { window.dggMulti.add('kick/destiny'); window.dggMulti.add('youtube/dQw4w9WgXcQ'); });
  await until(async () => (await state()).tiles.length === 3, '3 tiles');
  eq((await state()).list, ['twitch/xqc', 'kick/destiny', 'youtube/dQw4w9WgXcQ'], 'list');
  await focusPage();
  await page.keyboard.press('3');
  await until(async () => (await state()).tiles.find((t) => t.audio)?.key === 'youtube/dQw4w9WgXcQ', '3 → sound on stream 3');
  await toastShown('Listening to');
  await page.keyboard.press('2');
  await until(async () => (await state()).tiles.find((t) => t.audio)?.key === 'kick/destiny', '2 → sound on stream 2');
  await page.keyboard.press('f');
  await until(async () => (await state()).focus === 'kick/destiny', 'F enlarges the stream you hear');
  await page.keyboard.press('f');
  await until(async () => (await state()).focus === null, 'F again shrinks it back');
  // typing in the Add Stream field must not trigger shortcuts
  await pageBtn('Add Stream').click();
  await page.locator('.dggm-pop .dggm-input').type('1f');
  eq((await state()).tiles.find((t) => t.audio)?.key, 'kick/destiny', 'typing "1" in a field does not move the sound');
  await page.keyboard.press('Escape');
  assert(!(await page.locator('.dggm-pop').isVisible()), 'first Esc closes the popover');
  eq((await state()).list.length, 3, '...and leaves the grid alone');
  await focusPage();
  await page.keyboard.press('Escape');
  await until(async () => (await state()).list.length === 0, 'Esc exits the grid');
  await until(async () => /player\.kick\.com\/destiny/.test((await state()).native || ''), 'back to the stream you were hearing', 10000);
});

await test('Add Stream suggests what chat is watching; one click adds it', async () => {
  await pageBtn('Add Stream').click();
  await until(() => page.evaluate(() => window.dggMulti.feed.ok), 'live feed connected', 10000);
  await sleep(300);
  const sugs = await page.$$eval('.dggm-sug', (bs) => bs.map((b) => ({ key: b.dataset.key, disabled: b.disabled, name: b.querySelector('.dggm-sug__name').textContent.trim(), side: b.querySelector('.dggm-sug__side')?.textContent })));
  const labels = await page.$$eval('.dggm-pop__label', (ls) => ls.map((l) => l.textContent));
  const watching = await page.evaluate(() => window.dggMulti.feed.embeds.length);
  if (!sugs.length) {
    eq(watching, 0, 'no suggestions only when nobody is watching anything');
    console.log('      (chat was not watching anything; skipped the click)');
    return;
  }
  assert(labels.includes('Chat is watching') || labels.includes('Destiny is live'), `section headings shown, got ${labels}`);
  assert(sugs.every((x) => x.name && x.key.includes('/')), 'each suggestion has a name and a stream');
  const pick = sugs.find((x) => !x.disabled && x.key !== currentHashKeyOf(page.url()));
  await page.locator(`.dggm-sug[data-key="${pick.key}"]`).click();
  await until(async () => (await state()).list.includes(pick.key), `clicked suggestion (${pick.key}) added`);
  await until(() => page.locator(`.dggm-sug[data-key="${pick.key}"]`).evaluate((b) => b.disabled && /In grid/.test(b.textContent)), 'suggestion now says In grid', 3000);
  console.log(`      (added ${pick.name} from ${sugs.length} suggestions)`);
  await closePopover();
  await page.evaluate(() => window.dggMulti.clear());
  await until(async () => (await state()).list.length === 0, 'grid cleared');
});

await test('a blocked stream restored from storage shows a Blocked card and does not load', async () => {
  const banned = await page.evaluate(() => window.dggMulti.feed.banned.find((b) => b.platform === 'twitch'));
  await page.evaluate((n) => localStorage.setItem('dggMulti.list', JSON.stringify(['kick/destiny', 'twitch/' + n])), banned.name);
  await open('#kick/destiny', { clear: false });
  const key = 'twitch/' + banned.name;
  await until(() => page.locator(`.dggm-tile[data-key="${key}"]`).evaluate((t) => t.classList.contains('dggm-tile--blocked')), 'tile marked blocked once the feed arrives', 10000);
  const card = await page.locator(`.dggm-tile[data-key="${key}"] .dggm-status`).evaluate((s) => ({ shown: getComputedStyle(s).display !== 'none', text: s.textContent.trim() }));
  assert(card.shown && card.text.startsWith('Blocked on bigscreen'), `blocked card shown, got ${JSON.stringify(card)}`);
  eq(await page.locator(`.dggm-tile[data-key="${key}"] iframe`).getAttribute('src'), 'about:blank', 'blocked player is not loaded');
});

await test('an offline Twitch channel gets an "Offline" label on its corner chip', async () => {
  const key = (await state()).list[1];
  await page.evaluate((k) => { window.dggMulti.remove(k); }, key);
  await page.evaluate(() => window.dggMulti.add('twitch/twitchdev'));
  const ok = await until(() => page.locator('.dggm-tile[data-key="twitch/twitchdev"]').evaluate((t) => t.classList.contains('dggm-tile--offline')).catch(() => false), 'Twitch reports the channel offline', 20000);
  assert(ok, 'offline');
  const chip = await page.locator('.dggm-tile[data-key="twitch/twitchdev"] .dggm-handle').evaluate((h) => ({ text: h.textContent.trim(), title: h.title, card: getComputedStyle(h.closest('.dggm-tile').querySelector('.dggm-status')).display }));
  eq(chip, { text: 'Offline', title: 'twitchdev is offline', card: 'none' }, 'chip says Offline; no card over the player\'s own offline screen');
  await page.evaluate(() => window.dggMulti.clear());
});

await test('default stream (no hash) becomes tile 1 and comes back on exit', async () => {
  await open('');
  const native = await until(() => page.evaluate(() => document.querySelector('#embed > iframe.embed-frame')?.src), 'default player', 15000).catch(() => null);
  if (!native) {
    console.log('      (Destiny is offline and nothing is hosted, so the page has no default player to keep; skipped)');
    return;
  }
  await (await chatLink('kick/destiny')).click({ modifiers: ['Shift'] });
  await until(async () => (await state()).tiles.length === 2, '2 tiles');
  let s = await state();
  eq(s.list, ['current/stream', 'kick/destiny'], 'current stream kept as tile 1');
  const base = (u) => { const x = new URL(u); return x.origin + x.pathname; };
  eq(base(s.tiles[0].src), base(native), 'tile 1 plays the default stream');
  eq(await page.evaluate(() => localStorage.getItem('dggMulti.list')), '["kick/destiny"]', 'page-load-only stream not persisted');
  await pageBtn('Exit Grid').click();
  await until(async () => (await state()).native === native, 'default player restored', 10000);
  s = await state();
  eq([s.list, s.active], [[], false], 'grid closed');
});

await test('tall player stacks 2 streams vertically', async () => {
  // Find a phone-ish viewport where the site makes the player taller than it is wide.
  let tall = false, size;
  await open('#twitch/xqc');
  for (size of [[600, 1100], [430, 1000], [390, 1000], [360, 1200], [1400, 400]]) {
    await page.setViewportSize({ width: size[0], height: size[1] });
    await sleep(300);
    tall = await page.evaluate(() => { const e = document.getElementById('embed'); return e.clientHeight > e.clientWidth * 0.9; });
    if (tall) break;
  }
  await (await chatLink('kick/destiny')).click({ modifiers: ['Shift'] });
  await until(async () => (await state()).tiles.length === 2, '2 tiles');
  const s = await state();
  if (tall) eq([s.gridCols, s.gridRows], ['1fr', '1fr 1fr'], 'stacked when taller than wide');
  else eq([s.gridCols, s.gridRows], ['1fr 1fr', '1fr'], 'side by side (player not tall at this size)');
  console.log(`      (player was ${tall ? 'tall' : 'wide'} at ${size.join('x')})`);
  await page.setViewportSize({ width: 1400, height: 900 });
  await until(async () => (await state()).gridCols === '1fr 1fr', 're-layout on resize to wide', 3000);
});

// ---- Cinema Mode (the site's theater mode: #stream-panel.stream-panel--theater) ----
const layoutBoxes = () => page.evaluate(() => {
  const r = (e) => { if (!e) return null; const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
  return {
    theater: document.getElementById('stream-panel').classList.contains('stream-panel--theater'),
    wrap: r(document.getElementById('stream-wrap')), embed: r(document.getElementById('embed')), grid: r((window.dggMulti.root || document).querySelector('.dggm-grid')),
    tiles: [...(window.dggMulti.root || document).querySelectorAll('.dggm-tile')].map(r),
    embedPos: getComputedStyle(document.getElementById('embed')).position,
    controlsWidth: document.getElementById('stream-controls').style.width,
    controlsShown: getComputedStyle(document.getElementById('stream-controls')).display !== 'none',
  };
});
// Uses the site's own Cinema Mode button when it can find one, else does exactly what its handler does.
async function toggleTheater() {
  const before = (await layoutBoxes()).theater;
  for (const f of page.frames()) {
    const btn = await f.$('#theater-mode');
    if (btn) { await btn.click(); break; }
  }
  if ((await layoutBoxes()).theater === before) {
    await page.evaluate(() => {
      const on = !localStorage.getItem('bigscreen.theaterMode');
      document.getElementById('stream-panel').classList.toggle('stream-panel--theater', on);
      on ? localStorage.setItem('bigscreen.theaterMode', 'true') : localStorage.removeItem('bigscreen.theaterMode');
    });
  }
  await sleep(600);
}
// The player box in theater mode should fill the panel's width or height at 16:9.
function assertTheaterBox(b, label) {
  assert(b.theater, `${label}: theater mode on`);
  eq(b.embedPos, 'absolute', `${label}: site's theater positioning is left alone`);
  const fillsW = Math.abs(b.embed.w - b.wrap.w) <= 2, fillsH = Math.abs(b.embed.h - b.wrap.h) <= 2;
  assert(b.embed.w > 0 && b.embed.h > 0 && (fillsW || fillsH), `${label}: player fills the panel, got embed ${JSON.stringify(b.embed)} in ${JSON.stringify(b.wrap)}`);
  assert(Math.abs(b.embed.w / b.embed.h - 16 / 9) < 0.02, `${label}: 16:9, got ${b.embed.w}x${b.embed.h}`);
}

await test('Cinema Mode with one stream: script leaves the site\'s full-size player alone', async () => {
  await open('#twitch/xqc');
  await toggleTheater();
  assertTheaterBox(await layoutBoxes(), 'single stream');
});

await test('Cinema Mode with a grid: grid fills the theater player', async () => {
  await (await chatLink('kick/destiny')).click({ modifiers: ['Shift'] });
  await until(async () => (await state()).tiles.length === 2, '2 tiles');
  await sleep(500);
  const b = await layoutBoxes();
  assertTheaterBox(b, 'grid');
  eq(b.grid, b.embed, 'grid covers the whole player box');
  assert(b.tiles.length === 2 && b.tiles.every((t) => t.w > 200 && t.h > 100), `both streams have real size: ${JSON.stringify(b.tiles)}`);
});

await test('leaving Cinema Mode restores the normal layout (player + controls row)', async () => {
  await toggleTheater();
  await sleep(600);
  const b = await layoutBoxes();
  assert(!b.theater, 'theater off');
  assert(b.controlsShown, 'stream controls row visible again');
  assert(b.embed.w > 600 && b.embed.h > 300, `player back to full size, got ${JSON.stringify(b.embed)}`);
  assert(b.controlsWidth === '' || Math.abs(parseFloat(b.controlsWidth) - b.embed.w) <= 2, `controls row matches the player width, got ${b.controlsWidth} vs ${b.embed.w}`);
  eq(b.grid, b.embed, 'grid still covers the player');
  // and Cinema Mode entered while the grid is up, then the grid closed inside it
  await toggleTheater();
  await pageBtn('Exit Grid').evaluate((e) => e.click()); // controls row is hidden in theater; use the button directly
  await until(async () => /player\.(twitch|kick)/.test((await state()).native || ''), 'site player back', 10000);
  assertTheaterBox(await layoutBoxes(), 'after Exit Grid in theater');
  await toggleTheater();
  const c = await layoutBoxes();
  assert(c.embed.w > 600 && c.embed.h > 300 && c.controlsShown, `normal layout after all that, got ${JSON.stringify(c)}`);
});

// ---- YouTube embeds: kickstiny-style controls inside the player ----
const ytState = (f) => f.evaluate(() => {
  const mp = document.getElementById('movie_player');
  const v = mp.querySelector('video');
  const bar = document.querySelector('.ks__bar');
  return { paused: v.paused, muted: mp.isMuted(), volume: mp.getVolume(), rate: v.playbackRate, time: mp.getCurrentTime(), dur: mp.getDuration(),
    barOpacity: getComputedStyle(bar).opacity, menuOpen: !document.querySelector('.ks-menu').hidden };
});

await test('YouTube embeds get kickstiny-style controls instead of YouTube\'s', async () => {
  await open('#youtube/dQw4w9WgXcQ');
  await injectYouTube(1);
  const f = ytFrame('dQw4w9WgXcQ');
  await until(() => f.evaluate(() => document.querySelector('.ks-info__name').textContent === 'Rick Astley'), 'channel name fills in once the video details load', 5000);
  const look = await f.evaluate(() => {
    const bar = document.querySelector('.ks__bar');
    const c = getComputedStyle(bar);
    const yt = document.getElementById('player-control-overlay') || document.getElementById('player-controls');
    const name = document.querySelector('.ks-info__name');
    const b = bar.getBoundingClientRect();
    return {
      ytControls: yt ? getComputedStyle(yt).display : 'gone',
      bar: [c.backgroundColor, c.borderTopColor, c.borderTopLeftRadius],
      gapToBottom: Math.round(innerHeight - b.bottom), gapToSides: [Math.round(b.left), Math.round(innerWidth - b.right)],
      btnH: getComputedStyle(document.querySelector('.ks-btn')).height,
      name: name.textContent, nameFont: getComputedStyle(name).fontFamily.split(',')[0].replace(/"/g, ''), nameSize: getComputedStyle(name).fontSize,
      seekShown: !document.querySelector('.ks__seek').hidden,
      buttons: [...document.querySelectorAll('.ks-btn')].map((x) => x.getAttribute('aria-label')),
    };
  });
  eq(look.ytControls, 'none', 'YouTube\'s own controls are hidden');
  eq(look.bar, ['rgb(24, 25, 27)', 'rgb(54, 58, 63)', '8px'], 'bar uses kickstiny\'s surface, border and radius');
  eq([look.gapToBottom, look.gapToSides], [16, [16, 16]], 'bar sits 1rem from the bottom and sides, like kickstiny');
  eq([look.btnH, look.nameFont, look.nameSize], ['40px', 'JetBrains Mono', '14.08px'], 'kickstiny button size and channel font (libstiny mono-200: .88rem)');
  eq(look.name, 'Rick Astley', 'channel name shown');
  assert(look.seekShown, 'videos get a seek bar');
  eq(look.buttons, ['Pause (Space)', 'Mute (M)', 'Settings', 'Fullscreen (F)', 'Watch on YouTube'], 'kickstiny\'s buttons, YouTube in place of the Kick button');
  eq(pageErrors, [], 'no script errors');
});

await test('YouTube controls: play/pause, mute, volume, seek and keys (without YouTube\'s handlers firing too)', async () => {
  const f = ytFrame('dQw4w9WgXcQ');
  const fl = page.frameLocator('#embed iframe.embed-frame');
  await until(async () => !(await ytState(f)).paused, 'video playing', 10000);
  await fl.locator('.ks-btn[aria-label="Pause (Space)"]').click();
  await until(async () => (await ytState(f)).paused, 'Pause pauses', 3000);
  await fl.locator('.ks-btn[aria-label="Play (Space)"]').click();
  await until(async () => !(await ytState(f)).paused, 'Play plays', 3000);
  const wasMuted = (await ytState(f)).muted;
  await fl.locator('.ks-vol .ks-btn').click();
  await until(async () => (await ytState(f)).muted === !wasMuted, 'mute button toggles mute', 3000);
  if ((await ytState(f)).muted) await fl.locator('.ks-vol .ks-btn').click();
  await fl.locator('.ks-vol .ks-btn').hover();
  await fl.locator('.ks-vol .ks-slider').fill('30');
  await until(async () => (await ytState(f)).volume === 30, 'volume slider sets the volume', 3000);
  await fl.locator('.ks__seek .ks-slider').fill('500');
  await until(async () => { const s = await ytState(f); return Math.abs(s.time - s.dur / 2) < 5; }, 'seek bar jumps to the middle', 5000);
  // keys: click the channel name (inside the bar, no action) to give the player keyboard focus
  await fl.locator('.ks-info').click();
  const before = await ytState(f);
  await page.keyboard.press('m');
  await until(async () => (await ytState(f)).muted === !before.muted, 'M toggles mute', 3000);
  await page.keyboard.press('m');
  await page.keyboard.press(' ');
  await sleep(600);
  eq((await ytState(f)).paused, !before.paused, 'Space toggles play exactly once (YouTube\'s own handler did not also fire)');
  await page.keyboard.press(' ');
  await until(async () => !(await ytState(f)).paused, 'playing again', 3000);
});

await test('YouTube settings menu: quality, speed and Pause on Click', async () => {
  const f = ytFrame('dQw4w9WgXcQ');
  const fl = page.frameLocator('#embed iframe.embed-frame');
  await fl.locator('.ks-btn[aria-label="Settings"]').click();
  const menu = fl.locator('.ks-menu');
  assert(await menu.isVisible(), 'menu opens');
  const items = await fl.locator('.ks-menu .ks-item > span:first-child').allTextContents();
  assert(items.includes('Quality') && items.includes('Speed') && items.includes('Pause on Click'), `menu items: ${items}`);
  const look = await menu.evaluate((m) => { const c = getComputedStyle(m); const r = m.getBoundingClientRect(); return { bg: c.backgroundColor, radius: c.borderTopLeftRadius, inside: r.top >= 0 && r.left >= 0 && r.right <= innerWidth }; });
  eq(look, { bg: 'rgb(24, 25, 27)', radius: '12px', inside: true }, 'libstiny dropdown look, fits in the player');
  await fl.locator('.ks-item', { hasText: 'Speed' }).click();
  await fl.locator('.ks-item', { hasText: '1.5x' }).click();
  await until(async () => (await ytState(f)).rate === 1.5, 'speed applies', 3000);
  eq(await fl.locator('.ks-item', { hasText: 'Speed' }).locator('.ks-item__value').textContent(), '1.5x', 'menu shows the chosen speed');
  await fl.locator('.ks-item', { hasText: 'Quality' }).click();
  await fl.locator('.ks-item', { hasText: '360p' }).click();
  await until(async () => /360p/.test(await fl.locator('.ks-item', { hasText: 'Quality' }).locator('.ks-item__value').textContent()), 'quality choice shown', 3000);
  await fl.locator('.ks-item', { hasText: 'Quality' }).click();
  eq(await fl.locator('.ks-item--active').textContent(), '360p', 'chosen quality is highlighted');
  await fl.locator('.ks-menu__header').click();
  const pauseItem = fl.locator('.ks-item', { hasText: 'Pause on Click' });
  eq(await pauseItem.getAttribute('aria-checked'), 'true', 'Pause on Click on by default');
  await pauseItem.click();
  eq(await pauseItem.getAttribute('aria-checked'), 'false', 'Pause on Click switched off');
  await page.keyboard.press('Escape');
  await until(async () => !(await ytState(f)).menuOpen, 'Esc closes the menu', 2000);
  await fl.locator('.ks__surface').click({ position: { x: 100, y: 100 } });
  await sleep(400);
  eq((await ytState(f)).paused, false, 'with Pause on Click off, clicking the video does not pause');
  await fl.locator('.ks-btn[aria-label="Settings"]').click();
  await fl.locator('.ks-item', { hasText: 'Pause on Click' }).click();
  await page.keyboard.press('Escape');
  await fl.locator('.ks__surface').click({ position: { x: 100, y: 100 } });
  await until(async () => (await ytState(f)).paused, 'with it on, clicking the video pauses', 3000);
  await fl.locator('.ks__surface').click({ position: { x: 100, y: 100 } });
  await f.evaluate(() => { document.getElementById('movie_player').setPlaybackRate(1); document.getElementById('movie_player').setPlaybackQualityRange('auto', 'auto'); localStorage.removeItem('dggYt.quality'); });
});

await test('YouTube controls hide after 3s without movement and come back on movement', async () => {
  const f = ytFrame('dQw4w9WgXcQ');
  const box = await page.locator('#embed iframe.embed-frame').boundingBox();
  await until(async () => !(await ytState(f)).paused, 'playing', 5000);
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 3, { steps: 3 });
  await until(async () => (await ytState(f)).barOpacity === '1', 'shown on movement', 2000);
  await until(async () => (await ytState(f)).barOpacity === '0', 'hidden after 3s still', 6000);
  await page.mouse.move(box.x + box.width / 2 + 30, box.y + box.height / 3, { steps: 3 });
  await until(async () => (await ytState(f)).barOpacity === '1', 'back on movement', 2000);
  await page.mouse.move(5, 5);
});

await test('YouTube controls work inside grid tiles, and grid audio switching still drives them', async () => {
  await open('#twitch/xqc');
  await page.evaluate(() => window.dggMulti.add('youtube/dQw4w9WgXcQ'));
  await injectYouTube(1);
  const f = ytFrame('dQw4w9WgXcQ');
  await until(async () => (await player('youtube/dQw4w9WgXcQ'))?.ready, 'grid sees the YouTube player', 15000);
  await page.evaluate(() => window.dggMulti.audio('youtube/dQw4w9WgXcQ'));
  await until(async () => (await ytState(f)).muted === false, 'grid unmutes YouTube; its controls show it', 5000);
  eq(await f.evaluate(() => document.querySelector('.ks-vol .ks-btn').getAttribute('aria-label')), 'Mute (M)', 'in-player mute button reflects the grid\'s change');
  await page.evaluate(() => window.dggMulti.audio('twitch/xqc'));
  await until(async () => (await ytState(f)).muted === true, 'grid mutes YouTube again', 5000);
  const tb = await page.locator('.dggm-tile[data-key="youtube/dQw4w9WgXcQ"]').boundingBox();
  const tab = await page.locator('.dggm-tile[data-key="youtube/dQw4w9WgXcQ"] .dggm-handle').boundingBox();
  const barTop = await f.evaluate(() => document.querySelector('.ks__bar').getBoundingClientRect().top);
  assert(tab.y + tab.height < tb.y + barTop, 'grid tab sits above the in-player controls bar, no overlap');
  await page.evaluate(() => window.dggMulti.clear());
});

await test('YouTube embeds outside destiny.gg are left alone', async () => {
  const p2 = await context.newPage();
  await p2.goto('https://www.youtube.com/embed/dQw4w9WgXcQ', { waitUntil: 'domcontentloaded' });
  await sleep(3000);
  await p2.evaluate(SCRIPT_SRC).catch(() => {});
  await sleep(1500);
  eq(await p2.evaluate(() => !!document.querySelector('.ks')), false, 'no controls swapped on a YouTube page opened directly');
  await p2.close();
});

await test('our buttons line up with the site\'s at desktop, narrow and phone widths', async () => {
  for (const [w, h] of [[1920, 1080], [1070, 1770], [768, 1024], [390, 844]]) {
    await page.setViewportSize({ width: w, height: h });
    await open('#twitch/xqc');
    await page.evaluate(() => window.dggMulti.add('kick/destiny'));
    await until(async () => (await state()).tiles.length === 2, '2 tiles');
    await sleep(600);
    const m = await page.evaluate(() => {
      const r = (e) => { const b = e.getBoundingClientRect(); return { x: Math.round(b.x), y: Math.round(b.y), w: Math.round(b.width), h: Math.round(b.height) }; };
      const row = document.getElementById('control-buttons');
      const site = r(document.getElementById('close-embed-btn'));
      const ours = [...document.querySelectorAll('.dggm-page-btn')].filter((b) => getComputedStyle(b).display !== 'none').map(r);
      const root = window.dggMulti.root;
      const tiles = [...root.querySelectorAll('.dggm-tile')].map((t) => ({ t: r(t), bar: r(t.querySelector('.dggm-bar')), tab: r(t.querySelector('.dggm-handle')) }));
      return { overflowX: document.documentElement.scrollWidth - innerWidth, column: getComputedStyle(row).flexDirection === 'column', site, ours, tiles };
    });
    const where = `${w}x${h}`;
    eq(m.overflowX, 0, `${where}: no sideways scrolling`);
    eq(m.ours.length, 2, `${where}: Add Stream and Exit Grid shown`);
    for (const o of m.ours) {
      eq(o.h, m.site.h, `${where}: same height as the site's buttons`);
      if (m.column) eq([o.x, o.w], [m.site.x, m.site.w], `${where}: same column position and width as the site's buttons`);
      else eq(o.y, m.site.y, `${where}: same row as the site's buttons`);
    }
    for (const t of m.tiles) {
      assert(t.bar.x >= t.t.x && t.bar.x + t.bar.w <= t.t.x + t.t.w + 1, `${where}: bar fits inside its stream ${JSON.stringify(t)}`);
      assert(t.tab.x + t.tab.w <= t.t.x + t.t.w + 1 && t.tab.y >= t.t.y && t.tab.y + t.tab.h <= t.t.y + t.t.h, `${where}: tab inside its stream`);
    }
    await pageBtn('Add Stream').scrollIntoViewIfNeeded();
    await pageBtn('Add Stream').click();
    await sleep(300);
    const pop = await page.locator('.dggm-pop').boundingBox();
    assert(pop.x >= 0 && pop.y >= 0 && pop.x + pop.width <= w && pop.y + pop.height <= h, `${where}: Add Stream popover fits on screen, got ${JSON.stringify(pop)}`);
    await closePopover();
    console.log(`      (${where}: buttons in a ${m.column ? 'column' : 'row'}, all aligned)`);
  }
  await page.setViewportSize({ width: 1400, height: 900 });
});

await test('no script errors on the page', async () => {
  eq(pageErrors, [], 'page errors from the userscript');
});

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed${failed.length ? `, ${failed.length} failed` : ''}\n`);
process.exit(failed.length ? 1 : 0);
