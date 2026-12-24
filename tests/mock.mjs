// Tests on a stand-in bigscreen page with stand-in players: no live site, no Edge.
//   npm run test:mock [-- 'part of a test name']   (CHROMIUM=/path/to/chromium to use a browser of your own)
// Headless pointer events don't reach :hover through a player's iframe the way a real mouse does,
// so check anything about hovering a player by hand too.
import { chromium } from 'playwright-core';
import fs from 'node:fs';

const SRC = fs.readFileSync(new URL('../dgg-multistream.user.js', import.meta.url), 'utf8');
const SITE = `<!doctype html><style>body{margin:0;background:#111;color:#eee}#w{display:flex;height:100vh}#stream-panel{flex:1}#embed{position:relative;aspect-ratio:16/9}
.embed-frame{width:100%;height:100%;border:0}#chat-wrap{width:340px}</style><div id=w><div id=stream-panel><div id=embed><iframe class=embed-frame src="https://player.twitch.tv/?channel=one"></iframe></div>
<div id=stream-controls><div id=control-title>Embedding</div><div id=control-buttons></div></div></div><div id=chat-wrap></div></div>`;
// Enough of Twitch's player: an IVS-like core found through React's internals, and its embed messages.
const PLAYER = `<!doctype html><body style="margin:0;background:#246"><video muted style="width:100vw;height:100vh"></video><script>
const M=window.M={muted:/muted=true/.test(location.search),vol:1};const v=document.querySelector('video');
const core={setQuality(){},setAutoQualityMode(){},isAutoQualityMode:()=>true,setAutoMaxQuality(){},setVolume(x){M.vol=x},getVolume:()=>M.vol,setMuted(b){M.muted=b},isMuted:()=>M.muted,
getQualities:()=>[{name:'1080p',height:1080,group:'chunked'}],getQuality:()=>({name:'1080p',height:1080}),isPaused:()=>false,play(){},pause(){},getPosition:()=>1,getDuration:()=>0,getPlaybackRate:()=>1,getHTMLVideoElement:()=>v};
v.__reactFiber$x={tag:5,memoizedProps:{core},return:null};
addEventListener('message',e=>{const d=e.data;if(d&&d.namespace==='twitch-embed-player-proxy'){if(d.eventName===10)M.muted=d.params;if(d.eventName===11)M.vol=d.params}});
setTimeout(()=>parent.postMessage({namespace:'twitch-embed',eventName:'ready'},'*'),300);</script>`;
// Enough of YouTube's player: its page API, a video or a live stream you can rewind an hour in, and
// its page's line under every input.
const YOUTUBE = `<!doctype html><style>input{border:0;border-bottom:1px solid #888}</style><body style="margin:0;background:#642"><div id=movie_player style="width:100vw;height:100vh"><video></video></div><script>
const live=/LIVE/.test(location.pathname);const M=window.M={cur:live?3600:60,muted:false,vol:80};
Object.assign(document.getElementById('movie_player'),{getVideoData:()=>({video_id:'x',author:'Some Channel',title:'A long video title to show in the bar',isLive:live}),
getPlayerState:()=>1,playVideo(){},pauseVideo(){},isMuted:()=>M.muted,mute(){M.muted=true},unMute(){M.muted=false},getVolume:()=>M.vol,setVolume(v){M.vol=v},
getCurrentTime:()=>M.cur,getDuration:()=>live?3600:600,seekTo(t){M.cur=t},seekToLiveHead(){M.cur=3600},getProgressState:()=>({allowSeeking:!/NODVR/.test(location.pathname),seekableStart:0,seekableEnd:3600,current:M.cur,isAtLiveHead:M.cur>3598}),
getAvailableQualityLevels:()=>['hd1080'],getPlaybackQuality:()=>'hd1080',setPlaybackQualityRange(){},getAvailablePlaybackRates:()=>[1],getPlaybackRate:()=>1,setPlaybackRate(){},getOption:()=>[]});</script>`;

const browser = await chromium.launch(process.env.CHROMIUM ? { executablePath: process.env.CHROMIUM } : {});
let failed = 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const eq = (a, b, msg) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${msg}: expected ${JSON.stringify(b)}, got ${JSON.stringify(a)}`); };

async function test(name, fn, { opts = {}, layout = 'grid', single = null } = {}) {
  if (process.argv[2] && !name.includes(process.argv[2])) return;
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, ...opts });
  await ctx.route('**/*', (r) => {
    const h = new URL(r.request().url()).hostname;
    if (h === 'www.destiny.gg') return r.fulfill({ contentType: 'text/html', body: single ? SITE.replace('https://player.twitch.tv/?channel=one', single) : SITE });
    if (h === 'player.twitch.tv') return r.fulfill({ contentType: 'text/html', body: PLAYER });
    if (h === 'player.kick.com') return r.fulfill({ contentType: 'text/html', body: PLAYER });
    if (h === 'www.youtube.com' && r.request().url().includes('/embed/')) return r.fulfill({ contentType: 'text/html', body: YOUTUBE });
    return r.abort();
  });
  await ctx.addInitScript({ content: `if (location.href !== 'about:blank') addEventListener('DOMContentLoaded', () => {${SRC}\n})` });
  await ctx.routeWebSocket('wss://live.destiny.gg/', (ws) => ws.send(JSON.stringify({ type: 'dggApi:embeds', data: [{ count: 5, mediaItem: { identifier: { platform: 'kick', mediaId: 'Somebody' }, metadata: { displayName: 'Somebody', title: 'Playing a game', live: true } } }] })));
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  const root = (f, a) => page.evaluate(f, a);
  const t = {
    page, root,
    list: () => root(() => window.dggMulti.list),
    audio: () => root(() => window.dggMulti.root.querySelector('.dggm-tile--audio').dataset.key.slice(7)),
    tile: (k, s = '') => page.locator(`.dggm-tile[data-key="twitch/${k}"] ${s}`.trim()),
    open: (k) => t.tile(k, '.dggm-bar').evaluate((b) => getComputedStyle(b).opacity === '1'),
    frame: (k) => page.frames().find((f) => f.url().includes(`channel=${k}&parent`)),
    corner: (k) => t.tile(k).getAttribute('data-corner'),
    drag: async (loc, to) => { const b = await loc.boundingBox(); await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2); await page.mouse.down(); await page.mouse.move(...to(b), { steps: 8 }); await page.mouse.up(); await sleep(350); },
  };
  try {
    await page.goto('https://www.destiny.gg/bigscreen#twitch/one');
    if (!single) await page.evaluate((l) => { localStorage['dggMulti.list'] = '["twitch/one","twitch/two","twitch/three"]'; localStorage['dggMulti.layout'] = JSON.stringify(l); }, layout);
    await page.reload();
    await sleep(3800); // the bars peek for 3 seconds
    await fn(t);
    eq(errors, [], 'script errors');
    console.log(`  ✓ ${name}`);
  } catch (e) { failed++; console.log(`  ✗ ${name}\n      ${e.message.split('\n').slice(0, 4).join('\n      ')}`); }
  await ctx.close();
}

const player = (t) => t.page.frames().find((f) => f !== t.page.mainFrame());

await Promise.all([
  test('only the tab opens the bar; clicking the tab moves the sound', async (t) => {
    const b = await t.tile('two').boundingBox();
    await t.page.mouse.move(b.x + b.width / 2, b.y + b.height * 0.7);
    await sleep(500);
    eq(await t.open('two'), false, 'bar while pointing at the video');
    await t.tile('two', '.dggm-handle').hover();
    await sleep(300);
    eq(await t.open('two'), true, 'bar while pointing at the tab');
    await t.tile('two', '.dggm-handle').click();
    eq(await t.audio(), 'two', 'sound');
    await t.page.mouse.move(1300, 850);
    await sleep(900);
    eq(await t.open('two'), false, 'bar after leaving');
  }),
  test('unmuting inside a player moves the sound there, at its volume', async (t) => {
    await sleep(4000);
    await t.frame('two').evaluate(() => { window.M.vol = 0.4; window.M.muted = false; });
    await sleep(1500);
    eq(await t.audio(), 'two', 'sound');
    eq(await t.frame('one').evaluate(() => window.M.muted), true, 'the other stream is muted');
    eq(await t.frame('two').evaluate(() => window.M.vol), 0.4, 'volume kept');
  }),
  test('1-4 work with the keyboard inside a player', async (t) => {
    await t.frame('one').locator('.ks__surface').click();
    await t.page.keyboard.press('3');
    await sleep(300);
    eq(await t.audio(), 'three', 'sound');
  }),
  test('a plain embed link offers Undo', async (t) => {
    await t.root(() => { location.hash = 'twitch/four'; });
    await sleep(500);
    eq((await t.list())[0], 'twitch/four', 'replaced');
    await t.page.locator('.dggm-toast__action').click();
    eq([await t.list(), await t.root(() => location.hash)], [['twitch/one', 'twitch/two', 'twitch/three'], '#twitch/one'], 'undone');
  }),
  test('small windows move, resize and hide, and it is all remembered', async (t) => {
    await t.drag(t.tile('two', '.dggm-handle'), () => [100, 70]);
    eq(await t.corner('two'), 'tl', 'corner');
    const w = (await t.tile('three').boundingBox()).width;
    await t.drag(t.tile('three', '.dggm-grip'), (b) => [b.x - 88, b.y]);
    const w2 = (await t.tile('three').boundingBox()).width;
    eq(Math.abs(w2 - w - 100) < 4, true, `resized from ${w} to ${w2}`);
    await t.drag(t.tile('three', '.dggm-handle'), (b) => [b.x, b.y + 50]);
    eq((await t.list())[0], 'twitch/one', 'dropping a window on itself');
    await t.page.keyboard.press('h');
    eq(await t.tile('two').isVisible(), false, 'hidden');
    await t.page.reload();
    await sleep(1000);
    eq([await t.tile('two').isVisible(), await t.corner('two'), Math.round((await t.tile('two').evaluate((e) => e.offsetWidth)))], [false, 'tl', Math.round(w2)], 'remembered');
    await t.page.locator('.dggm-unhide').click();
    eq(await t.tile('two').isVisible(), true, 'shown again');
  }, { layout: 'pip' }),
  test('making a stream big moves the sound, and the others stay put', async (t) => {
    await t.drag(t.tile('two', '.dggm-handle'), () => [100, 70]);
    await t.tile('three', '.dggm-handle').hover();
    await t.tile('three', '.dggm-btn-focus').click();
    eq([(await t.list())[0], await t.audio(), await t.corner('two'), await t.corner('one')], ['twitch/three', 'three', 'tl', 'br'], 'big, sound, corners');
  }, { layout: 'pip' }),
  test('fullscreen shows the whole grid, with its buttons and Add Stream', async (t) => {
    await t.page.locator('.dggm-page-btn[title^="Fullscreen"]').click();
    await sleep(600);
    eq(await t.root(() => document.fullscreenElement?.id), 'embed', 'fullscreen element');
    await t.tile('one', '.dggm-handle').hover();
    await t.tile('one', '[data-tip="Add a stream"]').click();
    eq(await t.page.locator('#embed .dggm-pop').isVisible(), true, 'Add Stream box');
  }),
  test('touch: the first tap opens the bar, the second moves the sound', async (t) => {
    await t.tile('two', '.dggm-handle').tap();
    await sleep(300);
    eq([await t.open('two'), await t.audio()], [true, 'one'], 'first tap');
    await t.tile('two', '.dggm-handle').tap();
    await sleep(200);
    eq(await t.audio(), 'two', 'second tap');
  }, { opts: { hasTouch: true } }),
  test("a small window's bar stays inside the window, and no stream has a frame", async (t) => {
    await t.tile('two', '.dggm-handle').hover();
    await sleep(400);
    const [w, b] = [await t.tile('two').boundingBox(), await t.tile('two', '.dggm-bar').boundingBox()];
    eq([await t.open('two'), b.x >= w.x && b.x + b.width <= w.x + w.width], [true, true], 'open and inside');
    eq(await t.tile('two', '.dggm-bar').evaluate((x) => [...x.querySelectorAll('button')].filter((y) => y.offsetWidth).map((y) => y.dataset.tip)), ['Enlarge', 'Hide small windows (H)', 'Remove'], 'buttons');
    await t.tile('two', '.dggm-handle').click();
    eq(await t.tile('two').evaluate((e) => getComputedStyle(e, '::before').content), 'none', 'frame');
  }, { layout: 'pip' }),
  test('the tabs fade while nothing moves, and come back', async (t) => {
    const shown = (k) => t.tile(k, '.dggm-handle').evaluate((h) => Number(getComputedStyle(h).opacity) > 0);
    const rest = async () => { await sleep(4900); eq([await shown('one'), await shown('two')], [false, false], 'faded'); };
    await t.page.mouse.move(1300, 850);
    await rest();
    const b = await t.tile('two').boundingBox();
    await t.page.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
    await sleep(300);
    eq([await shown('one'), await shown('two')], [true, true], 'after moving onto a stream');
    await rest();
    await t.frame('two').evaluate(() => window.dispatchEvent(new MouseEvent('mousemove')));
    await sleep(300);
    eq(await shown('one'), true, 'after moving inside a player');
    await rest();
    await t.page.keyboard.press('2');
    await sleep(200);
    eq(await shown('two'), true, 'after a key');
  }),
  test("Kick's player gets the same bar, with the stream's name and title", async (t) => {
    const f = player(t);
    eq(await f.locator('.ks-btn').evaluateAll((b) => b.map((x) => x.getAttribute('aria-label')).filter((x) => x !== 'Pop out')), ['Pause (Space)', 'Mute (M)', 'Settings', 'Fullscreen (F)'], 'buttons');
    eq([await f.locator('.ks-info__name').textContent(), await f.locator('.ks-info__title').textContent()], ['Somebody', 'Playing a game'], 'name and title');
  }, { single: 'https://player.kick.com/somebody?autoplay=true' }),
  test('a YouTube video: seek, name and title, no line under the sliders', async (t) => {
    const f = player(t);
    eq(await f.locator('.ks-slider').evaluateAll((s) => s.map((x) => getComputedStyle(x).borderBottomWidth)), ['0px', '0px'], 'slider borders');
    eq([await f.locator('.ks-info__name').textContent(), await f.locator('.ks-info__title').textContent()], ['Some Channel', 'A long video title to show in the bar'], 'name and title');
    const b = await f.locator('.ks__seek .ks-slider').boundingBox();
    await t.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    eq(Math.abs((await f.evaluate(() => window.M.cur)) - 300) < 5, true, 'jumped to the middle');
    await t.page.keyboard.press('ArrowRight');
    eq(Math.abs((await f.evaluate(() => window.M.cur)) - 305) < 5, true, 'and 5 seconds on');
    eq(await f.locator('.ks-live').isVisible(), false, 'LIVE on a video');
  }, { single: 'https://www.youtube.com/embed/VIDEO' }),
  test('a YouTube live stream: rewind, then back to live', async (t) => {
    const f = player(t);
    const live = f.locator('.ks-live');
    eq(await live.evaluate((b) => b.classList.contains('ks-live--now')), true, 'starts live');
    const b = await f.locator('.ks__seek .ks-slider').boundingBox();
    await t.page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
    eq(Math.abs((await f.evaluate(() => window.M.cur)) - 1800) < 10, true, 'rewound');
    eq([(await f.locator('.ks__time').first().textContent()).slice(0, 2), await live.evaluate((x) => x.classList.contains('ks-live--now'))], ['-3', false], 'counts back from now');
    await live.click();
    await sleep(100);
    eq([await f.evaluate(() => window.M.cur), await live.evaluate((x) => x.classList.contains('ks-live--now'))], [3600, true], 'live again');
  }, { single: 'https://www.youtube.com/embed/LIVE' }),
  test('a YouTube live stream that can\'t be rewound has no seek row', async (t) => {
    eq(await player(t).locator('.ks__seek').isVisible(), false, 'seek row');
  }, { single: 'https://www.youtube.com/embed/LIVENODVR' }),
]);
await browser.close();
process.exit(failed ? 1 : 0);
