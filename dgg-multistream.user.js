// ==UserScript==
// @name         DGG Bigscreen Multi-Stream
// @namespace    dgg-multistream
// @version      1.2.0
// @description  Watch several embeds at once on destiny.gg/bigscreen. Shift+click embed links, or use Add Stream, to add streams to a grid.
// @match        https://www.destiny.gg/bigscreen*
// @match        https://destiny.gg/bigscreen*
// @match        https://www.youtube.com/embed/*
// @match        https://www.youtube-nocookie.com/embed/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__dggMulti) return; // guard against double-injection
  window.__dggMulti = true;

  // Inside a YouTube embed (on destiny.gg): swap YouTube's controls for kickstiny-style ones.
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) {
    youtubeControls();
    return;
  }

  const MAX_STREAMS = 4;
  const STORE_KEY = 'dggMulti.list';
  const FOCUS_KEY = 'dggMulti.focus';
  const AUDIO_KEY = 'dggMulti.audio';
  const VOLUME_KEY = 'dggMulti.volumes';
  const ALLOW = 'fullscreen; autoplay; encrypted-media; picture-in-picture; web-share';
  const LINK_RE = /(?:\/bigscreen)?#([a-z][a-z0-9-]*\/[^?#\s]+)/i;
  const CURRENT = 'current/stream'; // stands for the page's default player, only valid for this page load
  const FEED_URL = 'wss://live.destiny.gg'; // the same public feed the bigscreen page itself reads

  // ---------- storage (best effort) ----------
  const load = (k, d) => { try { const v = localStorage.getItem(k); return v == null ? d : JSON.parse(v); } catch { return d; } };
  const save = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* ignore */ } };

  let list = load(STORE_KEY, []).filter((k) => typeof k === 'string').slice(0, MAX_STREAMS);
  if (list.length < 2) list = []; // a single saved stream is just the normal player
  try { localStorage.removeItem('dggMulti.mode'); } catch { /* old "Click to Add" setting, no longer used */ }
  let focusKey = load(FOCUS_KEY, null);
  let audioKey = load(AUDIO_KEY, null); // the one stream that plays sound
  const volumes = load(VOLUME_KEY, {}) || {}; // key -> 0..100
  let nativeSaved = null; // native iframe src before we blanked it

  const persist = () => {
    save(STORE_KEY, list.filter((k) => k !== CURRENT));
    save(FOCUS_KEY, focusKey === CURRENT ? null : focusKey);
    save(AUDIO_KEY, audioKey === CURRENT ? null : audioKey);
    save(VOLUME_KEY, volumes);
  };

  // ---------- embed key helpers ----------
  const normKey = (k) => decodeURIComponent(k).replace(/\/+$/, '');
  const splitKey = (key) => { const i = key.indexOf('/'); return [key.slice(0, i), key.slice(i + 1)]; };
  const keyFromHref = (href) => {
    if (!href) return null;
    try {
      const u = new URL(href, location.href);
      if (/(^|\.)destiny\.gg$/i.test(u.hostname) && (u.pathname === '/bigscreen' || u.pathname === '/') && u.hash.length > 1) {
        const m = u.hash.match(LINK_RE);
        if (m) return normKey(m[1]);
      }
    } catch { /* fall through */ }
    const m = href.match(/^#([a-z][a-z0-9-]*\/[^?#\s]+)/i);
    return m ? normKey(m[1]) : null;
  };
  const currentHashKey = () => {
    const m = location.hash.match(/^#([a-z][a-z0-9-]*\/[^?#\s]+)/i);
    return m ? normKey(m[1]) : null;
  };

  // Accept "twitch/xqc", "#kick/destiny", or plain platform URLs.
  const keyFromInput = (raw) => {
    const s = (raw || '').trim();
    if (!s) return null;
    if (!/^https?:/i.test(s) && !/\.(com|tv|be|gg)\//i.test(s)) return keyFromHref(s.startsWith('#') ? s : '#' + s);
    try {
      const u = new URL(/^https?:/i.test(s) ? s : 'https://' + s);
      const h = u.hostname.replace(/^www\.|^m\./, '');
      const p = u.pathname.split('/').filter(Boolean);
      if (h.endsWith('destiny.gg')) return keyFromHref(u.href);
      if (h === 'twitch.tv' && p[0] === 'videos' && p[1]) return 'twitch-vod/' + p[1];
      if (h === 'twitch.tv' && p[1] === 'clip' && p[2]) return 'twitch-clip/' + p[2];
      if (h === 'clips.twitch.tv' && p[0]) return 'twitch-clip/' + p[0];
      if (h === 'twitch.tv' && p[0]) return 'twitch/' + p[0].toLowerCase();
      if (h === 'kick.com' && p[1] === 'videos' && p[2]) return `kick-vod/${p[0]}/${p[2]}`;
      if (h === 'kick.com' && p[0]) return 'kick/' + p[0];
      if (h === 'youtu.be' && p[0]) return 'youtube/' + p[0];
      if (h === 'youtube.com') {
        if (u.searchParams.get('v')) return 'youtube/' + u.searchParams.get('v');
        if ((p[0] === 'live' || p[0] === 'shorts' || p[0] === 'embed') && p[1]) return 'youtube/' + p[1];
      }
      if (h === 'rumble.com' && p[0] === 'embed' && p[1]) return 'rumble/' + p[1];
      if (h === 'vimeo.com' && p[0]) return 'vimeo/' + p[0];
    } catch { /* ignore */ }
    return null;
  };

  // ---------- URL resolution ----------
  const cache = new Map();
  const host = location.hostname.startsWith('www.') ? location.hostname : 'www.destiny.gg';
  const tp = `parent=${host}&parent=stage.destiny.gg`;
  const enc = encodeURIComponent;
  // Mirrors the platform → player URL table in destiny.gg's own bigscreen code.
  const MAP = {
    twitch: (c) => `https://player.twitch.tv/?channel=${enc(c)}&${tp}`,
    'twitch-vod': (v) => `https://player.twitch.tv/?video=${enc(v)}&${tp}`,
    'twitch-clip': (c) => `https://clips.twitch.tv/embed?clip=${enc(c)}&${tp}`,
    youtube: (id) => `https://www.youtube.com/embed/${enc(id)}?autoplay=1&playsinline=1`,
    facebook: (p) => `https://www.facebook.com/plugins/video.php?href=${enc('https://www.facebook.com/' + p)}&width=1920&height=1080`,
    rumble: (id) => `https://rumble.com/embed/${id}`,
    vimeo: (id) => `https://player.vimeo.com/video/${id}`,
    kick: (c) => `https://player.kick.com/${enc(c)}?autoplay=true`,
    'kick-vod': (p) => { const [ch, id] = p.split('/'); return `/api/kick/vod/${enc(ch)}/${enc(id)}`; },
    angelthump: (c) => `https://player.angelthump.com/?channel=${enc(c)}`,
  };
  const PLATFORM_NAMES = {
    twitch: 'Twitch', 'twitch-vod': 'Twitch VOD', 'twitch-clip': 'Twitch Clip', youtube: 'YouTube', facebook: 'Facebook',
    rumble: 'Rumble', vimeo: 'Vimeo', kick: 'Kick', 'kick-vod': 'Kick VOD', angelthump: 'AngelThump',
  };

  const nativeFrame = () => document.querySelector('#embed > iframe.embed-frame');

  function resolveUrl(key) {
    if (cache.has(key)) return cache.get(key);
    const [platform, rest] = splitKey(key);
    const url = MAP[platform] ? MAP[platform](rest) : null;
    if (url) cache.set(key, url);
    return url;
  }

  // ---------- player control ----------
  // YouTube and Twitch players accept mute/volume commands over postMessage, so switching the
  // sound is instant. Other players (Kick, Rumble, …) have no such API: they get a mute flag in
  // their URL, and switching the sound reloads them.
  const YT_ORIGIN = 'https://www.youtube.com';
  const TW_ORIGIN = 'https://player.twitch.tv';
  const kindOf = (url) => {
    if (/^https:\/\/www\.youtube\.com\/embed\//.test(url)) return 'youtube';
    if (url.startsWith(TW_ORIGIN + '/')) return 'twitch';
    return 'reload';
  };

  function srcFor(key) {
    const url = resolveUrl(key);
    if (!url) return null;
    const u = new URL(url, location.href);
    const kind = kindOf(u.href);
    if (kind === 'youtube') { u.searchParams.set('enablejsapi', '1'); u.searchParams.set('origin', location.origin); }
    if (key !== audioKey) {
      const p = splitKey(key)[0];
      if (kind === 'twitch' || p === 'twitch-clip' || p === 'kick') u.searchParams.set('muted', 'true');
      else if (kind === 'youtube') u.searchParams.set('mute', '1');
      else if (p === 'vimeo') u.searchParams.set('muted', '1');
    }
    return u.toString();
  }

  function post(t, msg) {
    const w = t.frame.contentWindow;
    if (!w) return;
    if (t.player.kind === 'youtube') w.postMessage(JSON.stringify(msg), YT_ORIGIN);
    else if (t.player.kind === 'twitch') w.postMessage(msg, TW_ORIGIN);
  }
  // Push this tile's wanted mute/volume to its player.
  function applyAudio(key) {
    const t = tiles.get(key);
    if (!t || t.blocked) return;
    const muted = key !== audioKey;
    const vol = volumes[key] ?? 100;
    if (t.player.kind === 'reload') {
      const src = srcFor(key);
      if (src && t.frame.src !== src) t.frame.src = src;
      return;
    }
    // Sent even before the player says it's ready (it just ignores them then); re-sent on ready.
    t.player.guardUntil = Date.now() + 5000;
    if (t.player.kind === 'youtube') {
      post(t, { event: 'command', func: muted ? 'mute' : 'unMute', args: [] });
      post(t, { event: 'command', func: 'setVolume', args: [vol] });
    } else {
      post(t, { namespace: 'twitch-embed-player-proxy', eventName: 10, params: muted }); // SetMuted
      post(t, { namespace: 'twitch-embed-player-proxy', eventName: 11, params: vol / 100 }); // SetVolume
    }
  }

  function onPlayerMessage(ev) {
    if (ev.origin !== YT_ORIGIN && ev.origin !== TW_ORIGIN) return;
    for (const [key, t] of tiles) {
      if (ev.source !== t.frame.contentWindow) continue;
      let d = ev.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
      if (!d || typeof d !== 'object') return;
      const p = t.player;
      const wasReady = p.ready;
      if (p.kind === 'youtube') {
        p.ready = true;
        const info = d.info || {};
        if ('muted' in info) p.reported.muted = info.muted;
        if ('volume' in info) p.reported.volume = info.volume;
      } else if (p.kind === 'twitch') {
        if (d.eventName === 'UPDATE_STATE' && d.params) {
          if ('muted' in d.params) p.reported.muted = d.params.muted;
          if ('volume' in d.params) p.reported.volume = Math.round(d.params.volume * 100);
          if ('muted' in d.params) p.ready = true; // it reports audio state, so it accepts audio commands
        } else if (d.namespace === 'twitch-embed') {
          if (d.eventName === 'ready' || d.eventName === 'video.ready') p.ready = true;
          if (d.eventName === 'offline') setStatus(key, 'offline');
          if (d.eventName === 'online' || d.eventName === 'playing') setStatus(key, null);
        }
      }
      if (p.ready && !wasReady) applyAudio(key);
      // Right after we change the sound, make sure the player really followed (it can miss a
      // command while starting up). Outside that window, the player's own controls are left alone.
      if (p.ready && Date.now() < (p.guardUntil || 0) && 'muted' in p.reported && p.reported.muted !== (key !== audioKey) && !p.correcting) {
        p.correcting = true;
        setTimeout(() => { p.correcting = false; applyAudio(key); }, 300);
      }
      return;
    }
  }
  window.addEventListener('message', onPlayerMessage);

  // YouTube only talks back once asked to "listen"; keep asking until it answers.
  function handshake(key) {
    const t = tiles.get(key);
    if (!t || t.player.kind !== 'youtube') return;
    let tries = 0;
    const ask = () => {
      if (!tiles.has(key) || t.player.ready || tries++ > 20) return;
      post(t, { event: 'listening', id: key, channel: 'widget' });
      setTimeout(ask, 500);
    };
    ask();
  }

  // ---------- live feed (what chat is watching, Destiny's live platforms, banned embeds) ----------
  const feed = { embeds: [], streams: {}, banned: [], ok: false };
  let feedTimer = null;
  function connectFeed() {
    let delay = 3000;
    const open = () => {
      let ws;
      try { ws = new WebSocket(FEED_URL); } catch { return; }
      ws.addEventListener('message', (ev) => {
        let m;
        try { m = JSON.parse(ev.data); } catch { return; }
        if (!m || typeof m.type !== 'string') return;
        if (m.type === 'dggApi:embeds') feed.embeds = Array.isArray(m.data) ? m.data : [];
        else if (m.type === 'dggApi:streamInfo') feed.streams = (m.data && m.data.streams) || {};
        else if (m.type === 'dggApi:bannedEmbeds') feed.banned = Array.isArray(m.data) ? m.data : [];
        else return;
        feed.ok = true;
        delay = 3000;
        clearTimeout(feedTimer);
        feedTimer = setTimeout(onFeed, 50); // the feed sends several messages in a burst
      });
      ws.addEventListener('close', () => { setTimeout(open, delay); delay = Math.min(delay * 2, 60000); });
    };
    open();
  }
  const sameId = (platform, a, b) => (platform === 'youtube' ? a === b : String(a).toLowerCase() === String(b).toLowerCase());
  function feedItem(key) {
    if (key === CURRENT) return null;
    const [p, id] = splitKey(key);
    const e = feed.embeds.find((x) => x.mediaItem && x.mediaItem.identifier.platform.toLowerCase() === p && sameId(p, x.mediaItem.identifier.mediaId, id));
    return e ? e.mediaItem.metadata || {} : null;
  }
  function bannedReason(key) {
    if (key === CURRENT) return null;
    const [p, id] = splitKey(key);
    const b = feed.banned.find((x) => x && String(x.platform).toLowerCase() === p && sameId(p, x.name, id));
    return b ? (b.reason || '').trim() || 'No reason given' : null;
  }
  function destinyLive() {
    return Object.values(feed.streams || {})
      .filter((s) => s && s.live && s.id && MAP[s.platform])
      .map((s) => ({ key: `${s.platform}/${s.id}`, name: 'Destiny', platform: PLATFORM_NAMES[s.platform], title: s.status_text || '', viewers: s.viewers, preview: s.preview }));
  }
  function chatWatching() {
    return feed.embeds
      .filter((e) => e.mediaItem && MAP[e.mediaItem.identifier.platform.toLowerCase()])
      .map((e) => {
        const id = e.mediaItem.identifier;
        const md = e.mediaItem.metadata || {};
        const p = id.platform.toLowerCase();
        return { key: `${p}/${id.mediaId}`, name: md.displayName || id.mediaId, platform: PLATFORM_NAMES[p] || p, title: md.title || '', live: md.live, count: e.count, preview: md.previewUrl };
      })
      .filter((s) => !bannedReason(s.key))
      .sort((a, b) => (b.count || 0) - (a.count || 0))
      .slice(0, 8);
  }

  // ---------- titles ----------
  const ytInfo = new Map(); // video id -> { title, author } | 'pending'
  function lookupYouTube(id) {
    if (ytInfo.has(id)) return;
    ytInfo.set(id, 'pending');
    fetch(`https://www.youtube.com/oembed?format=json&url=${enc('https://www.youtube.com/watch?v=' + id)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((j) => { ytInfo.set(id, j ? { title: j.title, author: j.author_name } : null); refreshTileInfo(); refreshPopover(); })
      .catch(() => ytInfo.set(id, null));
  }

  // What to show for a stream: a name (bold), a secondary line, and a full description.
  function describe(key) {
    if (key === CURRENT) {
      const badges = [...document.querySelectorAll('#control-badges .badge__text')].map((b) => b.textContent.trim());
      const title = document.getElementById('control-title')?.textContent.trim();
      const name = badges[badges.length - 1] || 'Current stream';
      return { name, meta: badges.length > 2 ? badges[1] : '', full: title || name };
    }
    const [p, rest] = splitKey(key);
    const md = feedItem(key);
    const platform = PLATFORM_NAMES[p] || p;
    if (p === 'youtube') {
      const yt = ytInfo.get(rest);
      if (!md && yt === undefined) lookupYouTube(rest);
      const title = (md && md.title) || (yt && yt !== 'pending' && yt.title) || rest;
      const channel = (md && md.displayName) || (yt && yt !== 'pending' && yt.author) || 'YouTube';
      return { name: title, meta: channel, full: `${title} · ${channel}` };
    }
    const base = p.endsWith('-vod') ? rest.split('/')[0] : rest;
    const name = (md && md.displayName) || base;
    return { name, meta: platform, full: md && md.title ? `${name} · ${md.title}` : `${name} · ${platform}` };
  }

  // ---------- icons (Lucide, same set the site and kickstiny use) ----------
  const ICONS = {
    plus: '<path d="M5 12h14"/><path d="M12 5v14"/>',
    x: '<path d="M18 6 6 18"/><path d="m6 6 12 12"/>',
    grid: '<rect width="7" height="7" x="3" y="3" rx="1"/><rect width="7" height="7" x="14" y="3" rx="1"/><rect width="7" height="7" x="14" y="14" rx="1"/><rect width="7" height="7" x="3" y="14" rx="1"/>',
    square: '<rect width="18" height="18" x="3" y="3" rx="2"/>',
    vol: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><path d="M16 9a5 5 0 0 1 0 6"/><path d="M19.364 18.364a9 9 0 0 0 0-12.728"/>',
    volX: '<path d="M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z"/><line x1="22" x2="16" y1="9" y2="15"/><line x1="16" x2="22" y1="9" y2="15"/>',
    max: '<path d="M15 3h6v6"/><path d="m21 3-7 7"/><path d="m3 21 7-7"/><path d="M9 21H3v-6"/>',
    min: '<path d="m14 10 7-7"/><path d="M20 10h-6V4"/><path d="m3 21 7-7"/><path d="M4 14h6v6"/>',
    main: '<path d="M7 17V7h10"/><path d="M17 17 7 7"/>',
    ban: '<circle cx="12" cy="12" r="10"/><path d="m4.9 4.9 14.2 14.2"/>',
  };
  const icon = (name, size = 20, stroke = 2.5) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="${size}" height="${size}" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="${stroke}" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONS[name]}</svg>`;
  const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const compact = (n) => { try { return new Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(n); } catch { return String(n); } };

  // ---------- styles ----------
  // Values are the @destinygg/libstiny tokens kickstiny's controls bar is built from.
  const css = `
  .dggm-root {
    --dggm-surface: #18191b; --dggm-border: #363a3f; --dggm-fg: #edeef0; --dggm-fg-subtle: #777b84;
    --dggm-hover: #2e3135; --dggm-pressed: #272a2d; --dggm-tip-bg: #edeef0; --dggm-tip-fg: #111113;
    --dggm-danger: #e5484d; --dggm-danger-dim: #8c333a; --dggm-accent: #0090ff;
    --dggm-mono: "JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
    --dggm-sans: Inter, system-ui, sans-serif;
    --dggm-ease: cubic-bezier(0.165, 0.84, 0.44, 1);
  }
  /* The site sizes #embed itself (aspect-ratio, and in theater mode position:absolute + inset:0),
     so we never touch #embed's own layout. The site's player stays in the flow, blanked and
     invisible, so the box keeps exactly the size the site expects in every mode; the grid
     overlays it. */
  #embed.dggm-active > iframe.embed-frame { visibility: hidden !important; }
  #embed.dggm-active > .offline-image,
  #embed.dggm-active > #latest-vod,
  #embed.dggm-active > #stream-block { display: none !important; }

  .dggm-grid-host { position: absolute; inset: 0; z-index: 5; }
  .dggm-grid { position: absolute; inset: 0; display: grid; gap: 2px; background: #111113; }
  .dggm-tile { position: relative; min-width: 0; min-height: 0; background: #000; }
  .dggm-tile > iframe { width: 100%; height: 100%; border: 0; display: block; }
  .dggm-tile--audio { box-shadow: inset 0 0 0 1px var(--dggm-border); }

  /* Offline / blocked card in the middle of a tile */
  .dggm-status { position: absolute; inset: 0; z-index: 1; display: none; align-items: center; justify-content: center; pointer-events: none; }
  .dggm-tile--blocked .dggm-status { display: flex; }
  /* Offline: players show their own offline screen, so we only label the corner chip. */
  .dggm-handle__text { display: none; font: 600 .75rem/1 var(--dggm-sans); }
  .dggm-tile--offline .dggm-handle { width: auto; padding: 0 .5rem 0 .625rem; gap: .375rem; }
  .dggm-tile--offline .dggm-handle__text { display: inline; }
  .dggm-status__card { display: flex; align-items: center; gap: .5rem; max-width: calc(100% - 2rem); box-sizing: border-box;
    background: rgba(24, 25, 27, .92); border: 1px solid var(--dggm-border); border-radius: .5rem; padding: .5rem .75rem;
    color: var(--dggm-fg); font: 600 .88rem/1.25rem var(--dggm-sans); }
  .dggm-status__card svg { flex: none; color: var(--dggm-fg-subtle); }
  .dggm-tile--blocked .dggm-status__card svg { color: var(--dggm-danger); }
  .dggm-status__text { min-width: 0; }
  .dggm-status__text small { display: block; color: var(--dggm-fg-subtle); font-weight: 500; font-size: .81rem;
    overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }
  .dggm-tile--offline .dggm-info__dot, .dggm-tile--blocked .dggm-info__dot { animation: none; background-color: var(--dggm-fg-subtle); }

  /* Edge tab: always visible, shows whether this stream has the sound, and is where the controls
     open from. It sits on the middle of the tile's right edge because YouTube, Twitch and Kick all
     put their own controls in the corners and along the top and bottom. The players are
     cross-origin iframes, so the page never learns the pointer is over a tile (:hover on the tile
     doesn't fire); the tab catches the pointer instead, and only it blocks the player underneath. */
  .dggm-handle {
    position: absolute; right: 0; top: 50%; transform: translateY(-50%); z-index: 2; box-sizing: border-box;
    width: 1.75rem; height: 2.75rem; display: flex; align-items: center; justify-content: center;
    background-color: var(--dggm-surface); border: 1px solid var(--dggm-border); border-right: 0;
    border-radius: .5rem 0 0 .5rem; color: var(--dggm-fg-subtle); opacity: .75; cursor: pointer;
    transition: opacity 200ms var(--dggm-ease);
  }
  .dggm-tile--audio .dggm-handle { color: var(--dggm-fg); opacity: 1; }
  .dggm-handle:hover { opacity: 1; }

  /* kickstiny .controls-bar, opening from the tab */
  .dggm-bar {
    position: absolute; right: .25rem; top: 50%; transform: translateY(-50%); z-index: 3; max-width: calc(100% - .5rem); box-sizing: border-box;
    display: flex; align-items: center; justify-content: space-between; gap: .25rem;
    background-color: var(--dggm-surface); border: 1px solid var(--dggm-border);
    border-radius: .5rem; padding: .25rem; color: var(--dggm-fg); font: 600 .88rem/1.25rem var(--dggm-sans);
    opacity: 0; pointer-events: none; transition: opacity 200ms var(--dggm-ease);
  }
  .dggm-tile:has(.dggm-handle:hover) .dggm-bar, .dggm-bar:hover, .dggm-bar:focus-within,
  .dggm-tile:hover .dggm-bar, .dggm-tile--peek .dggm-bar { opacity: 1; pointer-events: auto; }
  .dggm-bar__left, .dggm-bar__right { display: flex; align-items: center; gap: .25rem; min-width: 0; }
  .dggm-bar__left { padding-inline: .5rem .25rem; }
  .dggm-bar__sep { align-self: stretch; width: 1px; margin: .25rem .125rem; background-color: var(--dggm-border); flex: none; }

  /* kickstiny .channel-info */
  .dggm-info { user-select: none; display: flex; align-items: center; gap: .5rem; min-width: 0; }
  .dggm-info__name { font: 700 .88rem/1.25rem var(--dggm-mono); display: flex; align-items: center; gap: .25rem; min-width: 0; }
  .dggm-info__name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 24ch; }
  .dggm-info__dot { flex: none; width: .5rem; height: .5rem; border-radius: 999px; background-color: var(--dggm-danger); animation: dggm-pulse 5s ease-in-out infinite; }
  .dggm-info__meta { font: 400 .88rem/1.25rem var(--dggm-mono); color: var(--dggm-fg-subtle); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 16ch; }
  @keyframes dggm-pulse { 0%, 100% { background-color: var(--dggm-danger-dim); } 50% { background-color: var(--dggm-danger); } }

  /* libstiny .button--tertiary.button--icon-only, with the toolbar hover steps */
  .dggm-icon-btn {
    display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0; box-sizing: border-box;
    height: 2.5rem; aspect-ratio: 1 / 1; padding: 0; border: none; background: none; color: var(--dggm-fg);
    border-radius: .625rem; cursor: pointer; position: relative; transition: all 150ms ease;
  }
  .dggm-icon-btn:hover { background-color: var(--dggm-hover); }
  .dggm-icon-btn:active { background-color: var(--dggm-pressed); }
  .dggm-icon-btn:focus-visible { outline: 2px solid var(--dggm-fg); outline-offset: -2px; }
  /* labelled variant: libstiny .button--tertiary.button--small (icon + text) */
  .dggm-icon-btn--label { aspect-ratio: auto; height: 2rem; padding: 0 .75rem 0 .5rem; gap: .375rem;
    border-radius: .5rem; font: 600 .88rem/1.25rem var(--dggm-sans); white-space: nowrap; }
  .dggm-icon-btn--label svg { width: 16px; height: 16px; flex: none; }
  .dggm-icon-btn--label[aria-pressed="true"] { background-color: var(--dggm-pressed); color: var(--dggm-fg); }
  .dggm-icon-btn--label.dggm-btn-audio[aria-pressed="true"] { cursor: default; }
  .dggm-icon-btn--remove { height: 2rem; border-radius: .5rem; color: var(--dggm-fg-subtle); }
  .dggm-icon-btn--remove svg { width: 16px; height: 16px; }
  .dggm-icon-btn--remove:hover { color: var(--dggm-danger); }
  .dggm-btn-main[hidden], .dggm-slider[hidden] { display: none; }

  /* kickstiny .slider (volume) */
  .dggm-slider { -webkit-appearance: none; appearance: none; width: 5rem; height: 1.25rem; margin: 0 .25rem; padding: 0;
    background: transparent; cursor: pointer; flex: none; --v: 100%; }
  .dggm-slider:focus-visible { outline: 2px solid var(--dggm-fg); outline-offset: 2px; border-radius: 4px; }
  .dggm-slider::-webkit-slider-runnable-track { height: 3px; border-radius: 999px;
    background: linear-gradient(var(--dggm-fg), var(--dggm-fg)) 0 / var(--v) 100% no-repeat, var(--dggm-fg-subtle); }
  .dggm-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 1rem; height: 1rem; margin-top: calc((3px - 1rem) / 2);
    border-radius: 10px; background: var(--dggm-fg); }
  .dggm-slider::-moz-range-track { height: 3px; border-radius: 999px; background: var(--dggm-fg-subtle); }
  .dggm-slider::-moz-range-progress { height: 3px; border-radius: 999px; background: var(--dggm-fg); }
  .dggm-slider::-moz-range-thumb { width: 1rem; height: 1rem; border: 0; border-radius: 10px; background: var(--dggm-fg); }

  /* kickstiny .tooltip (below the button, since the bar sits at the top of the tile) */
  .dggm-icon-btn[data-tip]::after {
    content: attr(data-tip); position: absolute; top: calc(100% + 6px); right: 0; z-index: 3;
    background-color: var(--dggm-tip-bg); color: var(--dggm-tip-fg); font: 600 .75rem/1.125rem var(--dggm-sans);
    padding: .25rem .5rem; border-radius: .375rem; white-space: nowrap; pointer-events: none;
    opacity: 0; transition: opacity 150ms ease;
  }
  .dggm-icon-btn[data-tip]:hover::after, .dggm-icon-btn[data-tip]:focus-visible::after { opacity: 1; }

  /* smaller tiles: drop the platform, then button text (tooltips still explain), then the name */
  .dggm-tile--compact .dggm-info__meta { display: none; }
  .dggm-tile--narrow .dggm-btn-text { display: none; }
  .dggm-tile--narrow .dggm-icon-btn--label { padding: 0; aspect-ratio: 1 / 1; justify-content: center; }
  .dggm-tile--narrow .dggm-slider { width: 3.5rem; }
  .dggm-tile--tiny .dggm-bar__left, .dggm-tile--tiny .dggm-bar__sep { display: none; }
  .dggm-tile--tiny .dggm-bar { justify-content: flex-end; }
  .dggm-tile--tiny .dggm-slider { display: none; }

  /* page controls live in the site's own #control-buttons row and use its button classes */
  .dggm-page-btn .dggm-count { font: 700 .75rem/1.125rem var(--dggm-mono); color: #afb3ba; background: #212225;
    border-radius: 999px; padding: 0 .375rem; margin-left: .125rem; }
  .dggm-page-btn[aria-expanded="true"] { background-color: #212225; }
  .dggm-floating { position: absolute; top: .5rem; right: .5rem; z-index: 6; display: flex; gap: .25rem;
    background: #18191b; border: 1px solid #363a3f; border-radius: .5rem; padding: .25rem; }

  /* Add Stream popover (libstiny popover + input) */
  .dggm-pop { position: fixed; z-index: 1000; width: min(400px, calc(100vw - 16px)); max-height: min(520px, calc(100vh - 16px));
    overflow: auto; box-sizing: border-box; padding: .75rem; background: var(--dggm-surface); border: 1px solid var(--dggm-border);
    border-radius: .75rem; box-shadow: 0 16px 40px rgba(0, 0, 0, .5); color: var(--dggm-fg); font: 500 .88rem/1.25rem var(--dggm-sans); }
  .dggm-pop[hidden] { display: none; }
  .dggm-pop__form { display: flex; gap: .5rem; margin: 0; }
  .dggm-input { flex: 1; min-width: 0; height: 2.5rem; box-sizing: border-box; padding: 0 .75rem; background: #111113;
    border: 1px solid var(--dggm-border); border-radius: .625rem; color: var(--dggm-fg); font: 500 .88rem/1.25rem var(--dggm-sans); outline: none; }
  .dggm-input::placeholder { color: var(--dggm-fg-subtle); }
  .dggm-input:focus { border-color: var(--dggm-accent); }
  .dggm-pop__error { margin: .5rem 0 0; color: var(--dggm-danger); font-size: .81rem; }
  .dggm-pop__error:empty { display: none; }
  .dggm-pop__label { margin: .875rem 0 .25rem; font: 700 .75rem/1.125rem var(--dggm-sans); letter-spacing: .1em; text-transform: uppercase; color: var(--dggm-fg-subtle); }
  .dggm-pop__list { list-style: none; margin: 0; padding: 0; }
  .dggm-sug { display: flex; align-items: center; gap: .625rem; width: 100%; padding: .375rem; border: 0; border-radius: .5rem;
    background: none; color: inherit; text-align: left; cursor: pointer; font: inherit; }
  .dggm-sug:hover:not(:disabled), .dggm-sug:focus-visible { background: #212225; outline: none; }
  .dggm-sug:disabled { cursor: default; opacity: .55; }
  .dggm-sug__thumb { flex: none; width: 4.5rem; aspect-ratio: 16 / 9; border-radius: .375rem; object-fit: cover; background: #212225; }
  .dggm-sug__body { flex: 1; min-width: 0; display: flex; flex-direction: column; }
  .dggm-sug__name { display: flex; align-items: center; gap: .375rem; font: 700 .88rem/1.25rem var(--dggm-mono); min-width: 0; }
  .dggm-sug__name span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  .dggm-sug__platform { font: 400 .75rem/1rem var(--dggm-mono); color: var(--dggm-fg-subtle); flex: none; }
  .dggm-sug__title { color: var(--dggm-fg-subtle); font-size: .81rem; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .dggm-sug__side { flex: none; font: 700 .75rem/1.125rem var(--dggm-mono); color: #afb3ba; background: #212225; border-radius: 999px; padding: 0 .375rem; white-space: nowrap; }
  .dggm-sug .dggm-info__dot { width: .4rem; height: .4rem; }
  .dggm-pop__note { margin: .75rem 0 0; color: var(--dggm-fg-subtle); font-size: .81rem; }

  /* chat embed links that are already in your grid */
  a.dggm-in-grid { outline: 2px solid #0090ff; outline-offset: 1px; border-radius: 4px; }

  /* kickstiny-style toast */
  .dggm-toast { position: absolute; top: 3.5rem; left: 50%; transform: translateX(-50%); z-index: 7;
    background-color: #edeef0; color: #111113; font: 600 .75rem/1.125rem Inter, system-ui, sans-serif;
    padding: .25rem .5rem; border-radius: .375rem; pointer-events: none; white-space: nowrap;
    animation: dggm-toast 1.8s var(--dggm-ease, ease) forwards; }
  @keyframes dggm-toast { 0% { opacity: 0; } 10%, 80% { opacity: 1; } 100% { opacity: 0; } }
  `;
  const style = document.createElement('style');
  style.id = 'dggm-style';
  style.textContent = css;
  document.head.appendChild(style);
  // kickstiny's mono face; falls back to the system monospace if the font can't load.
  if (!document.querySelector('link[href*="JetBrains+Mono"]')) {
    const font = document.createElement('link');
    font.rel = 'stylesheet';
    font.href = 'https://fonts.googleapis.com/css2?family=JetBrains+Mono:wght@400;700&display=swap';
    document.head.appendChild(font);
  }

  // ---------- DOM helpers ----------
  const embedEl = () => document.getElementById('embed');
  let gridHost = null; // light-DOM element in #embed holding the grid's shadow root
  let grid = null;
  let pageControls = null;
  const tiles = new Map(); // key -> { el, frame, audioBtn, slider, focusBtn, mainBtn, handle, player, status }

  const gridActive = () => list.length >= 2;

  // While the grid is up, the site's own player is hidden and silenced. The site rebuilds that
  // iframe asynchronously on every hash change, so a watcher keeps re-blanking it.
  function blankNative() {
    const f = nativeFrame();
    if (!f || f.getAttribute('src') === 'about:blank') return;
    nativeSaved = f.src;
    f.src = 'about:blank';
  }
  new MutationObserver(() => { if (gridActive()) blankNative(); })
    .observe(embedEl() || document.body, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });

  // Ask the site to re-route to the current hash (it listens to popstate, not hashchange).
  const siteReroute = () => window.dispatchEvent(new PopStateEvent('popstate', { state: null }));

  // Hand the player back to the site, showing `key` (or whatever it had before).
  function restoreNative(key) {
    if (key && key !== CURRENT) history.replaceState(null, '', location.pathname + location.search + '#' + key);
    const f = nativeFrame();
    if (f && f.getAttribute('src') === 'about:blank' && (!key || key === CURRENT) && nativeSaved) {
      f.src = nativeSaved;
      return;
    }
    siteReroute();
    // If the site thinks nothing changed (same stream as before the grid), it won't rebuild its
    // blanked player, so put its address back ourselves.
    setTimeout(() => {
      if (gridActive()) return;
      const g = nativeFrame();
      const url = (key && resolveUrl(key)) || nativeSaved;
      if (g && url && g.getAttribute('src') === 'about:blank') g.src = url;
    }, 800);
  }

  function toast(msg) {
    const e = embedEl();
    if (!e) return;
    const t = document.createElement('div');
    t.className = 'dggm-toast';
    t.textContent = msg;
    e.appendChild(t);
    setTimeout(() => t.remove(), 1900);
  }

  function iconBtn(name, tip, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dggm-icon-btn';
    b.innerHTML = icon(name);
    b.dataset.tip = tip;
    b.setAttribute('aria-label', tip);
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); onClick(ev); });
    return b;
  }
  // Icon + text button for the tile bar. `tip` (tooltip / accessible name) says what clicking does.
  function labelBtn(name, text, tip, onClick, extraClass = '') {
    const b = iconBtn(name, tip, onClick);
    b.className = `dggm-icon-btn dggm-icon-btn--label ${extraClass}`.trim();
    setLabelBtn(b, name, text, tip);
    return b;
  }
  function setLabelBtn(b, name, text, tip) {
    b.innerHTML = `${icon(name, 16)}<span class="dggm-btn-text"></span>`;
    b.querySelector('.dggm-btn-text').textContent = text;
    b.dataset.tip = tip;
    b.setAttribute('aria-label', tip);
  }

  // A button that looks like the site's own (libstiny .button--secondary).
  function pageBtn(name, text, title, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'button button--secondary dggm-page-btn';
    b.title = title;
    b.innerHTML = `${name ? icon(name, 20, 2) : ''}<span class="dggm-page-btn__text">${text}</span>`;
    b.addEventListener('click', (ev) => { ev.preventDefault(); onClick(ev); });
    return b;
  }

  // ---------- Add Stream popover ----------
  let pop = null;
  let popAnchor = null;
  function buildPopover() {
    pop = document.createElement('div');
    pop.className = 'dggm-root dggm-pop';
    pop.setAttribute('role', 'dialog');
    pop.setAttribute('aria-label', 'Add a stream');
    pop.hidden = true;
    pop.innerHTML = `
      <form class="dggm-pop__form">
        <input class="dggm-input" type="text" autocomplete="off" spellcheck="false"
          placeholder="Paste a Twitch, Kick or YouTube link" aria-label="Stream link or platform/name">
        <button type="submit" class="button button--primary dggm-pop__add">Add</button>
      </form>
      <p class="dggm-pop__error" role="alert"></p>
      <div class="dggm-pop__sections"></div>`;
    pop.querySelector('form').addEventListener('submit', (ev) => {
      ev.preventDefault();
      const input = pop.querySelector('.dggm-input');
      const k = keyFromInput(input.value);
      const err = !input.value.trim() ? 'Paste a link, or type something like twitch/xqc'
        : !(k && resolveUrl(k)) ? "That doesn't look like a Twitch, Kick, YouTube, Rumble or Vimeo stream"
          : addStream(k);
      pop.querySelector('.dggm-pop__error').textContent = err || '';
      if (!err) input.value = '';
    });
    pop.addEventListener('click', (ev) => {
      const b = ev.target.closest('.dggm-sug');
      if (!b || b.disabled) return;
      const err = addStream(b.dataset.key);
      pop.querySelector('.dggm-pop__error').textContent = err || '';
    });
    document.body.appendChild(pop);
  }
  function sugItem(s) {
    const inGrid = list.includes(s.key);
    const full = !inGrid && list.length >= MAX_STREAMS;
    const side = inGrid ? 'In grid' : s.count ? `${compact(s.count)} watching` : s.viewers ? `${compact(s.viewers)} viewers` : '';
    return `<li><button type="button" class="dggm-sug" data-key="${esc(s.key)}" ${inGrid || full ? 'disabled' : ''}
        title="${esc(inGrid ? 'Already in your grid' : full ? 'Grid is full' : `Add ${s.name}`)}">
      ${s.preview ? `<img class="dggm-sug__thumb" src="${esc(s.preview)}" alt="" loading="lazy">` : '<span class="dggm-sug__thumb"></span>'}
      <span class="dggm-sug__body">
        <span class="dggm-sug__name">${s.live !== false ? '<span class="dggm-info__dot"></span>' : ''}<span>${esc(s.name)}</span></span>
        <span class="dggm-sug__title"><span class="dggm-sug__platform">${esc(s.platform)}</span>${s.title ? ' · ' + esc(s.title) : ''}</span>
      </span>
      ${side ? `<span class="dggm-sug__side">${esc(side)}</span>` : ''}
    </button></li>`;
  }
  function refreshPopover() {
    if (!pop || pop.hidden) return;
    const destiny = destinyLive();
    const watching = chatWatching().filter((s) => !destiny.some((d) => d.key === s.key));
    let html = '';
    if (destiny.length) html += `<p class="dggm-pop__label">Destiny is live</p><ul class="dggm-pop__list">${destiny.map(sugItem).join('')}</ul>`;
    if (watching.length) html += `<p class="dggm-pop__label">Chat is watching</p><ul class="dggm-pop__list">${watching.map(sugItem).join('')}</ul>`;
    if (!html) html = `<p class="dggm-pop__note">${feed.ok ? 'Nothing being watched right now.' : 'Loading what chat is watching…'}</p>`;
    if (list.length >= MAX_STREAMS) html = `<p class="dggm-pop__note">Your grid is full (${MAX_STREAMS}/${MAX_STREAMS}). Remove a stream to add another.</p>` + html;
    const sec = pop.querySelector('.dggm-pop__sections');
    if (sec.innerHTML !== html) sec.innerHTML = html;
  }
  function placePopover() {
    if (!pop || pop.hidden || !popAnchor) return;
    const r = popAnchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    const left = Math.max(8, Math.min(r.left, innerWidth - w - 8));
    const below = r.bottom + 8;
    const top = below + h <= innerHeight - 8 || r.top < h + 16 ? Math.min(below, innerHeight - h - 8) : r.top - h - 8;
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(8, top)}px`;
  }
  function openPopover(anchor) {
    if (!pop || !pop.isConnected) buildPopover();
    popAnchor = anchor;
    pop.hidden = false;
    pop.querySelector('.dggm-pop__error').textContent = '';
    anchor.setAttribute('aria-expanded', 'true');
    refreshPopover();
    placePopover();
    pop.querySelector('.dggm-input').focus();
  }
  function closePopover() {
    if (!pop || pop.hidden) return false;
    pop.hidden = true;
    if (popAnchor) popAnchor.setAttribute('aria-expanded', 'false');
    return true;
  }
  const togglePopover = (anchor) => (pop && !pop.hidden ? closePopover() : openPopover(anchor));
  document.addEventListener('mousedown', (ev) => {
    if (pop && !pop.hidden && !pop.contains(ev.target) && !(popAnchor && popAnchor.contains(ev.target))) closePopover();
  }, true);
  window.addEventListener('resize', placePopover);
  window.addEventListener('scroll', placePopover, true);

  function buildPageControls() {
    const add = pageBtn('plus', 'Add Stream', 'Add a stream next to this one', () => togglePopover(add));
    add.setAttribute('aria-haspopup', 'dialog');
    add.setAttribute('aria-expanded', 'false');
    const count = document.createElement('span');
    count.className = 'dggm-count';
    add.append(count);
    const exit = pageBtn('square', 'Exit Grid', 'Close the grid and keep watching one stream (Esc)', () => clearGrid());
    const hostRow = document.getElementById('control-buttons');
    if (hostRow) {
      const wrap = document.createElement('span');
      wrap.className = 'dggm-root dggm-page';
      wrap.style.display = 'contents';
      wrap.append(add, exit);
      hostRow.append(wrap); // after the site's own buttons, so Subscribe stays first
      pageControls = { wrap, add, count, exit };
    } else {
      // Fallback if the site's control row isn't there: a kickstiny-style bar on the player.
      const wrap = document.createElement('div');
      wrap.className = 'dggm-root dggm-floating';
      const a = iconBtn('plus', 'Add stream', () => togglePopover(a));
      const x = iconBtn('square', 'Exit grid', () => clearGrid());
      wrap.append(a, x);
      embedEl().appendChild(wrap);
      pageControls = { wrap, add: a, count: null, exit: x };
    }
  }

  function updatePageControls() {
    const { wrap, count, exit } = pageControls;
    if (!wrap.isConnected) return;
    exit.style.display = gridActive() ? '' : 'none';
    if (count) {
      count.textContent = `${list.length}/${MAX_STREAMS}`;
      count.style.display = gridActive() ? '' : 'none';
    }
  }

  // ---------- layout ----------
  function layout() {
    const n = list.length;
    const e = embedEl();
    const tall = e && e.clientHeight > e.clientWidth * 0.9;
    const focusIdx = focusKey ? list.indexOf(focusKey) : -1;
    grid.style.gridTemplateColumns = '';
    grid.style.gridTemplateRows = '';
    const place = (t, col, row) => { t.el.style.gridColumn = col; t.el.style.gridRow = row; };
    // Tiles are placed with CSS, never reordered in the DOM: moving an iframe reloads it.
    if (focusIdx >= 0) {
      if (tall) { grid.style.gridTemplateRows = '3fr 1fr'; grid.style.gridTemplateColumns = `repeat(${n - 1}, 1fr)`; }
      else { grid.style.gridTemplateColumns = '3fr 1fr'; grid.style.gridTemplateRows = `repeat(${n - 1}, 1fr)`; }
      let slot = 1;
      list.forEach((k) => {
        const t = tiles.get(k);
        if (!t) return;
        if (k === focusKey) place(t, tall ? '1 / -1' : '1', tall ? '1' : '1 / -1');
        else { place(t, tall ? String(slot) : '2', tall ? '2' : String(slot)); slot++; }
      });
    } else if (n === 2) {
      grid.style.gridTemplateColumns = tall ? '1fr' : '1fr 1fr';
      grid.style.gridTemplateRows = tall ? '1fr 1fr' : '1fr';
      list.forEach((k, i) => { const t = tiles.get(k); if (t) place(t, tall ? '1' : String(i + 1), tall ? String(i + 1) : '1'); });
    } else if (n === 3) {
      // first stream large, the other two stacked beside (or below) it
      grid.style.gridTemplateColumns = tall ? '1fr 1fr' : '2fr 1fr';
      grid.style.gridTemplateRows = tall ? '2fr 1fr' : '1fr 1fr';
      list.forEach((k, i) => {
        const t = tiles.get(k);
        if (!t) return;
        if (i === 0) place(t, tall ? '1 / -1' : '1', tall ? '1' : '1 / -1');
        else place(t, tall ? String(i) : '2', tall ? '2' : String(i));
      });
    } else {
      grid.style.gridTemplateColumns = '1fr 1fr';
      grid.style.gridTemplateRows = '1fr 1fr';
      list.forEach((k, i) => { const t = tiles.get(k); if (t) place(t, String((i % 2) + 1), String(Math.floor(i / 2) + 1)); });
    }
    requestAnimationFrame(sizeClasses);
  }

  function sizeClasses() {
    for (const t of tiles.values()) {
      const w = t.el.clientWidth;
      t.el.classList.toggle('dggm-tile--compact', w < 560); // drop the platform name
      t.el.classList.toggle('dggm-tile--narrow', w < 480); // icon-only buttons (tooltips explain)
      t.el.classList.toggle('dggm-tile--tiny', w < 280); // drop the channel name and slider
    }
  }

  // ---------- tiles ----------
  function makeTile(key) {
    const el = document.createElement('div');
    el.className = 'dggm-tile';
    el.dataset.key = key;
    const frame = document.createElement('iframe');
    frame.setAttribute('allow', ALLOW);
    frame.setAttribute('allowfullscreen', '');

    const bar = document.createElement('div');
    bar.className = 'dggm-bar';
    const left = document.createElement('div');
    left.className = 'dggm-bar__left';
    left.innerHTML = `<span class="dggm-info"><span class="dggm-info__name"><span class="dggm-info__dot"></span><span class="dggm-info__name-text"></span></span><span class="dggm-info__meta"></span></span>`;
    const right = document.createElement('div');
    right.className = 'dggm-bar__right';
    const audioBtn = labelBtn('volX', 'Listen', '', () => setAudio(key), 'dggm-btn-audio');
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.className = 'dggm-slider';
    slider.setAttribute('aria-label', 'Volume');
    slider.addEventListener('input', () => setVolume(key, Number(slider.value)));
    slider.addEventListener('wheel', (ev) => { ev.preventDefault(); setVolume(key, Math.max(0, Math.min(100, Number(slider.value) + (ev.deltaY < 0 ? 5 : -5)))); }, { passive: false });
    const focusBtn = labelBtn('max', 'Enlarge', '', () => toggleFocus(key), 'dggm-btn-focus');
    const mainBtn = labelBtn('main', 'Main', 'Make this the main stream: slot 1, shown in the page title', () => setMain(key), 'dggm-btn-main');
    const removeBtn = iconBtn('x', 'Remove from grid', () => removeStream(key));
    removeBtn.classList.add('dggm-icon-btn--remove');
    right.append(audioBtn, slider, focusBtn, mainBtn, removeBtn);
    const sep = document.createElement('span');
    sep.className = 'dggm-bar__sep';
    bar.append(left, sep, right);

    const status = document.createElement('div');
    status.className = 'dggm-status';
    status.innerHTML = '<div class="dggm-status__card"><span class="dggm-status__icon"></span><span class="dggm-status__text"></span></div>';

    // Always-visible corner handle: shows whether you hear this stream, and opens the bar.
    const handle = document.createElement('div');
    handle.className = 'dggm-handle';
    handle.setAttribute('aria-hidden', 'true');

    el.append(frame, status, handle, bar);
    // Show the bar briefly when a stream appears, so people see where its controls live.
    el.classList.add('dggm-tile--peek');
    setTimeout(() => el.classList.remove('dggm-tile--peek'), 3000);
    const src = srcFor(key);
    const t = { el, frame, left, audioBtn, slider, focusBtn, mainBtn, handle, status, statusKind: null, blocked: false,
      player: { kind: src ? kindOf(src) : 'reload', ready: false, reported: {} } };
    tiles.set(key, t);
    frame.addEventListener('load', () => handshake(key));
    if (src && !bannedReason(key)) frame.src = src;
    refreshTileInfo();
    refreshTileStatus(key);
    return t;
  }

  function refreshTileInfo() {
    for (const [key, t] of tiles) {
      const d = describe(key);
      const resolvable = key === CURRENT || resolveUrl(key);
      t.left.querySelector('.dggm-info__name-text').textContent = d.name;
      t.left.querySelector('.dggm-info__meta').textContent = resolvable ? d.meta : 'unsupported';
      t.left.title = d.full;
    }
  }

  // Offline / blocked card. `kind` is 'offline', 'blocked' or null.
  function setStatus(key, kind, detail = '') {
    const t = tiles.get(key);
    if (!t || (t.statusKind === kind && t.statusDetail === detail)) return;
    t.statusKind = kind;
    t.statusDetail = detail;
    t.el.classList.toggle('dggm-tile--offline', kind === 'offline');
    t.el.classList.toggle('dggm-tile--blocked', kind === 'blocked');
    const name = describe(key).name;
    t.status.querySelector('.dggm-status__icon').innerHTML = kind === 'blocked' ? icon('ban', 18) : '';
    t.status.querySelector('.dggm-status__text').innerHTML = kind === 'blocked' ? `Blocked on bigscreen<small>${esc(detail)}</small>` : '';
    t.handle.title = kind === 'offline' ? `${name} is offline` : '';
  }
  function refreshTileStatus(key) {
    const t = tiles.get(key);
    if (!t) return;
    const reason = bannedReason(key);
    if (reason) {
      t.blocked = true;
      if (t.frame.getAttribute('src') && t.frame.getAttribute('src') !== 'about:blank') t.frame.src = 'about:blank';
      setStatus(key, 'blocked', reason);
      return;
    }
    if (t.blocked) { // was blocked, now allowed again
      t.blocked = false;
      const src = srcFor(key);
      if (src) t.frame.src = src;
      setStatus(key, null);
    }
    const md = feedItem(key);
    const destiny = Object.values(feed.streams || {}).find((s) => s && s.id && `${s.platform}/${s.id}`.toLowerCase() === key.toLowerCase());
    if ((md && md.live === false && splitKey(key)[0] !== 'youtube') || (destiny && destiny.live === false)) setStatus(key, 'offline');
    else if (t.statusKind === 'offline' && t.player.kind !== 'twitch') setStatus(key, null); // Twitch reports its own online/offline
  }

  function updateTileState() {
    list.forEach((k, i) => {
      const t = tiles.get(k);
      if (!t) return;
      const hasAudio = k === audioKey;
      t.el.classList.toggle('dggm-tile--audio', hasAudio);
      t.audioBtn.setAttribute('aria-pressed', String(hasAudio));
      if (hasAudio) setLabelBtn(t.audioBtn, 'vol', 'Listening', `You’re hearing this stream (key ${i + 1})`);
      else setLabelBtn(t.audioBtn, 'volX', 'Listen', `Hear this stream instead, muting the other (key ${i + 1})`);
      // Volume only for the stream you hear, and only where the player lets us set it.
      t.slider.hidden = !(hasAudio && t.player.kind !== 'reload');
      const vol = volumes[k] ?? 100;
      t.slider.value = String(vol);
      t.slider.style.setProperty('--v', `${vol}%`);
      t.handle.innerHTML = `${icon(hasAudio ? 'vol' : 'volX', 16)}<span class="dggm-handle__text">Offline</span>`;
      const focused = k === focusKey;
      t.focusBtn.setAttribute('aria-pressed', String(focused));
      if (focused) setLabelBtn(t.focusBtn, 'min', 'Shrink', 'Back to equal sizes (F)');
      else setLabelBtn(t.focusBtn, 'max', 'Enlarge', hasAudio ? 'Make this stream big, the others small (F)' : 'Make this stream big, the others small');
      t.mainBtn.hidden = i === 0;
    });
  }

  // Move the sound to another stream. YouTube/Twitch switch instantly; other players reload.
  function setAudio(key) {
    if (key === audioKey || !tiles.has(key)) return;
    const prev = audioKey;
    audioKey = key;
    persist();
    applyAudio(prev);
    applyAudio(key);
    updateTileState();
  }
  function setVolume(key, v) {
    volumes[key] = v;
    persist();
    const t = tiles.get(key);
    if (t) { t.slider.value = String(v); t.slider.style.setProperty('--v', `${v}%`); }
    applyAudio(key);
  }
  function toggleFocus(key) {
    focusKey = focusKey === key ? null : key;
    persist();
    render();
  }
  // Make a stream slot 1: it leads the layout, and the site's title/badges show it.
  function setMain(key) {
    const i = list.indexOf(key);
    if (i <= 0) return;
    list.splice(i, 1);
    list.unshift(key);
    persist();
    if (key !== CURRENT) {
      history.replaceState(null, '', location.pathname + location.search + '#' + key);
      siteReroute(); // the site updates "Embedding …"; its own player is re-blanked by our watcher
    }
    render();
  }

  function render() {
    const e = embedEl();
    if (!e) return;
    e.classList.add('dggm-root');
    if (!pageControls || !pageControls.wrap.isConnected) buildPageControls();
    updatePageControls();
    markChatLinks();
    refreshPopover();

    if (!gridActive()) {
      if (gridHost) { gridHost.remove(); gridHost = null; grid = null; tiles.clear(); }
      e.classList.remove('dggm-active');
      return;
    }

    e.classList.add('dggm-active');
    blankNative();
    if (!gridHost || !gridHost.isConnected) {
      // The grid lives in a shadow root. The site rebuilds its player with
      // embedWrap.querySelector('iframe') + replaceChild; if that query found one of our tile
      // iframes the site's code would throw, leaving its title, badges and player stale.
      // Shadow DOM keeps our iframes out of its queries (and its CSS out of our tiles).
      gridHost = document.createElement('div');
      gridHost.className = 'dggm-grid-host';
      const root = gridHost.attachShadow({ mode: 'open' });
      const st = document.createElement('style');
      st.textContent = css;
      grid = document.createElement('div');
      grid.className = 'dggm-root dggm-grid';
      root.append(st, grid);
      e.appendChild(gridHost);
      tiles.clear();
    }
    if (!list.includes(audioKey)) audioKey = list[0];
    if (focusKey && !list.includes(focusKey)) focusKey = null;
    for (const [k, t] of tiles) if (!list.includes(k)) { t.el.remove(); tiles.delete(k); }
    for (const k of list) if (!tiles.has(k)) grid.appendChild(makeTile(k).el);
    updateTileState();
    layout();
  }

  function onFeed() {
    refreshTileInfo();
    for (const k of tiles.keys()) refreshTileStatus(k);
    refreshPopover();
  }

  // ---------- list operations ----------
  // Returns an error message, or '' when the stream was added.
  function addStream(key) {
    if (list.includes(key)) { toast('Already in the grid'); return 'Already in your grid'; }
    const reason = bannedReason(key);
    if (reason) { toast(`Blocked on bigscreen: ${reason}`); return `Blocked on bigscreen: ${reason}`; }
    if (list.length >= MAX_STREAMS) { toast(`Grid is full (${MAX_STREAMS} streams max)`); return `Grid is full (${MAX_STREAMS} streams max). Remove one first.`; }
    if (list.length === 0) {
      const cur = currentHashKey();
      const f = nativeFrame();
      if (cur && cur !== key) list.push(cur);
      else if (!cur && f && f.src && f.src !== 'about:blank') {
        // Nothing in the hash (the default stream): keep showing its URL as tile 1.
        cache.set(CURRENT, f.src);
        list.push(CURRENT);
      }
      audioKey = list[0] || key;
    }
    list.push(key);
    persist();
    render();
    if (list.length >= 2) toast(`Added ${describe(key).name}`);
    return '';
  }

  // Back to a single stream: drop the grid and let the site's player show `keep`.
  function exitGrid(keep) {
    list = [];
    focusKey = null;
    audioKey = null;
    persist();
    render();
    restoreNative(keep);
  }

  function removeStream(key) {
    list = list.filter((k) => k !== key);
    if (list.length <= 1) return exitGrid(list[0]);
    persist();
    render();
  }

  const clearGrid = () => exitGrid(focusKey || audioKey || list[0]);

  // Normal click on an embed link while the grid is showing: that embed replaces tile 1.
  window.addEventListener('hashchange', () => {
    if (!gridActive()) return;
    const k = currentHashKey();
    if (!k || list.includes(k)) { blankNative(); return; }
    const old = list[0];
    list[0] = k;
    const t = tiles.get(old);
    if (t) { t.el.remove(); tiles.delete(old); }
    if (focusKey === old) focusKey = k;
    if (audioKey === old) audioKey = k;
    persist();
    render();
  });

  // ---------- keyboard shortcuts ----------
  document.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tgt = ev.target;
    const typing = tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName));
    if (ev.key === 'Escape') {
      if (closePopover()) { ev.preventDefault(); popAnchor && popAnchor.focus(); return; }
      if (!typing && gridActive() && !document.fullscreenElement) { ev.preventDefault(); clearGrid(); }
      return;
    }
    if (typing || !gridActive()) return;
    if (/^[1-4]$/.test(ev.key)) {
      const k = list[Number(ev.key) - 1];
      if (!k) return;
      ev.preventDefault();
      if (k !== audioKey) { setAudio(k); toast(`Listening to ${describe(k).name}`); }
    } else if (ev.key === 'f' || ev.key === 'F') {
      ev.preventDefault();
      toggleFocus(audioKey);
    }
  });

  // ---------- chat: Shift+click to add, and mark links already in the grid ----------
  function onClick(ev) {
    if (ev.button !== 0) return;
    const a = ev.target.closest && ev.target.closest('a[href]');
    if (!a || a.closest('.dggm-grid, .dggm-page, .dggm-floating, .dggm-pop')) return;
    const key = keyFromHref(a.getAttribute('href'));
    if (!key || !resolveUrl(key)) return;
    if (!ev.shiftKey) return; // a plain click keeps the site's behaviour
    ev.preventDefault();
    ev.stopPropagation();
    ev.stopImmediatePropagation();
    addStream(key);
  }
  document.addEventListener('click', onClick, true);

  function markLink(a) {
    if (a.closest('.dggm-grid, .dggm-page, .dggm-floating, .dggm-pop')) return;
    const key = keyFromHref(a.getAttribute('href'));
    if (!key || !resolveUrl(key)) return;
    const inGrid = list.includes(key);
    if (!('dggmTitle' in a.dataset)) a.dataset.dggmTitle = a.getAttribute('title') || '';
    a.classList.toggle('dggm-in-grid', inGrid);
    const ours = inGrid ? 'In your grid' : 'Shift+click to add to your grid';
    a.title = [a.dataset.dggmTitle, ours].filter(Boolean).join(' · ');
  }
  const chatDoc = () => { try { return document.querySelector('#chat-wrap iframe')?.contentDocument || null; } catch { return null; } };
  function markChatLinks() {
    for (const d of [document, chatDoc()]) if (d) d.querySelectorAll('a[href*="#"]').forEach(markLink);
  }

  const hooked = new WeakSet();
  function hookChat() {
    const f = document.querySelector('#chat-wrap iframe');
    if (!f) return;
    if (!hooked.has(f)) { hooked.add(f); f.addEventListener('load', hookChat); }
    let d;
    try { d = f.contentDocument; } catch { return; } // cross-origin: ignore
    if (!d || hooked.has(d) || !d.head) return;
    hooked.add(d);
    d.addEventListener('click', onClick, true);
    const st = d.createElement('style');
    st.textContent = 'a.dggm-in-grid { outline: 2px solid #0090ff; outline-offset: 1px; border-radius: 4px; }';
    d.head.appendChild(st);
    // New chat messages: mark their embed links as they arrive.
    let pending = [];
    let scheduled = false;
    new MutationObserver((muts) => {
      for (const m of muts) for (const n of m.addedNodes) if (n.nodeType === 1) pending.push(n);
      if (!pending.length || scheduled) return;
      scheduled = true;
      requestAnimationFrame(() => {
        scheduled = false;
        const nodes = pending;
        pending = [];
        for (const n of nodes) {
          if (n.matches && n.matches('a[href*="#"]')) markLink(n);
          if (n.querySelectorAll) n.querySelectorAll('a[href*="#"]').forEach(markLink);
        }
      });
    }).observe(d.body, { childList: true, subtree: true });
    markChatLinks();
  }
  hookChat();

  // Re-hook chat if its iframe is replaced, and re-attach our UI if the site re-renders.
  new MutationObserver((muts) => {
    hookChat();
    for (const m of muts) for (const n of m.addedNodes) {
      if (n.nodeType !== 1 || n.closest('.dggm-grid, .dggm-pop')) continue;
      if (n.matches('a[href*="#"]')) markLink(n);
      else if (n.querySelector('a[href*="#"]')) n.querySelectorAll('a[href*="#"]').forEach(markLink);
    }
    if (!embedEl()) return;
    if ((pageControls && !pageControls.wrap.isConnected) || (gridActive() && gridHost && !gridHost.isConnected)) render();
  }).observe(document.body, { childList: true, subtree: true });
  window.addEventListener('resize', () => { if (grid) layout(); });

  // Small console API, handy for testing.
  window.dggMulti = {
    add: (s) => { const k = keyFromInput(s); if (k && resolveUrl(k)) addStream(k); return k; },
    remove: removeStream,
    clear: clearGrid,
    audio: setAudio,
    volume: setVolume,
    main: setMain,
    get list() { return [...list]; },
    get feed() { return feed; },
    get root() { return gridHost ? gridHost.shadowRoot : null; },
    player: (key) => { const t = tiles.get(key); return t ? { kind: t.player.kind, ready: t.player.ready, status: t.statusKind, ...t.player.reported } : null; },
  };

  connectFeed();
  render();

  // ======================================================================
  // YouTube embeds: kickstiny-style controls
  // ======================================================================
  // Runs inside youtube.com/embed/* frames that sit on destiny.gg (the site's own player and our
  // grid tiles). Like kickstiny does for Kick, it hides YouTube's own controls and draws a DGG
  // controls bar driven by YouTube's player object. YouTube enforces Trusted Types, so everything
  // here is built with createElement — no innerHTML.
  function youtubeControls() {
    const onDgg = () => {
      try {
        const a = location.ancestorOrigins;
        if (a && a.length) return [...a].some((o) => /^https:\/\/(www\.)?destiny\.gg$/.test(o));
      } catch { /* fall through */ }
      return /^https:\/\/(www\.)?destiny\.gg\//.test(document.referrer);
    };
    if (window.top === window || !onDgg()) return;

    const store = {
      get: (k, d) => { try { const v = localStorage.getItem('dggYt.' + k); return v == null ? d : JSON.parse(v); } catch { return d; } },
      set: (k, v) => { try { localStorage.setItem('dggYt.' + k, JSON.stringify(v)); } catch { /* ignore */ } },
    };

    // Lucide icons, built as DOM (Trusted Types forbid innerHTML here).
    const SVGNS = 'http://www.w3.org/2000/svg';
    const YT_ICONS = {
      play: [['polygon', { points: '6 3 20 12 6 21 6 3' }]],
      pause: [['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1' }], ['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1' }]],
      vol: [['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z' }], ['path', { d: 'M16 9a5 5 0 0 1 0 6' }], ['path', { d: 'M19.364 18.364a9 9 0 0 0 0-12.728' }]],
      vol1: [['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z' }], ['path', { d: 'M16 9a5 5 0 0 1 0 6' }]],
      volX: [['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z' }], ['line', { x1: '22', x2: '16', y1: '9', y2: '15' }], ['line', { x1: '16', x2: '22', y1: '9', y2: '15' }]],
      settings: [['path', { d: 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915' }], ['circle', { cx: '12', cy: '12', r: '3' }]],
      maximize: [['path', { d: 'M8 3H5a2 2 0 0 0-2 2v3' }], ['path', { d: 'M21 8V5a2 2 0 0 0-2-2h-3' }], ['path', { d: 'M3 16v3a2 2 0 0 0 2 2h3' }], ['path', { d: 'M16 21h3a2 2 0 0 0 2-2v-3' }]],
      minimize: [['path', { d: 'M8 3v3a2 2 0 0 1-2 2H3' }], ['path', { d: 'M21 8h-3a2 2 0 0 1-2-2V3' }], ['path', { d: 'M3 16h3a2 2 0 0 1 2 2v3' }], ['path', { d: 'M16 21v-3a2 2 0 0 1 2-2h3' }]],
      youtube: [['path', { d: 'M2.5 17a24.12 24.12 0 0 1 0-10 2 2 0 0 1 1.4-1.4 49.56 49.56 0 0 1 16.2 0A2 2 0 0 1 21.5 7a24.12 24.12 0 0 1 0 10 2 2 0 0 1-1.4 1.4 49.55 49.55 0 0 1-16.2 0A2 2 0 0 1 2.5 17' }], ['path', { d: 'm10 15 5-3-5-3z' }]],
      right: [['path', { d: 'm9 18 6-6-6-6' }]],
      left: [['path', { d: 'm15 18-6-6 6-6' }]],
    };
    const svg = (name, size = 20) => {
      const s = document.createElementNS(SVGNS, 'svg');
      for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, String(v));
      for (const [tag, attrs] of YT_ICONS[name]) {
        const e = document.createElementNS(SVGNS, tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        s.appendChild(e);
      }
      return s;
    };
    const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const fmt = (s) => {
      s = Math.max(0, Math.floor(s || 0));
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(sec).padStart(2, '0');
    };
    const QUALITY = { hd2160: '2160p', hd1440: '1440p', hd1080: '1080p', hd720: '720p', large: '480p', medium: '360p', small: '240p', tiny: '144p', auto: 'Auto' };

    const ytCss = `
    html:not(.ks-native) #player-control-overlay, html:not(.ks-native) #player-controls,
    html:not(.ks-native) #bottom-sheet-wrapper, html:not(.ks-native) .ytp-unmute,
    html:not(.ks-native) .ytp-player-content { display: none !important; }
    html.ks-native .ks { display: none !important; }
    .ks { position: fixed; inset: 0; z-index: 2147483000; color: #edeef0; font: 500 14.08px/20px Inter, system-ui, sans-serif;
      -webkit-font-smoothing: antialiased; user-select: none; }
    .ks *, .ks *::before, .ks *::after { box-sizing: border-box; }
    .ks__surface { position: absolute; inset: 0; }
    .ks--idle .ks__surface { cursor: none; }
    /* kickstiny .controls-bar */
    .ks__bar { position: absolute; inset-inline: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 2px;
      background-color: #18191b; border: 1px solid #363a3f; border-radius: 8px; padding: 4px;
      opacity: 1; transition: opacity 200ms cubic-bezier(0.165, 0.84, 0.44, 1); }
    .ks--idle .ks__bar { opacity: 0; pointer-events: none; }
    .ks__row { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
    .ks__left, .ks__right { display: flex; align-items: center; gap: 8px; }
    .ks__center { position: absolute; left: 50%; transform: translateX(-50%); display: flex; align-items: center; max-width: 45%; }
    /* kickstiny .channel-info */
    .ks-info { display: flex; align-items: center; gap: 8px; min-width: 0; }
    .ks-info__name { display: flex; align-items: center; gap: 4px; min-width: 0; font: 700 14.08px/20px "JetBrains Mono", ui-monospace, monospace; }
    .ks-info__name span:last-child { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 20ch; }
    .ks-info__dot { flex: none; width: 8px; height: 8px; border-radius: 999px; background: #8c333a; animation: ks-pulse 5s ease-in-out infinite; }
    .ks-info__meta { font: 400 14.08px/20px "JetBrains Mono", ui-monospace, monospace; color: #777b84; white-space: nowrap; }
    @keyframes ks-pulse { 0%, 100% { background-color: #8c333a; } 50% { background-color: #e5484d; } }
    /* libstiny .button--tertiary.button--icon-only, toolbar hover steps */
    .ks-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
      height: 40px; aspect-ratio: 1 / 1; padding: 0; border: 0; border-radius: 10px; background: none; color: #edeef0;
      cursor: pointer; transition: all 150ms ease; font: inherit; }
    .ks-btn:hover { background-color: #2e3135; }
    .ks-btn:active { background-color: #272a2d; }
    .ks-btn:focus-visible { outline: 2px solid #edeef0; outline-offset: -2px; }
    .ks-btn[aria-expanded="true"] { background-color: #272a2d; }
    /* kickstiny .tooltip, above the bar */
    .ks-btn[data-tip]::after { content: attr(data-tip); position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
      background: #edeef0; color: #111113; font: 600 12px/18px Inter, system-ui, sans-serif; padding: 4px 8px;
      border-radius: 6px; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 150ms ease; }
    .ks-btn[data-tip]:hover::after { opacity: 1; }
    .ks__right .ks-btn[data-tip]::after { left: auto; right: 0; transform: none; }
    .ks-menu-open .ks-btn[data-tip]::after { display: none; }
    /* kickstiny volume + .slider */
    .ks-vol { display: flex; align-items: center; gap: 4px; }
    .ks-vol .ks-slider { opacity: 0; transition: opacity 150ms ease; }
    .ks-vol:hover .ks-slider, .ks-vol:focus-within .ks-slider { opacity: 1; }
    .ks-slider { -webkit-appearance: none; appearance: none; width: 100px; height: 20px; margin: 0; padding: 0; background: transparent; cursor: pointer; --v: 0%; }
    .ks-slider::-webkit-slider-runnable-track { height: 3px; border-radius: 999px; background: linear-gradient(#edeef0, #edeef0) 0 / var(--v) 100% no-repeat, #777b84; }
    .ks-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: calc((3px - 16px) / 2); border-radius: 10px; background: #edeef0; }
    .ks-slider::-moz-range-track { height: 3px; border-radius: 999px; background: #777b84; }
    .ks-slider::-moz-range-progress { height: 3px; border-radius: 999px; background: #edeef0; }
    .ks-slider::-moz-range-thumb { width: 16px; height: 16px; border: 0; border-radius: 10px; background: #edeef0; }
    .ks-slider:focus-visible { outline: 2px solid #edeef0; outline-offset: 2px; border-radius: 4px; }
    /* seek row (videos only) */
    .ks__seek { display: flex; align-items: center; gap: 12px; padding: 2px 12px 0; }
    .ks__seek[hidden] { display: none; }
    .ks__seek .ks-slider { flex: 1; width: auto; }
    .ks__time { font: 400 12px/16px "JetBrains Mono", ui-monospace, monospace; color: #afb3ba; white-space: nowrap; min-width: 3ch; }
    /* kickstiny .settings-dropdown (libstiny .dropdown) */
    .ks-menu { position: absolute; right: 0; bottom: calc(100% + 8px); min-width: 220px; max-height: calc(100vh - 96px); overflow-y: auto;
      display: flex; flex-direction: column; gap: 4px; padding: 8px; background: #18191b; border: 1px solid #363a3f;
      border-radius: 12px; animation: ks-open 200ms cubic-bezier(0.165, 0.84, 0.44, 1); scrollbar-width: thin; scrollbar-color: #363a3f transparent; }
    .ks-menu[hidden] { display: none; }
    @keyframes ks-open { from { opacity: 0; transform: scale(.95) translateY(4px); } to { opacity: 1; transform: none; } }
    .ks-item { display: flex; align-items: center; justify-content: space-between; gap: 8px; height: 40px; width: 100%; padding: 0 12px;
      border: 0; border-radius: 10px; background: transparent; color: #afb3ba; font: 500 14.08px/20px Inter, system-ui, sans-serif;
      cursor: pointer; white-space: nowrap; text-align: left; transition: all 150ms ease; }
    .ks-item:hover, .ks-item:focus-visible { background: #212225; color: #edeef0; outline: none; }
    .ks-item--active, .ks-item--active:hover { color: #70b8ff; background: #0d2847; }
    .ks-item--active:hover { background: #003362; }
    .ks-item__value { display: flex; align-items: center; gap: 4px; color: #afb3ba; }
    .ks-menu__header { display: flex; align-items: center; gap: 4px; padding: 8px; border: 0; border-radius: 8px; background: none;
      color: #edeef0; font: 600 12px/18px Inter, system-ui, sans-serif; cursor: pointer; text-align: left; }
    .ks-menu__header:hover { background: #272a2d; }
    .ks-menu__sep { flex: none; height: 1px; background: #363a3f; margin: 4px 0; }
    .ks-switch { position: relative; flex: none; width: 32px; height: 20px; border-radius: 999px; background: #212225; box-shadow: inset 0 0 0 1px #43484e; }
    .ks-switch::before { content: ""; position: absolute; left: 4px; bottom: 4px; width: 12px; height: 12px; border-radius: 50%; background: #edeef0; transition: transform 200ms cubic-bezier(0.165, 0.84, 0.44, 1); }
    [aria-checked="true"] > .ks-switch { background: #0090ff; box-shadow: none; }
    [aria-checked="true"] > .ks-switch::before { transform: translateX(12px); }
    /* same breakpoints as kickstiny */
    @media (max-width: 840px) { .ks-info__meta { display: none; } }
    @media (max-width: 560px) { .ks__center { display: none; } .ks__time--dur { display: none; } }
    @media (max-width: 410px) { .ks-vol .ks-slider { display: none !important; } .ks__bar { inset-inline: 8px; bottom: 8px; } }
    @media (max-height: 200px) { .ks__seek { display: none; } }
    `;

    const start = () => {
      const mp = document.getElementById('movie_player');
      const video = mp && mp.querySelector('video');
      if (!mp || !video || typeof mp.getVideoData !== 'function' || !document.body) { setTimeout(start, 250); return; }
      build(mp, video);
    };
    start();

    function build(mp, video) {
      const st = document.createElement('style');
      st.textContent = ytCss;
      document.head.appendChild(st);
      const fonts = document.createElement('link');
      fonts.rel = 'stylesheet';
      fonts.href = 'https://fonts.googleapis.com/css2?family=Inter:wght@500;600;700&family=JetBrains+Mono:wght@400;700&display=swap';
      document.head.appendChild(fonts);

      let clickToPause = store.get('clickToPause', true);
      let quality = store.get('quality', 'auto');
      let seeking = false;
      let hovering = false;
      let idleTimer = null;

      const root = el('div', 'ks');
      root.setAttribute('data-ks', '');
      const surface = el('div', 'ks__surface');
      const bar = el('div', 'ks__bar');
      const seekRow = el('div', 'ks__seek');
      const tCur = el('span', 'ks__time', '0:00');
      const seek = el('input', 'ks-slider');
      Object.assign(seek, { type: 'range', min: '0', max: '1000', step: '1', value: '0' });
      seek.setAttribute('aria-label', 'Seek');
      const tDur = el('span', 'ks__time ks__time--dur', '0:00');
      seekRow.append(tCur, seek, tDur);

      const row = el('div', 'ks__row');
      const left = el('div', 'ks__left');
      const center = el('div', 'ks__center');
      const right = el('div', 'ks__right');
      const btn = (name, tip, onClick) => {
        const b = el('button', 'ks-btn');
        b.type = 'button';
        b.appendChild(svg(name));
        b.dataset.tip = tip;
        b.setAttribute('aria-label', tip);
        b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(ev); });
        return b;
      };
      const setBtn = (b, name, tip) => { b.replaceChildren(svg(name)); b.dataset.tip = tip; b.setAttribute('aria-label', tip); };

      const playBtn = btn('pause', 'Pause (Space)', () => togglePlay());
      const vol = el('div', 'ks-vol');
      const muteBtn = btn('vol', 'Mute (M)', () => toggleMute());
      const volSlider = el('input', 'ks-slider');
      Object.assign(volSlider, { type: 'range', min: '0', max: '100', step: '1' });
      volSlider.setAttribute('aria-label', 'Volume');
      vol.append(muteBtn, volSlider);
      left.append(playBtn, vol);

      const info = el('span', 'ks-info');
      const name = el('span', 'ks-info__name');
      const dot = el('span', 'ks-info__dot');
      const nameText = el('span', '', '');
      name.append(dot, nameText);
      const meta = el('span', 'ks-info__meta', '');
      info.append(name, meta);
      center.append(info);

      const settingsWrap = el('div', '');
      settingsWrap.style.position = 'relative';
      const settingsBtn = btn('settings', 'Settings', () => toggleMenu());
      settingsBtn.setAttribute('aria-haspopup', 'menu');
      settingsBtn.setAttribute('aria-expanded', 'false');
      const menu = el('div', 'ks-menu');
      menu.setAttribute('role', 'menu');
      menu.hidden = true;
      settingsWrap.append(menu, settingsBtn);
      const fsBtn = btn('maximize', 'Fullscreen (F)', () => toggleFullscreen());
      const ytBtn = btn('youtube', 'Watch on YouTube', () => {
        const id = (mp.getVideoData() || {}).video_id;
        if (!id) return;
        const t = Math.floor(mp.getCurrentTime() || 0);
        window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}${t > 5 && !isLive() ? `&t=${t}s` : ''}`, '_blank', 'noopener');
        mp.pauseVideo();
      });
      right.append(settingsWrap, fsBtn, ytBtn);
      row.append(left, center, right);
      bar.append(seekRow, row);
      root.append(surface, bar);
      document.body.appendChild(root);

      // ----- player helpers -----
      const isLive = () => { const d = mp.getVideoData() || {}; return !!(d.isLive || d.isWindowedLive) || !isFinite(video.duration); };
      const playing = () => mp.getPlayerState() === 1 || (!video.paused && !video.ended);
      function togglePlay() { playing() ? mp.pauseVideo() : mp.playVideo(); show(); sync(); }
      function toggleMute() {
        if (mp.isMuted()) { mp.unMute(); if (!mp.getVolume()) mp.setVolume(50); } else mp.mute();
        show(); setTimeout(sync, 50);
      }
      function toggleFullscreen() {
        if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
        else document.documentElement.requestFullscreen().catch(() => {});
        show();
      }
      volSlider.addEventListener('input', () => {
        const v = Number(volSlider.value);
        mp.setVolume(v);
        if (v > 0 && mp.isMuted()) mp.unMute();
        if (v === 0) mp.mute();
        paint(volSlider, v);
        show();
      });
      volSlider.addEventListener('wheel', (ev) => {
        ev.preventDefault();
        const v = Math.max(0, Math.min(100, (mp.isMuted() ? 0 : mp.getVolume()) + (ev.deltaY < 0 ? 5 : -5)));
        mp.setVolume(v); if (v > 0) mp.unMute(); else mp.mute();
        sync();
      }, { passive: false });
      seek.addEventListener('input', () => { seeking = true; tCur.textContent = fmt((Number(seek.value) / 1000) * mp.getDuration()); paint(seek, Number(seek.value) / 10); });
      seek.addEventListener('change', () => { mp.seekTo((Number(seek.value) / 1000) * mp.getDuration(), true); seeking = false; show(); });
      const paint = (slider, pct) => slider.style.setProperty('--v', `${pct}%`);

      // ----- settings menu (kickstiny MainMenu / QualityMenu) -----
      let page = 'main';
      function item(label, value, onClick, opts = {}) {
        const b = el('button', 'ks-item' + (opts.active ? ' ks-item--active' : ''));
        b.type = 'button';
        b.setAttribute('role', opts.role || 'menuitem');
        b.append(el('span', '', label));
        if (opts.switchOn != null) {
          b.setAttribute('aria-checked', String(opts.switchOn));
          b.append(el('span', 'ks-switch'));
        } else if (value != null) {
          const v = el('span', 'ks-item__value', value);
          if (opts.nav) v.appendChild(svg('right', 16));
          b.append(v);
        }
        b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(); });
        return b;
      }
      function header(label) {
        const h = el('button', 'ks-menu__header');
        h.type = 'button';
        h.append(svg('left', 16), el('span', '', label));
        h.addEventListener('click', (ev) => { ev.stopPropagation(); page = 'main'; drawMenu(); });
        return h;
      }
      const qualityLabel = () => (quality === 'auto' ? `Auto${mp.getPlaybackQuality && QUALITY[mp.getPlaybackQuality()] ? ` (${QUALITY[mp.getPlaybackQuality()]})` : ''}` : QUALITY[quality] || quality);
      function drawMenu() {
        const kids = [];
        if (page === 'main') {
          const levels = (mp.getAvailableQualityLevels() || []).filter((q) => QUALITY[q]);
          if (levels.length) kids.push(item('Quality', qualityLabel(), () => { page = 'quality'; drawMenu(); }, { nav: true }));
          if (!isLive()) kids.push(item('Speed', `${mp.getPlaybackRate()}x`, () => { page = 'speed'; drawMenu(); }, { nav: true }));
          const tracks = (() => { try { return mp.getOption('captions', 'tracklist') || []; } catch { return []; } })();
          if (tracks.length && typeof mp.toggleSubtitles === 'function') {
            kids.push(item('Captions', null, () => { mp.toggleSubtitles(); setTimeout(drawMenu, 100); }, { role: 'menuitemcheckbox', switchOn: !!(mp.isSubtitlesOn && mp.isSubtitlesOn()) }));
          }
          kids.push(item('Pause on Click', null, () => { clickToPause = !clickToPause; store.set('clickToPause', clickToPause); drawMenu(); }, { role: 'menuitemcheckbox', switchOn: clickToPause }));
        } else if (page === 'quality') {
          kids.push(header('Quality'), el('div', 'ks-menu__sep'));
          const levels = (mp.getAvailableQualityLevels() || []).filter((q) => QUALITY[q]);
          const order = [...levels.filter((q) => q !== 'auto'), 'auto'];
          for (const q of order) {
            kids.push(item(QUALITY[q], null, () => {
              quality = q;
              store.set('quality', q);
              mp.setPlaybackQualityRange(q, q);
              page = 'main';
              drawMenu();
            }, { role: 'menuitemradio', active: quality === q }));
          }
        } else if (page === 'speed') {
          kids.push(header('Speed'), el('div', 'ks-menu__sep'));
          for (const r of mp.getAvailablePlaybackRates() || [1]) {
            kids.push(item(r === 1 ? 'Normal' : `${r}x`, null, () => { mp.setPlaybackRate(r); page = 'main'; drawMenu(); }, { role: 'menuitemradio', active: mp.getPlaybackRate() === r }));
          }
        }
        menu.replaceChildren(...kids);
      }
      function toggleMenu(force) {
        const open = force != null ? force : menu.hidden;
        page = 'main';
        if (open) drawMenu();
        menu.hidden = !open;
        settingsBtn.setAttribute('aria-expanded', String(open));
        root.classList.toggle('ks-menu-open', open);
        show();
      }

      // ----- visibility (kickstiny useControlsVisibility: hide after 3s without movement) -----
      function show() {
        root.classList.remove('ks--idle');
        clearTimeout(idleTimer);
        idleTimer = setTimeout(() => {
          if (hovering || !menu.hidden || !playing()) return;
          root.classList.add('ks--idle');
        }, 3000);
      }
      root.addEventListener('mousemove', show);
      root.addEventListener('touchstart', show, { passive: true });
      bar.addEventListener('mouseenter', () => { hovering = true; show(); });
      bar.addEventListener('mouseleave', () => { hovering = false; show(); });
      document.addEventListener('mouseleave', () => { if (playing() && menu.hidden) { clearTimeout(idleTimer); root.classList.add('ks--idle'); } });
      surface.addEventListener('click', () => {
        if (!menu.hidden) { toggleMenu(false); return; }
        if (clickToPause) togglePlay(); else show();
      });
      surface.addEventListener('dblclick', () => toggleFullscreen());
      document.addEventListener('click', (ev) => { if (!menu.hidden && !menu.contains(ev.target) && ev.target !== settingsBtn) toggleMenu(false); });

      // Keyboard (kickstiny: Space, M, F). Captured first so YouTube's own handlers don't also fire.
      window.addEventListener('keydown', (ev) => {
        if (ev.ctrlKey || ev.metaKey || ev.altKey) return;
        const t = ev.target;
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && t.type !== 'range') return;
        const k = ev.key.toLowerCase();
        const handled = { ' ': togglePlay, k: togglePlay, m: toggleMute, f: toggleFullscreen,
          escape: () => (!menu.hidden ? toggleMenu(false) : null),
          arrowleft: () => { if (!isLive()) mp.seekTo(Math.max(0, mp.getCurrentTime() - 5), true); show(); },
          arrowright: () => { if (!isLive()) mp.seekTo(mp.getCurrentTime() + 5, true); show(); },
        }[k];
        if (!handled) return;
        ev.preventDefault();
        ev.stopImmediatePropagation();
        handled();
      }, true);

      // ----- keep the bar in sync with the player -----
      let lastTitle = '';
      function sync() {
        const p = playing();
        if (playBtn.dataset.state !== String(p)) { playBtn.dataset.state = String(p); setBtn(playBtn, p ? 'pause' : 'play', p ? 'Pause (Space)' : 'Play (Space)'); }
        const muted = mp.isMuted();
        const v = muted ? 0 : mp.getVolume();
        const icon = muted || v === 0 ? 'volX' : v < 50 ? 'vol1' : 'vol';
        if (muteBtn.dataset.icon !== icon) { muteBtn.dataset.icon = icon; setBtn(muteBtn, icon, muted ? 'Unmute (M)' : 'Mute (M)'); }
        if (document.activeElement !== volSlider) { volSlider.value = String(v); paint(volSlider, v); }
        const fs = !!document.fullscreenElement;
        if (fsBtn.dataset.fs !== String(fs)) { fsBtn.dataset.fs = String(fs); setBtn(fsBtn, fs ? 'minimize' : 'maximize', fs ? 'Exit fullscreen (F)' : 'Fullscreen (F)'); }
        const d = mp.getVideoData() || {};
        const live = isLive();
        const title = `${d.author || ''}|${d.title || ''}|${live}`;
        if (title !== lastTitle) {
          lastTitle = title;
          nameText.textContent = d.author || 'YouTube';
          info.title = d.title || '';
          dot.style.display = live ? '' : 'none';
        }
        seekRow.hidden = live;
        const cur = mp.getCurrentTime() || 0;
        const dur = mp.getDuration() || 0;
        meta.textContent = live ? 'LIVE' : ''; // videos show their time on the seek row instead
        if (!live && !seeking) {
          tCur.textContent = fmt(cur);
          tDur.textContent = fmt(dur);
          const pct = dur ? (cur / dur) * 100 : 0;
          seek.value = String(Math.round(pct * 10));
          paint(seek, pct);
        }
        // Ads and error/age screens need YouTube's own UI (skip button, sign-in prompts).
        const native = mp.classList.contains('ad-showing') || mp.classList.contains('ad-interrupting') || !!d.errorCode;
        document.documentElement.classList.toggle('ks-native', native);
        if (!p && root.classList.contains('ks--idle')) root.classList.remove('ks--idle');
      }
      for (const ev of ['play', 'pause', 'volumechange', 'durationchange', 'loadedmetadata', 'seeked']) video.addEventListener(ev, sync);
      document.addEventListener('fullscreenchange', sync);
      setInterval(sync, 500);
      if (quality !== 'auto') setTimeout(() => { try { mp.setPlaybackQualityRange(quality, quality); } catch { /* ignore */ } }, 1000);
      sync();
      show();
      window.dggYt = { root, sync, get clickToPause() { return clickToPause; } }; // for tests
    }
  }
})();
