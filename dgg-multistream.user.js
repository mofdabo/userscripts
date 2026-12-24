// ==UserScript==
// @name         DGG Bigscreen Multi-Stream
// @namespace    dgg-multistream
// @version      1.7.0
// @description  Watch several embeds at once on destiny.gg/bigscreen. Shift+click embed links, or use Add Stream, to add streams to a grid.
// @match        https://www.destiny.gg/bigscreen*
// @match        https://destiny.gg/bigscreen*
// @match        https://www.youtube.com/embed/*
// @match        https://www.youtube-nocookie.com/embed/*
// @match        https://player.twitch.tv/*
// @match        https://player.kick.com/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';
  if (window.__dggMulti) return; // guard against double-injection
  window.__dggMulti = true;

  // Inside a player frame on destiny.gg: kickstiny-style controls and the grid's remote control.
  // (Each does nothing unless the frame really sits on destiny.gg.)
  if (/(^|\.)youtube(-nocookie)?\.com$/.test(location.hostname)) { youtubeControls(); return; }
  if (location.hostname === 'player.twitch.tv') { ivsPlayerControls('twitch'); return; }
  if (location.hostname === 'player.kick.com') { ivsPlayerControls('kick'); return; }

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

  let list = load(STORE_KEY, []).filter((k) => typeof k === 'string' && k.includes('/')).slice(0, MAX_STREAMS);
  if (list.length < 2) list = []; // a single saved stream is just the normal player
  try { localStorage.removeItem('dggMulti.mode'); } catch { /* old "Click to Add" setting, no longer used */ }
  let focusKey = load(FOCUS_KEY, null);
  let layoutMode = load('dggMulti.layout', 'grid') === 'pip' ? 'pip' : 'grid'; // 'grid' or 'pip', the floating layout
  let audioKey = load(AUDIO_KEY, null); // the one stream that plays sound
  const volumes = load(VOLUME_KEY, {}) || {}; // key -> 0..100
  // Floating layout: which corner each small window sits in, their size (share of the player's
  // width, null = automatic) and whether they're hidden.
  const CORNERS = ['tl', 'tr', 'bl', 'br'];
  const savedPip = load('dggMulti.pip', null) || {};
  const pipCorners = Object.fromEntries(Object.entries(savedPip.corners || {}).filter(([, c]) => CORNERS.includes(c)));
  let pipSize = typeof savedPip.size === 'number' ? savedPip.size : null;
  let pipHidden = savedPip.hidden === true;
  let nativeSaved = null; // native iframe src before we blanked it

  const persist = () => {
    save(STORE_KEY, list.filter((k) => k !== CURRENT));
    save(FOCUS_KEY, focusKey === CURRENT ? null : focusKey);
    save(AUDIO_KEY, audioKey === CURRENT ? null : audioKey);
    save(VOLUME_KEY, volumes);
    save('dggMulti.layout', layoutMode);
    save('dggMulti.pip', { size: pipSize, hidden: pipHidden, corners: Object.fromEntries(list.filter((k) => pipCorners[k]).map((k) => [k, pipCorners[k]])) });
  };

  // ---------- embed key helpers ----------
  const splitKey = (key) => { const i = key.indexOf('/'); return [key.slice(0, i), key.slice(i + 1)]; };
  // One spelling per stream, so "kick/AnythingElse" and "kick/anythingelse" are the same entry.
  // Channel names are case-insensitive; YouTube IDs and Facebook paths are not, and Linkers
  // names are passed to linkers.ooo as written.
  const CASE_SENSITIVE = new Set(['youtube', 'facebook', 'linkers']);
  const canon = (key) => {
    if (!key || key === CURRENT) return key;
    const [p, id] = splitKey(key);
    const platform = p.toLowerCase();
    return `${platform}/${CASE_SENSITIVE.has(platform) ? id : id.toLowerCase()}`;
  };
  const normKey = (k) => canon(decodeURIComponent(k).replace(/\/+$/, ''));
  // Saved grids from older versions may hold the same stream in two spellings.
  list = [...new Set(list.map(canon))];
  if (list.length < 2) list = [];
  focusKey = focusKey && canon(focusKey);
  audioKey = audioKey && canon(audioKey);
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
    if (!/^https?:/i.test(s) && !/\.(com|tv|be|gg|ooo)\//i.test(s)) return keyFromHref(s.startsWith('#') ? s : '#' + s);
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
      // linkers.ooo/user/<name> (the form chat links use) or its player address
      if (h === 'linkers.ooo' && p[0] === 'user' && /^\w+$/.test(p[1] || '')) return 'linkers/' + p[1];
      if (h === 'linkers.ooo' && p[0] === 'streaming' && p[1] === 'embed' && p[2] === 'player' && p[3]) return 'linkers/' + p[3];
      // vimeo.com/123, vimeo.com/channels/staffpicks/123, player.vimeo.com/video/123: the number is the video
      if (h === 'vimeo.com' || h === 'player.vimeo.com') { const id = [...p].reverse().find((x) => /^\d+$/.test(x)); if (id) return 'vimeo/' + id; }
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
    linkers: (c) => `https://linkers.ooo/streaming/embed/player/${enc(c)}?autoplay=1`,
  };
  const PLATFORM_NAMES = {
    twitch: 'Twitch', 'twitch-vod': 'Twitch VOD', 'twitch-clip': 'Twitch Clip', youtube: 'YouTube', facebook: 'Facebook',
    rumble: 'Rumble', vimeo: 'Vimeo', kick: 'Kick', 'kick-vod': 'Kick VOD', angelthump: 'AngelThump', linkers: 'Linkers',
  };

  const nativeFrame = () => document.querySelector('#embed > iframe.embed-frame');

  // The reverse of MAP: which stream a player address plays (null if unknown).
  function keyFromPlayerUrl(src) {
    let u;
    try { u = new URL(src, location.href); } catch { return null; }
    const p = u.pathname.split('/').filter(Boolean);
    const q = (k) => u.searchParams.get(k);
    let key = null;
    if (u.hostname === 'player.twitch.tv') key = q('channel') ? `twitch/${q('channel')}` : q('video') ? `twitch-vod/${q('video').replace(/^v/, '')}` : null;
    else if (u.hostname === 'clips.twitch.tv' && q('clip')) key = `twitch-clip/${q('clip')}`;
    else if (/(^|\.)youtube(-nocookie)?\.com$/.test(u.hostname) && p[0] === 'embed' && p[1]) key = `youtube/${p[1]}`;
    else if (u.hostname === 'player.kick.com' && p[0]) key = `kick/${decodeURIComponent(p[0])}`;
    else if (/(^|\.)destiny\.gg$/.test(u.hostname) && p[0] === 'api' && p[1] === 'kick' && p[2] === 'vod' && p[4]) key = `kick-vod/${p[3]}/${p[4]}`;
    else if (/(^|\.)rumble\.com$/.test(u.hostname) && p[0] === 'embed' && p[1]) key = `rumble/${p[1]}`;
    else if (u.hostname === 'player.vimeo.com' && p[0] === 'video' && p[1]) key = `vimeo/${p[1]}`;
    else if (u.hostname === 'player.angelthump.com' && q('channel')) key = `angelthump/${q('channel')}`;
    else if (u.hostname === 'linkers.ooo' && p[0] === 'streaming' && p[1] === 'embed' && p[2] === 'player' && p[3]) key = `linkers/${decodeURIComponent(p[3])}`;
    return key ? canon(key) : null;
  }

  function resolveUrl(key) {
    if (cache.has(key)) return cache.get(key);
    const [platform, rest] = splitKey(key);
    const url = MAP[platform] ? MAP[platform](rest) : null;
    if (url) cache.set(key, url);
    return url;
  }

  // ---------- player control ----------
  // YouTube and Twitch players accept mute/volume commands over postMessage, so switching the
  // sound is instant. Kick has no such API of its own, but this script also runs inside Kick's
  // player (see the end of the file) and takes the same commands there; until that copy answers,
  // and for everything else (Rumble, Vimeo, …), a mute flag in the URL means switching the sound
  // reloads the player.
  const YT_ORIGIN = 'https://www.youtube.com';
  const TW_ORIGIN = 'https://player.twitch.tv';
  const KICK_ORIGIN = 'https://player.kick.com';
  const ORIGIN_OF = { youtube: YT_ORIGIN, twitch: TW_ORIGIN, kick: KICK_ORIGIN };
  const kindOf = (url) => {
    if (/^https:\/\/www\.youtube\.com\/embed\//.test(url)) return 'youtube';
    if (url.startsWith(TW_ORIGIN + '/')) return 'twitch';
    if (url.startsWith(KICK_ORIGIN + '/')) return 'kick';
    return 'reload';
  };
  // Can we change this player's sound without reloading it?
  const hasAudioApi = (p) => p.kind === 'youtube' || p.kind === 'twitch' || (p.kind === 'kick' && p.inFrame);

  function srcFor(key) {
    const url = resolveUrl(key);
    if (!url) return null;
    const u = new URL(url, location.href);
    const kind = kindOf(u.href);
    if (kind === 'youtube') { u.searchParams.set('enablejsapi', '1'); u.searchParams.set('origin', location.origin); }
    // Linkers' player autoplays muted unless told muted=0.
    if (key === audioKey && splitKey(key)[0] === 'linkers') u.searchParams.set('muted', '0');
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
  // Commands for this script's own copy running inside the player frame.
  function postInFrame(t, cmd) {
    const w = t.frame.contentWindow;
    const origin = ORIGIN_OF[t.player.kind];
    if (w && origin) w.postMessage({ dggm: 1, cmd }, origin);
  }
  // Kick's and Twitch's players don't say what's on, so tell this script's copy inside them the
  // stream's name and title from the live feed.
  function sendInfo(frame) {
    const key = frame && frame.contentWindow && keyFromPlayerUrl(frame.src);
    const origin = key && { kick: KICK_ORIGIN, twitch: TW_ORIGIN }[splitKey(key)[0]];
    if (!origin) return;
    const md = feedItem(key) || {};
    const own = destinyLive().find((d) => d.key === key) || {};
    const info = { name: md.displayName || own.name || '', title: md.title || own.title || '' };
    if (info.name || info.title) frame.contentWindow.postMessage({ dggm: 1, info }, origin);
  }
  function sendInfoAll() {
    if (!gridActive()) sendInfo(nativeFrame());
    for (const t of tiles.values()) if (t.player.inFrame) sendInfo(t.frame);
  }
  // Push this tile's wanted mute/volume to its player.
  // `retry` is a correction after the player didn't follow: it doesn't extend the check window,
  // so a player that keeps refusing (e.g. a browser blocking unmuted autoplay) isn't nagged forever.
  function applyAudio(key, retry = false) {
    const t = tiles.get(key);
    if (!t || t.blocked) return;
    const muted = key !== audioKey;
    const vol = volumes[key] ?? 100;
    if (!hasAudioApi(t.player)) {
      const src = srcFor(key);
      if (src && t.frame.src !== src) t.frame.src = src;
      return;
    }
    // Sent even before the player says it's ready (it just ignores them then); re-sent on ready.
    if (!retry) { t.player.guardUntil = Date.now() + 5000; t.player.retries = 0; t.player.followedAt = 0; }
    if (t.player.kind === 'youtube') {
      post(t, { event: 'command', func: muted ? 'mute' : 'unMute', args: [] });
      post(t, { event: 'command', func: 'setVolume', args: [vol] });
    } else if (t.player.kind === 'twitch') {
      post(t, { namespace: 'twitch-embed-player-proxy', eventName: 10, params: muted }); // SetMuted
      post(t, { namespace: 'twitch-embed-player-proxy', eventName: 11, params: vol / 100 }); // SetVolume
    } else {
      postInFrame(t, { muted, volume: vol });
    }
  }

  // Small tiles ask their player for at most 480p; the stream you hear, and big tiles, keep full
  // quality. (Players only follow this while their own quality setting is Auto.)
  const SMALL_TILE = 640;
  function applyQuality(key, force = false) {
    const t = tiles.get(key);
    if (!t || t.blocked) return;
    const want = key !== audioKey && !t.player.reported.popped && t.el.clientWidth > 0 && t.el.clientWidth < SMALL_TILE ? 'low' : 'none';
    if (t.player.cap === want && !force) return;
    t.player.cap = want;
    if (t.player.inFrame) postInFrame(t, { cap: want });
    else if (t.player.kind === 'twitch') {
      // Without this script inside Twitch's player, fall back to Twitch's own embed API.
      const q = (t.player.twQualities || []).filter((x) => x.height && x.height <= 480).sort((x, y) => y.height - x.height)[0];
      post(t, { namespace: 'twitch-embed-player-proxy', eventName: 8, params: want === 'low' && q ? q.group : 'auto' }); // SetQuality
    }
  }
  const applyQualityAll = () => { for (const k of tiles.keys()) applyQuality(k); };

  const LINKERS_ORIGIN = 'https://linkers.ooo';
  const linkersInfo = new Map(); // key -> { title } reported by the Linkers player
  function onPlayerMessage(ev) {
    if (ev.origin === LINKERS_ORIGIN) return onLinkersMessage(ev);
    if (ev.origin !== YT_ORIGIN && ev.origin !== TW_ORIGIN && ev.origin !== KICK_ORIGIN) return;
    const single = nativeFrame();
    if (single && ev.source === single.contentWindow) { if (ev.data && ev.data.dggm === 1 && ev.data.state) sendInfo(single); return; }
    for (const [key, t] of tiles) {
      if (ev.source !== t.frame.contentWindow) continue;
      let d = ev.data;
      if (typeof d === 'string') { try { d = JSON.parse(d); } catch { return; } }
      if (!d || typeof d !== 'object') return;
      const p = t.player;
      const wasReady = p.ready;
      if (d.dggm === 1 && d.key) { listenTo(Number(d.key) - 1); return; } // 1-4 pressed inside the player
      if (d.dggm === 1 && d.moved) { wakeTabs(); return; }
      const before = { ...p.reported };
      if (d.dggm === 1 && d.state) {
        // This script's copy inside the player: it takes commands and reports state.
        const first = !p.inFrame;
        p.inFrame = true;
        Object.assign(p.reported, d.state);
        if (p.kind === 'kick') p.ready = true;
        if (before.popped !== p.reported.popped) applyQuality(key);
        if (first) { sendInfo(t.frame); applyQuality(key, true); if (p.kind === 'kick') { applyAudio(key); updateTileState(); } }
      } else if (p.kind === 'youtube') {
        p.ready = true;
        const info = d.info || {};
        if ('muted' in info) p.reported.muted = info.muted;
        if ('volume' in info) p.reported.volume = info.volume;
      } else if (p.kind === 'twitch') {
        if (d.eventName === 'UPDATE_STATE' && d.params) {
          if ('muted' in d.params) p.reported.muted = d.params.muted;
          if ('volume' in d.params) p.reported.volume = Math.round(d.params.volume * 100);
          if (Array.isArray(d.params.qualitiesAvailable) && d.params.qualitiesAvailable.length) {
            const had = (p.twQualities || []).length;
            p.twQualities = d.params.qualitiesAvailable;
            if (!had && !p.inFrame) applyQuality(key, true);
          }
          if ('muted' in d.params) p.ready = true; // it reports audio state, so it accepts audio commands
        } else if (d.namespace === 'twitch-embed') {
          if (d.eventName === 'ready' || d.eventName === 'video.ready') p.ready = true;
          if (d.eventName === 'offline') setStatus(key, 'offline');
          if (d.eventName === 'online' || d.eventName === 'playing') setStatus(key, null);
        }
      }
      if (p.ready && !wasReady) { applyAudio(key); applyQuality(key, true); }
      // Right after we change the sound, make sure the player really followed (it can miss a
      // command while starting up). Outside that window, the player's own controls are left alone.
      const wrongMute = 'muted' in p.reported && p.reported.muted !== (key !== audioKey);
      const wrongVolume = key === audioKey && 'volume' in p.reported && Math.abs(p.reported.volume - (volumes[key] ?? 100)) > 1;
      const now = Date.now();
      if (!wrongMute && !wrongVolume && 'muted' in p.reported && !p.followedAt) p.followedAt = now;
      // Once it has followed for a moment, any later change is the viewer using the player's own
      // controls. (A player that is still starting up may change its sound by itself.)
      const settled = now >= (p.guardUntil || 0) || (p.followedAt && now - p.followedAt > 1000);
      if (settled && (p.ready || p.inFrame) && now - t.madeAt > 6000 && hasAudioApi(p)) {
        const vol = p.reported.volume;
        if (key !== audioKey && before.muted === true && p.reported.muted === false) {
          // Unmuted in the player: that's the stream they want to hear, so the other one goes quiet.
          if (vol > 0) volumes[key] = vol;
          setAudio(key);
        } else if (key === audioKey && !p.reported.muted && vol > 0 && before.volume !== vol && wrongVolume) {
          rememberVolume(key, vol);
        }
        return;
      }
      if (hasAudioApi(p) && p.ready && now < (p.guardUntil || 0) && (wrongMute || wrongVolume) && !p.correcting && (p.retries || 0) < 3) {
        p.correcting = true;
        p.retries = (p.retries || 0) + 1;
        setTimeout(() => { p.correcting = false; applyAudio(key, true); }, 300);
      }
      return;
    }
  }
  // The Linkers player reports its channel's state (offline, starting, live, …) and title.
  function onLinkersMessage(ev) {
    const d = ev.data;
    if (!d || d.source !== 'linkers-stream-embed' || d.type !== 'linkers:stream-state') return;
    for (const [key, t] of tiles) {
      if (ev.source !== t.frame.contentWindow) continue;
      const title = typeof d.title === 'string' ? d.title : '';
      if ((linkersInfo.get(key) || {}).title !== title) { linkersInfo.set(key, { title }); refreshTileInfo(); }
      if (d.state === 'offline') setStatus(key, 'offline');
      else if (t.statusKind === 'offline') setStatus(key, null);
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
      .map((s) => ({ key: canon(`${s.platform}/${s.id}`), name: 'Destiny', platform: PLATFORM_NAMES[s.platform], title: s.status_text || '', viewers: s.viewers, preview: s.preview }));
  }
  function chatWatching() {
    return feed.embeds
      .filter((e) => e.mediaItem && MAP[e.mediaItem.identifier.platform.toLowerCase()])
      .map((e) => {
        const id = e.mediaItem.identifier;
        const md = e.mediaItem.metadata || {};
        const p = id.platform.toLowerCase();
        return { key: canon(`${p}/${id.mediaId}`), name: md.displayName || id.mediaId, platform: PLATFORM_NAMES[p] || p, title: md.title || '', live: md.live, count: e.count, preview: md.previewUrl };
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

  // What to show for a stream: a name and a full description.
  function describe(key) {
    if (key === CURRENT) {
      const badges = [...document.querySelectorAll('#control-badges .badge__text')].map((b) => b.textContent.trim());
      const title = document.getElementById('control-title')?.textContent.trim();
      const name = badges[badges.length - 1] || 'Current stream';
      return { name, full: title || name };
    }
    const [p, rest] = splitKey(key);
    const md = feedItem(key);
    const platform = PLATFORM_NAMES[p] || p;
    if (p === 'youtube') {
      const yt = ytInfo.get(rest);
      if (!md && yt === undefined) lookupYouTube(rest);
      const title = (md && md.title) || (yt && yt !== 'pending' && yt.title) || rest;
      const channel = (md && md.displayName) || (yt && yt !== 'pending' && yt.author) || 'YouTube';
      return { name: title, full: `${title} · ${channel}` };
    }
    const base = p.endsWith('-vod') ? rest.split('/')[0] : rest;
    const name = (md && md.displayName) || base;
    const title = (md && md.title) || (p === 'linkers' && (linkersInfo.get(key) || {}).title) || '';
    return { name, full: title ? `${name} · ${title}` : `${name} · ${platform}` };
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
    pip: '<path d="M21 9V6a2 2 0 0 0-2-2H4a2 2 0 0 0-2 2v10c0 1.1.9 2 2 2h4"/><rect width="10" height="7" x="12" y="13" rx="2"/>',
    hide: '<path d="M5 12h14"/>',
    full: '<path d="M8 3H5a2 2 0 0 0-2 2v3"/><path d="M21 8V5a2 2 0 0 0-2-2h-3"/><path d="M3 16v3a2 2 0 0 0 2 2h3"/><path d="M16 21h3a2 2 0 0 0 2-2v-3"/>',
    unfull: '<path d="M8 3v3a2 2 0 0 1-2 2H3"/><path d="M21 8h-3a2 2 0 0 1-2-2V3"/><path d="M3 16h3a2 2 0 0 1 2 2v3"/><path d="M16 21v-3a2 2 0 0 1 2-2h3"/>',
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
  /* Floating layout: stream 1 fills the player, the others float as small windows. */
  .dggm-grid--pip { display: block; }
  .dggm-grid--pip > .dggm-tile { position: absolute; }
  .dggm-grid--pip > .dggm-tile--main { inset: 0; }
  .dggm-grid--pip > .dggm-tile--main .dggm-bar { z-index: 6; } /* above the small windows if it has to overlap them */
  /* Small windows round their corners on the player itself rather than clipping the window, so the
     window's tooltip can reach past its edge. */
  .dggm-tile--pip { z-index: 4; border-radius: .5rem;
    box-shadow: 0 8px 24px rgba(0, 0, 0, .55), 0 0 0 1px var(--dggm-border);
    transition: top 200ms var(--dggm-ease), left 200ms var(--dggm-ease), width 200ms var(--dggm-ease), height 200ms var(--dggm-ease); }
  .dggm-tile { position: relative; min-width: 0; min-height: 0; background: #000; }
  .dggm-tile > iframe { width: 100%; height: 100%; border: 0; display: block; }
  .dggm-tile--pip > iframe, .dggm-tile--pip > .dggm-loading, .dggm-tile--pip > .dggm-status,
  .dggm-tile--pip::before, .dggm-tile--pip::after { border-radius: inherit; }
  /* The window you're using comes in front of the others (its tooltip may reach over the next one). */
  .dggm-tile--pip.dggm-tile--open, .dggm-tile--pip:has(:focus-visible), .dggm-tile--pip.dggm-tile--peek { z-index: 5; }
  /* A small window's bar is only its buttons (its player names the stream), so it stays inside the window. */
  .dggm-tile--pip .dggm-bar::after { max-width: max(100%, 8rem); }
  /* Resize grip, on the window corner that points at the middle of the player */
  .dggm-grip { display: none; position: absolute; z-index: 2; width: 1.5rem; height: 1.5rem; opacity: .55; touch-action: none; }
  .dggm-tile--pip .dggm-grip { display: block; }
  .dggm-grip::before { content: ""; position: absolute; inset: .375rem; border: 0 solid var(--dggm-fg); filter: drop-shadow(0 0 1px #000); }
  .dggm-grip:hover { opacity: 1; }
  [data-corner="br"] > .dggm-grip { top: 0; left: 0; cursor: nwse-resize; }
  [data-corner="br"] > .dggm-grip::before { border-width: 2px 0 0 2px; }
  [data-corner="bl"] > .dggm-grip { top: 0; right: 0; cursor: nesw-resize; }
  [data-corner="bl"] > .dggm-grip::before { border-width: 2px 2px 0 0; }
  [data-corner="tr"] > .dggm-grip { bottom: 0; left: 0; cursor: nesw-resize; }
  [data-corner="tr"] > .dggm-grip::before { border-width: 0 0 2px 2px; }
  [data-corner="tl"] > .dggm-grip { bottom: 0; right: 0; cursor: nwse-resize; }
  [data-corner="tl"] > .dggm-grip::before { border-width: 0 2px 2px 0; }
  .dggm-grid--resizing > .dggm-tile { transition: none; }
  /* Hidden small windows keep playing; one small button brings them back. */
  .dggm-grid--hidden > .dggm-tile--pip { visibility: hidden; pointer-events: none; }
  .dggm-unhide { display: none; position: absolute; right: .75rem; bottom: 4.5rem; z-index: 5; align-items: center; gap: .375rem; height: 2rem; padding: 0 .625rem;
    background: var(--dggm-surface); color: var(--dggm-fg); border: 1px solid var(--dggm-border); border-radius: .5rem; opacity: .75;
    font: 700 .75rem/1 var(--dggm-mono); cursor: pointer; }
  .dggm-unhide:hover, .dggm-unhide:focus-visible { opacity: 1; }
  .dggm-grid--hidden > .dggm-unhide { display: inline-flex; }
  /* Corners a dragged small window can go to */
  .dggm-corner { position: absolute; z-index: 6; box-sizing: border-box; pointer-events: none; border: 2px dashed rgba(237, 238, 240, .6);
    border-radius: .5rem; background: rgba(17, 17, 19, .35); }
  .dggm-corner--on { border: 2px solid var(--dggm-accent); background: rgba(0, 30, 60, .6); }

  /* While a player loads: its name and a spinner, instead of a black box */
  .dggm-loading { position: absolute; inset: 0; z-index: 1; display: none; flex-direction: column; align-items: center; justify-content: center;
    gap: .625rem; pointer-events: none; background: #111113; color: var(--dggm-fg-subtle); font: 600 .81rem/1.25rem var(--dggm-sans); }
  .dggm-tile--loading .dggm-loading { display: flex; }
  .dggm-loading__name { max-width: calc(100% - 2rem); overflow: hidden; text-overflow: ellipsis; white-space: nowrap;
    font: 700 .88rem/1.25rem var(--dggm-mono); color: var(--dggm-fg); }
  .dggm-spinner { width: 1.25rem; height: 1.25rem; border-radius: 999px; border: 2px solid var(--dggm-border);
    border-top-color: var(--dggm-fg); animation: dggm-spin 800ms linear infinite; }
  @keyframes dggm-spin { to { transform: rotate(360deg); } }

  /* Offline / blocked card in the middle of a tile */
  .dggm-status { position: absolute; inset: 0; z-index: 1; display: none; align-items: center; justify-content: center; pointer-events: none; }
  .dggm-tile--blocked .dggm-status { display: flex; }
  /* Offline: players show their own offline screen, so we only label the corner chip. */
  .dggm-handle__text { display: none; font: 600 .75rem/1 var(--dggm-sans); }
  .dggm-tile--offline .dggm-handle { width: auto; padding: 0 .625rem; gap: .375rem; }
  .dggm-tile--offline .dggm-handle__text { display: inline; }
  .dggm-status__card { display: flex; align-items: center; gap: .5rem; max-width: calc(100% - 2rem); box-sizing: border-box;
    background: rgba(24, 25, 27, .92); border: 1px solid var(--dggm-border); border-radius: .5rem; padding: .5rem .75rem;
    color: var(--dggm-fg); font: 600 .88rem/1.25rem var(--dggm-sans); }
  .dggm-status__card svg { flex: none; color: var(--dggm-fg-subtle); }
  .dggm-tile--blocked .dggm-status__card svg { color: var(--dggm-danger); }
  .dggm-status__text { min-width: 0; }
  .dggm-status__text small { display: block; color: var(--dggm-fg-subtle); font-weight: 500; font-size: .81rem;
    overflow: hidden; text-overflow: ellipsis; display: -webkit-box; -webkit-line-clamp: 2; -webkit-box-orient: vertical; }

  /* Top tab: a small pull-down handle hanging from the middle of the tile's top edge. Shows whether this stream has the sound, and is where the controls open from. Top
     centre keeps it off the picture and away from the corners, where players put their own badges
     (Twitch LIVE, Kick's HD link). Only the tab and the bar open the controls, never :hover on the
     tile: browsers do report that through the player's iframe, and the bar would then stay over
     the picture for as long as the pointer rests anywhere on the stream. */
  .dggm-handle {
    position: absolute; top: 0; left: calc((100% - var(--dggm-occ, 0px)) / 2); transform: translateX(-50%); z-index: 2; box-sizing: border-box;
    width: 2.75rem; height: 1.5rem; padding: 0; margin: 0; display: flex; align-items: center; justify-content: center;
    background-color: var(--dggm-surface); border: 1px solid var(--dggm-border); border-top: 0;
    border-radius: 0 0 .5rem .5rem; color: var(--dggm-fg-subtle); opacity: .75; cursor: pointer;
    transition: opacity 200ms var(--dggm-ease);
  }
  .dggm-handle svg { width: 14px; height: 14px; flex: none; }
  /* The stream's number, which is also its key (press 2 to hear stream 2). Drawn by CSS so the
     tab's text stays just "Offline" when it has a label. */
  .dggm-handle { gap: .25rem; }
  .dggm-handle::before { content: attr(data-slot); font: 700 .69rem/1 var(--dggm-mono); }
  .dggm-tile--mini .dggm-handle::before { content: none; }
  /* The tab is also a drag handle: drop it on another stream to swap their places. */
  .dggm-handle { cursor: grab; touch-action: none; }
  .dggm-tile--dragging .dggm-handle { opacity: .35; }
  .dggm-drag-ghost { position: absolute; z-index: 8; transform: none; opacity: 1; cursor: grabbing; pointer-events: none;
    border-top: 1px solid var(--dggm-border); border-radius: .5rem; color: var(--dggm-fg); box-shadow: 0 6px 16px rgba(0, 0, 0, .5); }
  .dggm-grid--dragging .dggm-bar { opacity: 0 !important; pointer-events: none !important; }
  .dggm-drag-shield { position: absolute; inset: 0; z-index: 7; cursor: grabbing; touch-action: none; }
  .dggm-tile--dragging > iframe { opacity: .5; }
  .dggm-tile--drop::after { content: "Swap places"; position: absolute; inset: 0; z-index: 5; pointer-events: none;
    display: flex; align-items: center; justify-content: center; color: var(--dggm-fg); font: 600 .88rem/1.25rem var(--dggm-sans);
    text-shadow: 0 1px 3px rgba(0, 0, 0, .8);
    box-shadow: inset 0 0 0 3px var(--dggm-accent); background: rgba(0, 30, 60, .6); }
  .dggm-tile--audio .dggm-handle { color: var(--dggm-fg); opacity: 1; }
  .dggm-handle:hover, .dggm-handle:focus-visible { opacity: 1; }
  /* The tabs fade out when the mouse rests. They stay where they are, so pointing at the middle of a
     stream's top edge always finds them, whatever its player tells us about the mouse. */
  .dggm-grid--quiet > .dggm-tile:not(.dggm-tile--open, .dggm-tile--peek) > .dggm-handle:not(:hover, :focus-visible) { opacity: 0; transition-duration: 600ms; }
  .dggm-handle:focus-visible { outline: 2px solid var(--dggm-fg); outline-offset: -2px; }

  /* kickstiny .controls-bar, opening from the tab */
  .dggm-bar {
    position: absolute; top: calc(1.5rem - 1px); left: calc((100% - var(--dggm-bar-shift, 0px)) / 2); transform: translateX(-50%); z-index: 3; max-width: calc(100% - var(--dggm-bar-occ, 0px) - .5rem); box-sizing: border-box;
    display: flex; align-items: center; justify-content: space-between; gap: .25rem;
    background-color: var(--dggm-surface); border: 1px solid var(--dggm-border);
    border-radius: .5rem; padding: .25rem; color: var(--dggm-fg); font: 600 .88rem/1.25rem var(--dggm-sans);
    opacity: 0; pointer-events: none; transition: opacity 200ms var(--dggm-ease);
  }
  .dggm-tile--open .dggm-bar, .dggm-tile--peek .dggm-bar, .dggm-bar:has(:focus-visible),
  .dggm-handle:focus-visible ~ .dggm-bar { opacity: 1; pointer-events: auto; }
  .dggm-bar__left, .dggm-bar__right { display: flex; align-items: center; gap: .25rem; min-width: 0; }
  .dggm-bar__left { padding-inline: .5rem .25rem; }
  .dggm-bar__sep { align-self: stretch; width: 1px; margin: .25rem .125rem; background-color: var(--dggm-border); flex: none; }

  /* kickstiny .channel-info */
  .dggm-info { user-select: none; display: flex; align-items: center; gap: .5rem; min-width: 0; }
  .dggm-info__name { font: 700 .88rem/1.25rem var(--dggm-mono); display: flex; align-items: center; gap: .25rem; min-width: 0; }
  .dggm-info__name-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; max-width: 24ch; }
  .dggm-info__dot { flex: none; width: .5rem; height: .5rem; border-radius: 999px; background-color: var(--dggm-danger); animation: dggm-pulse 5s ease-in-out infinite; }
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
  .dggm-bar .dggm-icon-btn { height: 2rem; border-radius: .5rem; }
  .dggm-bar .dggm-icon-btn svg { width: 16px; height: 16px; }
  .dggm-icon-btn[hidden], .dggm-slider[hidden] { display: none; }
  .dggm-icon-btn--remove { color: var(--dggm-fg-subtle); }
  .dggm-icon-btn--remove:hover { color: var(--dggm-danger); }
  /* Add / layout / fullscreen / exit on stream 1's bar, only while the site hides its button row (Cinema Mode, short player) */
  .dggm-bar .dggm-btn-theater { display: none; }
  :host(.dggm-theater) .dggm-tile--first .dggm-btn-theater:not([hidden]) { display: inline-flex; }
  .dggm-btn-theater[aria-pressed="true"] { background-color: var(--dggm-pressed); color: var(--dggm-fg); }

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

  /* kickstiny .tooltip. One per bar, centred under it, wrapping to the bar's
     width: whichever button it describes, it stays inside the stream (never cut off at a screen
     edge or spilling into the next stream). The bar copies the hovered button's data-tip. */
  .dggm-bar::after {
    content: attr(data-tip); position: absolute; top: calc(100% + 6px); left: 50%; transform: translateX(-50%); z-index: 3;
    width: max-content; max-width: 100%; box-sizing: border-box;
    background-color: var(--dggm-tip-bg); color: var(--dggm-tip-fg); font: 600 .75rem/1.125rem var(--dggm-sans);
    padding: .25rem .5rem; border-radius: .375rem; white-space: normal; text-align: left; pointer-events: none;
    opacity: 0; transition: opacity 150ms ease;
  }
  .dggm-bar.dggm-bar--tip::after { opacity: 1; }

  /* Buttons in a row under the title. The site already does this in wide windows; in portrait or
     narrow windows it moves them into a column beside the title, which we undo. */
  @media (orientation: portrait), (max-width: 40rem) {
    #stream-controls { flex-direction: column !important; justify-content: center; }
    #control-buttons { flex-direction: row !important; align-self: flex-start !important; }
  }
  /* smaller tiles: drop the name and volume, then (smallest) Enlarge, Hide and Remove */
  .dggm-tile--tiny .dggm-bar__left, .dggm-tile--tiny .dggm-bar__sep, .dggm-tile--tiny .dggm-slider { display: none; }
  .dggm-tile--mini .dggm-btn-focus, .dggm-tile--mini .dggm-btn-hide, .dggm-tile--mini .dggm-icon-btn--remove { display: none; }

  /* page controls live in the site's own #control-buttons row and use its button classes */
  .dggm-page-btn[aria-expanded="true"], .dggm-page-btn[aria-pressed="true"] { background-color: #212225; }
  .dggm-page-btn[aria-pressed="true"] { box-shadow: 0 0 0 1px #edeef0; }
  .dggm-floating { position: absolute; top: .5rem; right: .5rem; z-index: 6; display: flex; gap: .25rem;
    background: #18191b; border: 1px solid #363a3f; border-radius: .5rem; padding: .25rem; }

  /* Add Stream popover (libstiny popover + input) */
  .dggm-pop { position: fixed; z-index: 1000; width: min(400px, calc(100vw - 16px)); max-height: min(520px, calc(100vh - 16px));
    overflow: auto; box-sizing: border-box; padding: .75rem; background: var(--dggm-surface); border: 1px solid var(--dggm-border);
    border-radius: .75rem; box-shadow: 0 16px 40px rgba(0, 0, 0, .5); color: var(--dggm-fg); font: 500 .88rem/1.25rem var(--dggm-sans); }
  .dggm-pop[hidden] { display: none; }
  .dggm-pop:not([hidden]) { animation: dggm-open 200ms var(--dggm-ease); }
  @keyframes dggm-open { from { opacity: 0; transform: scale(.97) translateY(-4px); } to { opacity: 1; transform: none; } }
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
  .dggm-sug:focus-visible { box-shadow: inset 0 0 0 1px var(--dggm-border); }
  .dggm-sug__add { flex: none; display: none; color: var(--dggm-fg); }
  .dggm-sug__add svg { width: 16px; height: 16px; display: block; }
  .dggm-sug:hover:not(:disabled) .dggm-sug__add, .dggm-sug:focus-visible .dggm-sug__add { display: block; }
  .dggm-sug:hover:not(:disabled) .dggm-sug__side, .dggm-sug:focus-visible .dggm-sug__side { display: none; }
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

  /* kickstiny-style toast, shown where the site shows its own notifications (top centre of the
     window, #toast-wrapper), so it never sits on a player's own top bar. */
  .dggm-toast { position: fixed; top: 1rem; left: 50%; transform: translateX(-50%); z-index: 1001;
    max-width: calc(100vw - 2rem); overflow: hidden; text-overflow: ellipsis;
    background-color: #edeef0; color: #111113; font: 600 .75rem/1.125rem Inter, system-ui, sans-serif;
    padding: .25rem .5rem; border-radius: .375rem; pointer-events: none; white-space: nowrap;
    box-shadow: 0 4px 12px rgba(0, 0, 0, .35);
    animation: dggm-toast 1.8s var(--dggm-ease, ease) forwards; }
  @keyframes dggm-toast { 0% { opacity: 0; transform: translate(-50%, -4px); } 10%, 80% { opacity: 1; transform: translate(-50%, 0); } 100% { opacity: 0; } }
  /* A toast you can act on (Undo): it stays longer, takes the pointer, and holds still while hovered. */
  .dggm-toast--action { display: flex; align-items: center; gap: .5rem; padding: .25rem .25rem .25rem .625rem;
    pointer-events: auto; animation-duration: 6s; }
  .dggm-toast--action:hover, .dggm-toast--action:focus-within { animation-play-state: paused; }
  .dggm-toast__text { overflow: hidden; text-overflow: ellipsis; }
  .dggm-toast__action { flex: none; border: 0; border-radius: .25rem; padding: 0 .5rem; height: 1.375rem; cursor: pointer;
    background: #111113; color: #edeef0; font: inherit; }
  .dggm-toast__action:hover { background: #2e3135; }
  .dggm-toast__action:focus-visible { outline: 2px solid #0090ff; outline-offset: 1px; }

  /* Less motion when the system asks for it */
  @media (prefers-reduced-motion: reduce) {
    .dggm-grid *, .dggm-grid *::before, .dggm-grid *::after, .dggm-pop, .dggm-pop * { transition: none !important; animation-duration: 1ms !important; }
    .dggm-info__dot { animation: none !important; }
    .dggm-spinner { animation: dggm-spin 1.6s linear infinite !important; }
    .dggm-toast { animation: none !important; }
  }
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
  const tiles = new Map(); // key -> { el, frame, bar, slider, focusBtn, hideBtn, handle, player, status }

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

  // `action`: an optional { label, run } button on the toast (Undo). Such a toast stays up longer,
  // and while the pointer is on it.
  // While the grid is fullscreen only what's inside the player box is visible.
  const gridFullscreen = () => !!document.fullscreenElement && document.fullscreenElement === embedEl();
  const uiHost = () => (gridFullscreen() ? embedEl() : document.body);
  function toast(msg, action = null) {
    document.querySelectorAll('.dggm-toast').forEach((x) => x.remove()); // one at a time
    const t = document.createElement('div');
    t.className = 'dggm-root dggm-toast';
    t.setAttribute('role', 'status');
    if (!action) {
      t.textContent = msg;
      uiHost().appendChild(t);
      setTimeout(() => t.remove(), 1900);
      return;
    }
    t.classList.add('dggm-toast--action');
    const text = document.createElement('span');
    text.className = 'dggm-toast__text';
    text.textContent = msg;
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'dggm-toast__action';
    b.textContent = action.label;
    b.addEventListener('click', (ev) => { ev.preventDefault(); ev.stopPropagation(); t.remove(); action.run(); });
    t.append(text, b);
    // Gone once its fade-out ends (the fade pauses while hovered), or after a long while regardless.
    t.addEventListener('animationend', () => t.remove());
    // (With reduced motion there is no fade to end it, so it simply goes after a few seconds.)
    const still = matchMedia('(prefers-reduced-motion: reduce)').matches;
    setTimeout(() => t.remove(), still ? 8000 : 30000);
    uiHost().appendChild(t);
  }
  // A readable name for messages: YouTube IDs mean nothing until the title has loaded.
  const shortName = (key) => {
    const [p, id] = splitKey(key);
    const n = describe(key).name;
    return p === 'youtube' && n === id ? 'YouTube video' : n;
  };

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
  function setIconBtn(b, name, tip) {
    if (b.dataset.icon !== name) { b.dataset.icon = name; b.innerHTML = icon(name); }
    b.dataset.tip = tip;
    b.setAttribute('aria-label', tip);
  }

  // A button that looks like the site's own (libstiny .button--secondary).
  function pageBtn(name, text, title, onClick) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'button button--secondary dggm-page-btn';
    b.title = title;
    if (!text) b.setAttribute('aria-label', title);
    b.innerHTML = `${icon(name, 20, 2)}${text ? `<span class="dggm-page-btn__text">${text}</span>` : ''}`;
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
      // A Rumble video page's id isn't its player's id, so only the Embed link can be used.
      const rumblePage = !k && /(^|\/\/|\.)rumble\.com\/v[0-9a-z]+-/i.test(input.value.trim());
      const err = !input.value.trim() ? 'Paste a link, or type something like twitch/xqc'
        : rumblePage ? "For Rumble, use the video's Embed link (Share → Embed), not the page link"
        : !(k && resolveUrl(k)) ? "That doesn't look like a Twitch, Kick, YouTube, Rumble, Vimeo or Linkers stream"
          : addStream(k);
      pop.querySelector('.dggm-pop__error').textContent = err || '';
      if (!err) input.value = '';
    });
    // Arrow keys move between the field and the suggestions.
    pop.addEventListener('keydown', (ev) => {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return;
      const input = pop.querySelector('.dggm-input');
      const items = [input, ...pop.querySelectorAll('.dggm-sug:not(:disabled)')];
      const i = items.indexOf(pop.ownerDocument.activeElement);
      if (i < 0 || items.length < 2) return;
      ev.preventDefault();
      items[(i + (ev.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length].focus();
    });
    // A preview image that fails to load leaves an empty frame, not a broken-image icon.
    pop.addEventListener('error', (ev) => {
      const img = ev.target;
      if (!img.classList || !img.classList.contains('dggm-sug__thumb')) return;
      brokenThumbs.add(img.getAttribute('src'));
      const blank = document.createElement('span');
      blank.className = 'dggm-sug__thumb';
      img.replaceWith(blank);
    }, true);
    pop.addEventListener('click', (ev) => {
      const b = ev.target.closest('.dggm-sug');
      if (!b || b.disabled) return;
      const err = addStream(b.dataset.key);
      pop.querySelector('.dggm-pop__error').textContent = err || '';
    });
  }
  const brokenThumbs = new Set(); // preview images that failed: drawn as empty frames from then on
  function sugItem(s) {
    const inGrid = list.includes(s.key);
    const full = !inGrid && list.length >= MAX_STREAMS;
    const side = inGrid ? 'In grid' : s.count ? `${compact(s.count)} watching` : s.viewers ? `${compact(s.viewers)} viewers` : '';
    return `<li><button type="button" class="dggm-sug" data-key="${esc(s.key)}" ${inGrid || full ? 'disabled' : ''}
        title="${esc(inGrid ? 'Already in your grid' : full ? 'Grid is full' : `Add ${s.name}`)}">
      ${s.preview && !brokenThumbs.has(s.preview) ? `<img class="dggm-sug__thumb" src="${esc(s.preview)}" alt="" loading="lazy">` : '<span class="dggm-sug__thumb"></span>'}
      <span class="dggm-sug__body">
        <span class="dggm-sug__name">${s.live !== false ? '<span class="dggm-info__dot"></span>' : ''}<span>${esc(s.name)}</span></span>
        <span class="dggm-sug__title"><span class="dggm-sug__platform">${esc(s.platform)}</span>${s.title ? ' · ' + esc(s.title) : ''}</span>
      </span>
      ${side ? `<span class="dggm-sug__side">${esc(side)}</span>` : ''}
      ${inGrid || full ? '' : `<span class="dggm-sug__add">${icon('plus', 16)}</span>`}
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
    if (list.length >= MAX_STREAMS) html = `<p class="dggm-pop__note">Your grid is full (${MAX_STREAMS}/${MAX_STREAMS}). Remove one to add another.</p>` + html;
    const sec = pop.querySelector('.dggm-pop__sections');
    if (sec.innerHTML !== html) sec.innerHTML = html;
  }
  function placePopover() {
    if (!pop || pop.hidden || !popAnchor) return;
    const r = popAnchor.getBoundingClientRect();
    const w = pop.offsetWidth;
    const h = pop.offsetHeight;
    // Line up with the button's left edge; if that runs off screen (button in the site's right-hand
    // column), line up with its right edge instead, so the popover still reads as the button's.
    const left = Math.max(8, r.left + w <= innerWidth - 8 ? r.left : Math.min(r.right - w, innerWidth - w - 8));
    const below = r.bottom + 8;
    const top = below + h <= innerHeight - 8 || r.top < h + 16 ? Math.min(below, innerHeight - h - 8) : r.top - h - 8;
    pop.style.left = `${left}px`;
    pop.style.top = `${Math.max(8, top)}px`;
  }
  function openPopover(anchor) {
    if (!pop) buildPopover();
    if (pop.parentNode !== uiHost()) uiHost().appendChild(pop);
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
    // composedPath sees into the grid's shadow root (the Add button on a stream bar lives there)
    const path = ev.composedPath();
    if (pop && !pop.hidden && !path.includes(pop) && !(popAnchor && path.includes(popAnchor))) closePopover();
  }, true);
  window.addEventListener('resize', placePopover);
  window.addEventListener('scroll', placePopover, true);

  function buildPageControls() {
    const add = pageBtn('plus', 'Add Stream', 'Add a stream next to this one', () => togglePopover(add));
    add.setAttribute('aria-haspopup', 'dialog');
    add.setAttribute('aria-expanded', 'false');
    const pipBtn = pageBtn('pip', '', 'Floating layout', () => toggleLayout());
    const fsBtn = pageBtn('full', '', 'Fullscreen grid (Shift+F)', () => toggleGridFullscreen());
    const exit = pageBtn('square', '', 'Exit grid (Esc twice)', () => clearGrid());
    const hostRow = document.getElementById('control-buttons');
    if (hostRow) {
      const wrap = document.createElement('span');
      wrap.className = 'dggm-root dggm-page';
      wrap.style.display = 'contents';
      wrap.append(add, pipBtn, fsBtn, exit);
      hostRow.append(wrap); // after the site's own buttons, so Subscribe stays first
      pageControls = { wrap, add, pipBtn, fsBtn, exit };
    } else {
      // Fallback if the site's control row isn't there: a kickstiny-style bar on the player.
      const wrap = document.createElement('div');
      wrap.className = 'dggm-root dggm-floating';
      const a = iconBtn('plus', 'Add stream', () => togglePopover(a));
      const pp = iconBtn('pip', 'Floating layout', () => toggleLayout());
      const fs = iconBtn('full', 'Fullscreen grid', () => toggleGridFullscreen());
      const x = iconBtn('square', 'Exit grid', () => clearGrid());
      wrap.append(a, pp, fs, x);
      embedEl().appendChild(wrap);
      pageControls = { wrap, add: a, pipBtn: pp, fsBtn: fs, exit: x };
    }
  }

  function toggleLayout() {
    layoutMode = layoutMode === 'pip' ? 'grid' : 'pip';
    pipHidden = false;
    persist();
    render();
  }
  function setPipHidden(hide) {
    if (layoutMode !== 'pip' || !gridActive()) return;
    pipHidden = hide;
    persist();
    layout();
  }
  // The whole grid, not one player: the site's player box goes fullscreen with the grid in it.
  function toggleGridFullscreen() {
    if (gridFullscreen()) { document.exitFullscreen().catch(() => {}); return; }
    const e = embedEl();
    if (e && e.requestFullscreen && gridActive()) e.requestFullscreen().catch(() => toast("The browser didn't allow fullscreen"));
  }
  document.addEventListener('fullscreenchange', () => {
    closePopover();
    if (!gridActive()) return;
    updateTileState();
    scheduleLayout();
  });

  function updatePageControls() {
    const { wrap, pipBtn, fsBtn, exit } = pageControls;
    if (!wrap.isConnected) return;
    exit.style.display = gridActive() ? '' : 'none';
    pipBtn.style.display = gridActive() ? '' : 'none';
    pipBtn.setAttribute('aria-pressed', String(layoutMode === 'pip'));
    fsBtn.style.display = gridActive() && document.fullscreenEnabled ? '' : 'none';
  }

  // ---------- layout ----------
  let layoutQueued = false;
  function scheduleLayout() {
    if (layoutQueued) return;
    layoutQueued = true;
    requestAnimationFrame(() => { layoutQueued = false; if (grid && grid.isConnected) { syncTheater(); layout(); } });
  }
  const cornerOf = (key) => pipCorners[key] || 'br';
  function pipMetrics() {
    const W = grid.clientWidth, H = grid.clientHeight;
    const m = 12, gap = 8, bottom = Math.min(72, H * 0.14);
    const left = list.slice(1).filter((k) => cornerOf(k)[1] === 'l').length;
    const k = Math.max(left, list.length - 1 - left, 1); // windows on the fuller side
    let w = pipSize ? Math.max(140, Math.min(W * 0.45, W * pipSize)) : Math.max(160, Math.min(360, W * 0.24));
    let h = (w * 9) / 16;
    const room = H - m - bottom;
    if (k * h + (k - 1) * gap > room) { h = Math.max(60, (room - (k - 1) * gap) / k); w = (h * 16) / 9; }
    return { m, gap, bottom, w, h };
  }
  function layout() {
    const n = list.length;
    const e = embedEl();
    const tall = e && e.clientHeight > e.clientWidth * 0.9;
    const focusIdx = focusKey ? list.indexOf(focusKey) : -1;
    grid.style.gridTemplateColumns = '';
    grid.style.gridTemplateRows = '';
    const place = (t, col, row) => { t.el.style.gridColumn = col; t.el.style.gridRow = row; };
    // Tiles are placed with CSS, never reordered in the DOM: moving an iframe reloads it.
    const pip = layoutMode === 'pip';
    grid.classList.toggle('dggm-grid--pip', pip);
    grid.classList.toggle('dggm-grid--hidden', pip && pipHidden);
    for (const t of tiles.values()) {
      t.el.classList.remove('dggm-tile--main', 'dggm-tile--pip');
      for (const prop of ['left', 'top', 'width', 'height']) t.el.style[prop] = '';
      t.el.style.removeProperty('--dggm-occ');
      t.el.style.removeProperty('--dggm-bar-occ');
      t.el.style.removeProperty('--dggm-bar-shift');
      delete t.el.dataset.corner;
      t.occ = t.shift = 0;
    }
    if (pip) {
      // Stream 1 fills the player; the rest are small 16:9 windows stacked from their corners. The
      // bottom band is left free: that's where players keep their own controls.
      const W = grid.clientWidth, H = grid.clientHeight;
      const { m, gap, bottom, w, h } = pipMetrics();
      const used = { tl: 0, tr: 0, bl: 0, br: 0 };
      let topL = H, topR = H; // how high the windows on each side reach
      list.forEach((k2, i) => {
        const t = tiles.get(k2);
        if (!t) return;
        place(t, '', '');
        if (i === 0) { t.el.classList.add('dggm-tile--main'); return; }
        const c = cornerOf(k2);
        const n2 = used[c]++;
        const y = c[0] === 't' ? m + n2 * (h + gap) : H - bottom - h - n2 * (h + gap);
        if (c[1] === 'l') topL = Math.min(topL, y); else topR = Math.min(topR, y);
        t.el.dataset.corner = c;
        t.el.classList.add('dggm-tile--pip');
        Object.assign(t.el.style, { left: `${Math.round(c[1] === 'l' ? m : W - m - w)}px`, top: `${Math.round(y)}px`, width: `${Math.round(w)}px`, height: `${Math.round(h)}px` });
      });
      // Where small windows reach up to the top, centre the big stream's tab and bar in the space
      // beside them, so the windows don't cover its buttons.
      const main = tiles.get(list[0]);
      if (main && !pipHidden) {
        const L = topL < 96 ? Math.round(w + 2 * m) : 0, R = topR < 96 ? Math.round(w + 2 * m) : 0;
        main.occ = L + R;
        main.shift = R - L;
        if (main.shift) main.el.style.setProperty('--dggm-occ', `${main.shift}px`);
      }
      grid.querySelector('.dggm-unhide__count').textContent = String(n - 1);
    } else if (focusIdx >= 0) {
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
    scheduleSize();
  }
  let sizeQueued = false;
  let sizeLater = 0;
  function scheduleSize() {
    if (sizeQueued) return;
    sizeQueued = true;
    requestAnimationFrame(() => { sizeQueued = false; sizeClasses(); });
    // Once more after tiles finish their 200ms move/resize (picture in picture animates them).
    clearTimeout(sizeLater);
    sizeLater = setTimeout(sizeClasses, 260);
  }

  // How much the bar shows depends on what fits, not on fixed widths: a long YouTube title or a
  // zoomed page changes that. Start from the fullest bar and step down until it fits the tile:
  // drop the name and volume, then the buttons that have another way (F, drag, the page's row).
  const BAR_STEPS = ['', 'dggm-tile--tiny', 'dggm-tile--mini'];
  function sizeClasses() {
    for (const t of tiles.values()) {
      const right = t.bar.querySelector('.dggm-bar__right');
      const tryFit = (occ) => {
        // occ: space taken by the small windows, which the bar keeps clear of.
        if (occ) t.el.style.setProperty('--dggm-bar-occ', `${occ}px`); else t.el.style.removeProperty('--dggm-bar-occ');
        if (occ && t.shift) t.el.style.setProperty('--dggm-bar-shift', `${t.shift}px`); else t.el.style.removeProperty('--dggm-bar-shift');
        const room = t.el.clientWidth - occ - 8;
        const fits = () => t.bar.scrollWidth <= room && right.scrollWidth <= right.clientWidth + 1;
        let step = t.el.classList.contains('dggm-tile--pip') ? 1 : 0;
        const apply = () => BAR_STEPS.forEach((c, i) => c && t.el.classList.toggle(c, i <= step));
        apply();
        while (step < BAR_STEPS.length - 1 && !fits()) { step++; apply(); }
        return fits();
      };
      // If the space beside the windows is too small, use the full width: the bar then opens over
      // the windows (only while it's up).
      if (!tryFit(t.occ || 0) && t.occ) tryFit(0);
    }
    applyQualityAll(); // sizes may have changed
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
    left.innerHTML = `<span class="dggm-info"><span class="dggm-info__name"><span class="dggm-info__name-text"></span></span></span>`;
    const right = document.createElement('div');
    right.className = 'dggm-bar__right';
    const slider = document.createElement('input');
    slider.type = 'range';
    slider.min = '0';
    slider.max = '100';
    slider.className = 'dggm-slider';
    slider.setAttribute('aria-label', 'Volume');
    slider.addEventListener('input', () => setVolume(key, Number(slider.value)));
    slider.addEventListener('wheel', (ev) => { ev.preventDefault(); setVolume(key, Math.max(0, Math.min(100, Number(slider.value) + (ev.deltaY < 0 ? 5 : -5)))); }, { passive: false });
    const focusBtn = iconBtn('max', 'Enlarge', () => (layoutMode === 'pip' ? setMain(key) : toggleFocus(key)));
    focusBtn.classList.add('dggm-btn-focus');
    const hideBtn = iconBtn('hide', 'Hide small windows (H)', () => setPipHidden(true));
    hideBtn.classList.add('dggm-btn-hide');
    const removeBtn = iconBtn('x', 'Remove', () => removeStream(key));
    removeBtn.classList.add('dggm-icon-btn--remove');
    // When the site hides its button row (Cinema Mode, or a short player e.g. a zoomed-in page),
    // the bar carries the grid's own buttons instead.
    const theaterAdd = iconBtn('plus', 'Add a stream', () => togglePopover(theaterAdd));
    const theaterPip = iconBtn('pip', 'Floating layout', () => toggleLayout());
    const theaterFs = iconBtn('full', 'Fullscreen grid (Shift+F)', () => toggleGridFullscreen());
    theaterFs.hidden = !document.fullscreenEnabled;
    const theaterExit = iconBtn('square', 'Exit grid (Esc twice)', () => clearGrid());
    for (const b of [theaterAdd, theaterPip, theaterFs, theaterExit]) b.classList.add('dggm-btn-theater');
    right.append(slider, focusBtn, hideBtn, theaterAdd, theaterPip, theaterFs, theaterExit, removeBtn);
    const sep = document.createElement('span');
    sep.className = 'dggm-bar__sep';
    bar.append(left, sep, right);
    // The bar shows one tooltip for whichever of its buttons is hovered or focused.
    const tipOn = (ev) => {
      const b = ev.target.closest && ev.target.closest('[data-tip]');
      if (!b || !bar.contains(b)) return;
      bar.dataset.tip = b.dataset.tip;
      bar.classList.add('dggm-bar--tip');
    };
    const tipOff = (ev) => {
      const next = ev.relatedTarget && ev.relatedTarget.closest && ev.relatedTarget.closest('[data-tip]');
      if (!next || !bar.contains(next)) bar.classList.remove('dggm-bar--tip');
    };
    bar.addEventListener('pointerover', tipOn);
    bar.addEventListener('focusin', (ev) => { if (ev.target.matches(':focus-visible')) tipOn(ev); });
    bar.addEventListener('pointerout', tipOff);
    bar.addEventListener('focusout', tipOff);

    const status = document.createElement('div');
    status.className = 'dggm-status';
    status.innerHTML = '<div class="dggm-status__card"><span class="dggm-status__icon"></span><span class="dggm-status__text"></span></div>';

    // The top tab: shows whether you hear this stream, click to hear it, point at it to
    // open the bar, drag it to move the stream.
    const handle = document.createElement('button');
    handle.type = 'button';
    handle.className = 'dggm-handle';
    handle.addEventListener('pointerdown', (ev) => startDrag(ev, key));
    handle.addEventListener('click', (ev) => { if (ev.detail === 0) setAudio(key); }); // keyboard; the pointer goes through startDrag
    // The bar stays a moment after the pointer leaves, so a small slip doesn't close it.
    let closing = 0;
    const openBar = (ms = 0) => {
      clearTimeout(closing);
      for (const o of tiles.values()) if (o.el !== el) o.el.classList.remove('dggm-tile--open');
      el.classList.add('dggm-tile--open');
      if (ms) closeBar(ms);
    };
    const closeBar = (ms) => { clearTimeout(closing); closing = setTimeout(() => el.classList.remove('dggm-tile--open'), ms); };
    for (const x of [handle, bar]) {
      x.addEventListener('pointerenter', (ev) => { if (ev.pointerType !== 'touch') openBar(); });
      x.addEventListener('pointerleave', (ev) => { if (ev.pointerType !== 'touch') closeBar(350); });
    }
    bar.addEventListener('pointerdown', (ev) => { if (ev.pointerType === 'touch') openBar(4000); });
    const grip = document.createElement('div');
    grip.className = 'dggm-grip';
    grip.addEventListener('pointerdown', startResize);

    // Name and spinner until the player's page has loaded (the frame is black until then).
    const loading = document.createElement('div');
    loading.className = 'dggm-loading';
    loading.innerHTML = '<span class="dggm-spinner"></span><span class="dggm-loading__name"></span>';
    const doneLoading = () => el.classList.remove('dggm-tile--loading');
    frame.addEventListener('load', () => setTimeout(doneLoading, 300));
    setTimeout(doneLoading, 10000); // never leave it up if a player never reports loaded

    el.append(frame, loading, status, grip, handle, bar);
    // Show the bar briefly when a stream appears, so people see where its controls live.
    el.classList.add('dggm-tile--peek');
    setTimeout(() => el.classList.remove('dggm-tile--peek'), 3000);
    const src = srcFor(key);
    const t = { el, frame, bar, left, slider, focusBtn, hideBtn, theaterPip, theaterFs, handle, openBar, madeAt: Date.now(), status, statusKind: null, blocked: false,
      player: { kind: src ? kindOf(src) : 'reload', ready: false, reported: {} } };
    tiles.set(key, t);
    // Anything that changes what the bar shows (a label, the slider appearing once the player reports
    // in, a late YouTube title) can change what fits.
    new MutationObserver(scheduleSize).observe(bar, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ['hidden'] });
    frame.addEventListener('load', () => handshake(key));
    if (src && !bannedReason(key)) { frame.src = src; el.classList.add('dggm-tile--loading'); }
    refreshTileInfo();
    refreshTileStatus(key);
    return t;
  }

  function refreshTileInfo() {
    for (const [key, t] of tiles) {
      const d = describe(key);
      const resolvable = key === CURRENT || resolveUrl(key);
      t.left.querySelector('.dggm-info__name-text').textContent = resolvable ? d.name : `${d.name} (unsupported)`;
      t.el.querySelector('.dggm-loading__name').textContent = d.name;
      t.left.title = d.full;
    }
    scheduleSize(); // a longer name may no longer fit
  }

  // Show the tabs, and let them fade once nothing has moved over the streams for a while. The page
  // can't see the mouse inside a player, so this script's copy in there passes that on.
  const TAB_REST = 4000;
  let quietTimer = 0;
  function wakeTabs() {
    if (grid) grid.classList.remove('dggm-grid--quiet');
    clearTimeout(quietTimer);
    quietTimer = setTimeout(() => { if (grid) grid.classList.add('dggm-grid--quiet'); }, TAB_REST);
  }

  // Offline / blocked card. `kind` is 'offline', 'blocked' or null.
  function setStatus(key, kind, detail = '') {
    const t = tiles.get(key);
    if (!t || (t.statusKind === kind && t.statusDetail === detail)) return;
    t.statusKind = kind;
    t.statusDetail = detail;
    t.el.classList.toggle('dggm-tile--offline', kind === 'offline');
    t.el.classList.toggle('dggm-tile--blocked', kind === 'blocked');
    t.status.querySelector('.dggm-status__icon').innerHTML = kind === 'blocked' ? icon('ban', 18) : '';
    t.status.querySelector('.dggm-status__text').innerHTML = kind === 'blocked' ? `Blocked on bigscreen<small>${esc(detail)}</small>` : '';
    labelHandle(key);
  }
  // The tab's accessible name. (No hover tooltip: it would sit on top of the bar that opens.)
  function labelHandle(key) {
    const t = tiles.get(key);
    const n = list.indexOf(key) + 1;
    if (!t || !n) return;
    t.handle.setAttribute('aria-label', `Hear stream ${n}, ${describe(key).name}${t.statusKind === 'offline' ? ' (offline)' : ''}`);
    t.handle.setAttribute('aria-pressed', String(key === audioKey));
  }
  function refreshTileStatus(key) {
    const t = tiles.get(key);
    if (!t) return;
    const reason = bannedReason(key);
    if (reason) {
      t.blocked = true;
      if (t.frame.getAttribute('src') && t.frame.getAttribute('src') !== 'about:blank') t.frame.src = 'about:blank';
      t.el.classList.remove('dggm-tile--loading');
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
    // Twitch and Linkers players report their own online/offline
    else if (t.statusKind === 'offline' && t.player.kind !== 'twitch' && splitKey(key)[0] !== 'linkers') setStatus(key, null);
  }

  function updateTileState() {
    list.forEach((k, i) => {
      const t = tiles.get(k);
      if (!t) return;
      const hasAudio = k === audioKey;
      t.el.classList.toggle('dggm-tile--audio', hasAudio);
      // Volume only for the stream you hear, and only where the player lets us set it.
      t.slider.hidden = !(hasAudio && hasAudioApi(t.player));
      const vol = volumes[k] ?? 100;
      t.slider.value = String(vol);
      t.slider.style.setProperty('--v', `${vol}%`);
      t.handle.innerHTML = `${icon(hasAudio ? 'vol' : 'volX', 16)}<span class="dggm-handle__text">Offline</span>`;
      t.handle.dataset.slot = String(i + 1);
      labelHandle(k);
      const pip = layoutMode === 'pip';
      const focused = !pip && k === focusKey;
      setIconBtn(t.focusBtn, focused ? 'min' : 'max', (focused ? 'Shrink' : 'Enlarge') + (hasAudio ? ' (F)' : ''));
      t.focusBtn.hidden = pip && i === 0; // already the big one
      t.hideBtn.hidden = !pip || i === 0;
      t.theaterPip.setAttribute('aria-pressed', String(pip));
      setIconBtn(t.theaterFs, gridFullscreen() ? 'unfull' : 'full', gridFullscreen() ? 'Exit fullscreen (Esc)' : 'Fullscreen grid (Shift+F)');
      const hov = t.bar.querySelector("[data-tip]:hover");
      if (hov) t.bar.dataset.tip = hov.dataset.tip; // keep the tooltip true after a click changes the button
      t.el.classList.toggle('dggm-tile--first', i === 0);
    });
    scheduleSize(); // button labels changed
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
    wakeTabs();
    applyQualityAll(); // the stream you hear always gets full quality
  }
  const MAX_VOLUMES = 30; // remembered per stream; the oldest are forgotten
  function rememberVolume(key, v) {
    delete volumes[key]; // re-insert so it counts as the most recent
    volumes[key] = v;
    const keys = Object.keys(volumes);
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_VOLUMES))) if (!list.includes(k)) delete volumes[k];
    persist();
    const t = tiles.get(key);
    if (t) { t.slider.value = String(v); t.slider.style.setProperty('--v', `${v}%`); }
  }
  function setVolume(key, v) {
    rememberVolume(key, v);
    applyAudio(key);
  }
  // Making a stream the big one moves the sound to it.
  function toggleFocus(key) {
    focusKey = focusKey === key ? null : key;
    if (focusKey) setAudio(key);
    persist();
    render();
  }
  // Keys 1-4, on the page or inside a player.
  function listenTo(i) {
    wakeTabs();
    const k = gridActive() && list[i];
    if (k) setAudio(k);
    return !!k;
  }
  // Follow the pointer over the grid until the button is up. An invisible shield covers the
  // players meanwhile: their iframes would otherwise swallow the pointer.
  function startResize(ev) {
    if (ev.button !== 0 || !grid) return;
    ev.preventDefault();
    if (Date.now() - lastGrip < 350) { lastGrip = 0; pipSize = null; persist(); layout(); return; } // double-click: automatic size
    lastGrip = Date.now();
    const left = ev.currentTarget.parentNode.dataset.corner[1] === 'l';
    const x0 = ev.clientX, w0 = pipMetrics().w;
    const shield = document.createElement('div');
    shield.className = 'dggm-drag-shield';
    shield.style.cursor = getComputedStyle(ev.currentTarget).cursor;
    grid.appendChild(shield);
    grid.classList.add('dggm-grid--resizing');
    const move = (e) => {
      const dx = e.clientX - x0;
      if (!dx) return;
      pipSize = Math.max(0.1, Math.min(0.45, (w0 + (left ? dx : -dx)) / grid.clientWidth));
      layout();
    };
    const finish = () => {
      window.removeEventListener('pointermove', move, true);
      for (const n of ['pointerup', 'pointercancel', 'blur']) window.removeEventListener(n, finish, true);
      shield.remove();
      if (grid) grid.classList.remove('dggm-grid--resizing');
      persist();
    };
    window.addEventListener('pointermove', move, true);
    for (const n of ['pointerup', 'pointercancel', 'blur']) window.addEventListener(n, finish, true);
  }
  let lastGrip = 0;
  // Click a stream's tab to hear it, or drag it onto another stream to swap their places. In the
  // floating layout a small window can also be dropped on a corner. While the button is down, an
  // invisible shield covers the grid: otherwise the players' iframes would swallow the pointer
  // (pointer capture doesn't survive moving over a cross-origin frame).
  function startDrag(ev, key) {
    if (ev.button !== 0 || !gridHost) return;
    const t = tiles.get(key);
    if (!t) return;
    ev.preventDefault();
    const root = gridHost.shadowRoot;
    const sx = ev.clientX, sy = ev.clientY;
    let dragging = false;
    let target = null;
    const shield = document.createElement('div');
    shield.className = 'dggm-drag-shield';
    grid.appendChild(shield);
    let ghost = null; // a copy of the tab that follows the pointer (the real one stays put, and small windows clip)
    const g0 = grid.getBoundingClientRect();
    const h0 = t.handle.getBoundingClientRect();
    // Corners a small window can move to (not the one it's in).
    const corners = [];
    let corner = null;
    const showCorners = () => {
      if (layoutMode !== 'pip' || list[0] === key) return;
      const { m, bottom, w, h } = pipMetrics();
      for (const c of CORNERS) {
        if (c === cornerOf(key)) continue;
        const d = document.createElement('div');
        d.className = 'dggm-corner';
        Object.assign(d.style, { width: `${w}px`, height: `${h}px`, [c[0] === 't' ? 'top' : 'bottom']: `${c[0] === 't' ? m : bottom}px`, [c[1] === 'l' ? 'left' : 'right']: `${m}px` });
        grid.appendChild(d);
        corners.push({ c, d, r: d.getBoundingClientRect() });
      }
    };
    const setTarget = (k) => {
      if (k === target) return;
      if (target && tiles.get(target)) tiles.get(target).el.classList.remove('dggm-tile--drop');
      target = k;
      if (target && tiles.get(target)) tiles.get(target).el.classList.add('dggm-tile--drop');
    };
    const move = (e) => {
      if (!dragging && Math.hypot(e.clientX - sx, e.clientY - sy) < 6) return;
      if (!dragging) {
        dragging = true;
        t.el.classList.add('dggm-tile--dragging');
        grid.classList.add('dggm-grid--dragging');
        ghost = t.handle.cloneNode(true);
        ghost.className = 'dggm-handle dggm-drag-ghost';
        grid.appendChild(ghost);
        showCorners();
      }
      Object.assign(ghost.style, { left: `${h0.left - g0.left + e.clientX - sx}px`, top: `${h0.top - g0.top + e.clientY - sy}px` });
      // Only the stream on top counts: over its own window, a drop does nothing.
      const over = root.elementsFromPoint(e.clientX, e.clientY).map((x) => x !== shield && x.closest && x.closest('.dggm-tile')).find((x) => x);
      const small = over && over.classList.contains('dggm-tile--pip');
      corner = small ? null : (corners.find(({ r }) => e.clientX >= r.left && e.clientX <= r.right && e.clientY >= r.top && e.clientY <= r.bottom) || {}).c || null;
      for (const x of corners) x.d.classList.toggle('dggm-corner--on', x.c === corner);
      setTarget(over && over !== t.el && !corner ? over.dataset.key : null);
    };
    const finish = (e) => {
      window.removeEventListener('pointermove', move, true);
      window.removeEventListener('pointerup', finish, true);
      window.removeEventListener('pointercancel', finish, true);
      window.removeEventListener('blur', finish);
      shield.remove();
      if (ghost) ghost.remove();
      for (const x of corners) x.d.remove();
      t.el.classList.remove('dggm-tile--dragging');
      grid.classList.remove('dggm-grid--dragging');
      const to = target;
      setTarget(null);
      if (e.type !== 'pointerup') return;
      if (!dragging) {
        // By touch there is no hover: the first tap opens the controls, the next switches the sound.
        if (e.pointerType === 'touch' && !t.el.classList.contains('dggm-tile--open')) t.openBar(4000);
        else setAudio(key);
      } else if (corner) { pipCorners[key] = corner; persist(); layout(); }
      else if (to) swapStreams(key, to);
    };
    window.addEventListener('pointermove', move, true);
    window.addEventListener('pointerup', finish, true);
    window.addEventListener('pointercancel', finish, true);
    window.addEventListener('blur', finish);
  }
  function swapStreams(a, b) {
    const i = list.indexOf(a), j = list.indexOf(b);
    if (i < 0 || j < 0 || i === j) return;
    [list[i], list[j]] = [list[j], list[i]];
    if (layoutMode === 'pip') {
      [pipCorners[a], pipCorners[b]] = [cornerOf(b), cornerOf(a)];
      if (i === 0 || j === 0) setAudio(list[0]); // it's the big one now
    }
    persist();
    if ((i === 0 || j === 0) && list[0] !== CURRENT) {
      history.replaceState(null, '', location.pathname + location.search + '#' + list[0]);
      siteReroute(); // stream 1 changed: the site's title and badges follow
    }
    render();
  }

  function setMain(key) {
    const i = list.indexOf(key);
    if (i <= 0) return;
    if (layoutMode === 'pip') { swapStreams(list[0], key); return; } // the others keep their places
    list.splice(i, 1);
    list.unshift(key);
    setAudio(key);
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
      const unhide = iconBtn('pip', 'Show small windows (H)', () => setPipHidden(false));
      unhide.className = 'dggm-unhide';
      unhide.title = 'Show small windows (H)';
      unhide.innerHTML = `${icon('pip', 16)}<span class="dggm-unhide__count"></span>`;
      grid.append(unhide);
      for (const n of ['pointermove', 'pointerover', 'pointerdown']) grid.addEventListener(n, wakeTabs);
      root.append(st, grid);
      e.appendChild(gridHost);
      tiles.clear();
      // Re-lay out whenever the player box changes size, not just the window: Cinema Mode, browser
      // zoom, the chat panel being resized. (Picture-in-picture windows are placed in pixels.)
      new ResizeObserver(scheduleLayout).observe(gridHost);
    }
    syncTheater();
    if (!list.includes(audioKey)) audioKey = list[0];
    if (focusKey && !list.includes(focusKey)) focusKey = null;
    for (const [k, t] of tiles) if (!list.includes(k)) { t.el.remove(); tiles.delete(k); }
    for (const k of list) if (!tiles.has(k)) grid.appendChild(makeTile(k).el);
    updateTileState();
    layout();
    wakeTabs();
  }

  // Cinema Mode (the site's theater mode) hides its button row, and so does fullscreen; stream 1's
  // bar then carries those buttons.
  const streamPanel = document.getElementById('stream-panel');
  // The site also hides that row itself when the player panel is short (e.g. a zoomed-in page), so
  // check whether the row is actually showing rather than only looking for Cinema Mode.
  const syncTheater = () => {
    if (!gridHost) return;
    const row = document.getElementById('control-buttons');
    const rowShowing = !!row && row.getClientRects().length > 0 && getComputedStyle(row).visibility !== 'hidden';
    gridHost.classList.toggle('dggm-theater', !rowShowing || gridFullscreen());
  };
  if (streamPanel) new MutationObserver(() => { syncTheater(); scheduleLayout(); }).observe(streamPanel, { attributes: true, attributeFilter: ['class'] });

  function onFeed() {
    refreshTileInfo();
    sendInfoAll();
    for (const k of tiles.keys()) refreshTileStatus(k);
    refreshPopover();
  }

  // ---------- list operations ----------
  // Returns an error message, or '' when the stream was added.
  function addStream(key) {
    key = canon(key);
    if (list.includes(key)) { toast('Already in the grid'); return 'Already in your grid'; }
    const reason = bannedReason(key);
    if (reason) { toast(`Blocked on bigscreen: ${reason}`); return `Blocked on bigscreen: ${reason}`; }
    if (list.length >= MAX_STREAMS) { toast(`Grid is full (${MAX_STREAMS} streams max)`); return `Grid is full (${MAX_STREAMS} streams max). Remove one first.`; }
    if (list.length === 0) {
      // The stream already on screen becomes tile 1. With no #platform/id in the address (Destiny
      // live, or hosting someone), work out which stream it is from the site's player itself.
      const f = nativeFrame();
      const src = f && f.src && f.src !== 'about:blank' ? f.src : null;
      const cur = currentHashKey() || (src && keyFromPlayerUrl(src));
      if (cur === key) { toast('Already playing'); return 'That stream is already playing'; }
      if (cur) list.push(cur);
      else if (src) {
        // A player we can't name: keep showing its address as tile 1.
        cache.set(CURRENT, src);
        list.push(CURRENT);
      } else {
        // Nothing on screen to pair it with (Destiny offline, no stream picked): a grid of one is
        // just the normal player, so let the site play it.
        location.hash = key;
        return '';
      }
      audioKey = list[0];
    }
    list.push(key);
    pipHidden = false; // so you see what you added
    persist();
    render();
    return '';
  }

  // Back to a single stream: drop the grid and let the site's player show `keep`.
  function exitGrid(keep) {
    if (gridFullscreen()) document.exitFullscreen().catch(() => {});
    list = [];
    focusKey = null;
    audioKey = null;
    persist();
    render();
    restoreNative(keep);
  }

  // Removing a stream or closing the grid throws away choices, so both offer Undo for a few seconds.
  function offerUndo(msg) {
    const before = { list: [...list], focusKey, audioKey };
    return () => {
      const after = JSON.stringify(list);
      toast(msg, { label: 'Undo', run: () => {
        if (JSON.stringify(list) !== after) { toast("Can't undo: the grid has changed since"); return; }
        list = before.list;
        focusKey = before.focusKey;
        audioKey = before.audioKey;
        persist();
        if (list[0] !== CURRENT && currentHashKey() !== list[0]) {
          // The site's title and badges follow stream 1 again; its player is re-blanked by our watcher.
          history.replaceState(null, '', location.pathname + location.search + '#' + list[0]);
          siteReroute();
        }
        render();
      } });
    };
  }

  function removeStream(key, quiet = false) {
    if (!list.includes(key)) return;
    const undo = quiet ? null : offerUndo(`Removed ${shortName(key)}`);
    list = list.filter((k) => k !== key);
    if (list.length <= 1) exitGrid(list[0]);
    else { persist(); render(); }
    if (undo) undo();
  }

  const clearGrid = () => {
    const undo = gridActive() ? offerUndo('Grid closed') : null;
    exitGrid(focusKey || audioKey || list[0]);
    if (undo) undo();
  };

  // Normal click on an embed link while the grid is showing: that embed replaces tile 1.
  window.addEventListener('hashchange', () => {
    if (!gridActive()) return;
    const k = currentHashKey();
    if (!k || list.includes(k)) { blankNative(); return; }
    const old = list[0];
    const undo = offerUndo(`Replaced ${shortName(old)}`);
    list[0] = k;
    const t = tiles.get(old);
    if (t) { t.el.remove(); tiles.delete(old); }
    if (focusKey === old) focusKey = k;
    if (audioKey === old) audioKey = k;
    persist();
    render();
    undo();
  });

  // ---------- keyboard shortcuts ----------
  let escArmed = 0; // when Esc was last pressed with the grid up
  document.addEventListener('keydown', (ev) => {
    if (ev.defaultPrevented || ev.ctrlKey || ev.metaKey || ev.altKey) return;
    const tgt = ev.target;
    const typing = tgt && (tgt.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(tgt.tagName));
    if (ev.key === 'Escape') {
      if (closePopover()) { ev.preventDefault(); popAnchor && popAnchor.focus(); return; }
      if (!typing && gridActive() && !document.fullscreenElement) {
        // Closing the grid throws away the chosen streams, so a stray Esc only warns.
        ev.preventDefault();
        if (Date.now() - escArmed < 2000) { escArmed = 0; clearGrid(); } else { escArmed = Date.now(); toast('Press Esc again to close the grid'); }
      }
      return;
    }
    if (typing || !gridActive()) return;
    if (/^[1-4]$/.test(ev.key)) {
      if (listenTo(Number(ev.key) - 1)) ev.preventDefault();
    } else if (ev.key === 'f' || ev.key === 'F') {
      ev.preventDefault();
      if (ev.shiftKey) toggleGridFullscreen();
      else if (layoutMode === 'pip') setMain(audioKey);
      else toggleFocus(audioKey);
    } else if ((ev.key === 'h' || ev.key === 'H') && layoutMode === 'pip') {
      ev.preventDefault();
      setPipHidden(!pipHidden);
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
  window.addEventListener('resize', scheduleLayout);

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
    player: (key) => { const t = tiles.get(key); return t ? { kind: t.player.kind, ready: t.player.ready, inFrame: !!t.player.inFrame, cap: t.player.cap, status: t.statusKind, ...t.player.reported } : null; },
  };

  // Opening bigscreen with a stream in the address (a link from elsewhere, or typed) shows that
  // stream as stream 1 of a restored grid; with no stream in the address, the address follows
  // stream 1 so the site's title and badges match the grid.
  if (gridActive()) {
    const k = currentHashKey();
    if (k && resolveUrl(k)) { // (a banned stream shows its Blocked card once the feed arrives)
      if (!list.includes(k)) {
        // Like a normal click on an embed link with the grid up: when full, it replaces stream 1.
        if (list.length >= MAX_STREAMS) { const old = list.shift(); if (focusKey === old) focusKey = null; }
        list.unshift(k);
        audioKey = k; // it's what was asked for, so it's what you hear
      } else if (list[0] !== k) {
        list.splice(list.indexOf(k), 1);
        list.unshift(k);
      }
      persist();
    } else if (!k && list[0] !== CURRENT) {
      history.replaceState(null, '', location.pathname + location.search + '#' + list[0]);
      siteReroute();
    }
  }
  connectFeed();
  render();

  // ======================================================================
  // Inside the players (YouTube, Twitch, Kick embeds on destiny.gg)
  // ======================================================================
  // The same script also runs inside player frames that sit on destiny.gg:
  //  - each gets kickstiny-style controls in place of its own;
  //  - each answer the grid's mute / volume / quality-limit commands and report their state,
  //    which is what makes Kick's sound switch instantly.
  // YouTube enforces Trusted Types, so everything in-frame is built with createElement.
  function embeddedOnDgg() {
    if (window.top === window) return null;
    try {
      const a = location.ancestorOrigins;
      if (a && a.length) return [...a].find((o) => /^https:\/\/(www\.)?destiny\.gg$/.test(o)) || null;
    } catch { /* fall through */ }
    const m = document.referrer.match(/^https:\/\/(www\.)?destiny\.gg(?=[/?#]|$)/);
    return m ? m[0] : null;
  }

  // Talk to the grid on destiny.gg: receive commands, report state.
  function linkToGrid(dgg, onCmd, onInfo = null) {
    let inGrid = false;
    window.addEventListener('message', (ev) => {
      if (ev.source !== window.parent || ev.origin !== dgg) return;
      const d = ev.data;
      if (d && d.dggm === 1 && d.cmd) {
        inGrid = true; // the grid talks to its own players only, never to the site's single player
        onCmd(d.cmd);
      } else if (d && d.dggm === 1 && d.info && onInfo) onInfo(d.info);
    });
    // The grid's 1-4 keys keep working after a click has put the keyboard inside this player.
    window.addEventListener('keydown', (ev) => {
      if (!inGrid || !/^[1-4]$/.test(ev.key) || ev.ctrlKey || ev.metaKey || ev.altKey) return;
      const t = ev.target;
      if (t && (t.isContentEditable || (/^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && t.type !== 'range'))) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      window.parent.postMessage({ dggm: 1, key: ev.key }, dgg);
    }, true);
    // The grid's tabs fade while the mouse rests; tell it when it moves in here.
    let told = 0;
    for (const n of ['mousemove', 'touchstart']) window.addEventListener(n, () => {
      if (!inGrid || Date.now() - told < 1000) return;
      told = Date.now();
      window.parent.postMessage({ dggm: 1, moved: 1 }, dgg);
    }, { capture: true, passive: true });
    let last = '';
    return (state) => {
      const s = JSON.stringify(state);
      if (s === last) return;
      last = s;
      window.parent.postMessage({ dggm: 1, state }, dgg);
    };
  }

  // Pop out: the browser's own picture-in-picture window, which stays above other apps. It has to be
  // asked for by a click inside the player, so the button lives here and not on the grid's bar.
  function poppedOut(video) { return !!video && document.pictureInPictureElement === video; }
  function togglePopOut(video) {
    (poppedOut(video) ? document.exitPictureInPicture() : video.requestPictureInPicture()).catch(() => {});
  }

  // Shared pieces for the in-player controls. Built on demand: in a player frame the script
  // returns early, before any top-level constants further down would be initialised.
  function ksKit() {
    const SVGNS = 'http://www.w3.org/2000/svg';
    const KS_ICONS = {
      play: [['polygon', { points: '6 3 20 12 6 21 6 3' }]],
      pause: [['rect', { x: '14', y: '4', width: '4', height: '16', rx: '1' }], ['rect', { x: '6', y: '4', width: '4', height: '16', rx: '1' }]],
      vol: [['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z' }], ['path', { d: 'M16 9a5 5 0 0 1 0 6' }], ['path', { d: 'M19.364 18.364a9 9 0 0 0 0-12.728' }]],
      vol1: [['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z' }], ['path', { d: 'M16 9a5 5 0 0 1 0 6' }]],
      volX: [['path', { d: 'M11 4.702a.705.705 0 0 0-1.203-.498L6.413 7.587A1.4 1.4 0 0 1 5.416 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.416a1.4 1.4 0 0 1 .997.413l3.383 3.384A.705.705 0 0 0 11 19.298z' }], ['line', { x1: '22', x2: '16', y1: '9', y2: '15' }], ['line', { x1: '16', x2: '22', y1: '9', y2: '15' }]],
      settings: [['path', { d: 'M9.671 4.136a2.34 2.34 0 0 1 4.659 0 2.34 2.34 0 0 0 3.319 1.915 2.34 2.34 0 0 1 2.33 4.033 2.34 2.34 0 0 0 0 3.831 2.34 2.34 0 0 1-2.33 4.033 2.34 2.34 0 0 0-3.319 1.915 2.34 2.34 0 0 1-4.659 0 2.34 2.34 0 0 0-3.32-1.915 2.34 2.34 0 0 1-2.33-4.033 2.34 2.34 0 0 0 0-3.831A2.34 2.34 0 0 1 6.35 6.051a2.34 2.34 0 0 0 3.319-1.915' }], ['circle', { cx: '12', cy: '12', r: '3' }]],
      maximize: [['path', { d: 'M8 3H5a2 2 0 0 0-2 2v3' }], ['path', { d: 'M21 8V5a2 2 0 0 0-2-2h-3' }], ['path', { d: 'M3 16v3a2 2 0 0 0 2 2h3' }], ['path', { d: 'M16 21h3a2 2 0 0 0 2-2v-3' }]],
      minimize: [['path', { d: 'M8 3v3a2 2 0 0 1-2 2H3' }], ['path', { d: 'M21 8h-3a2 2 0 0 1-2-2V3' }], ['path', { d: 'M3 16h3a2 2 0 0 1 2 2v3' }], ['path', { d: 'M16 21v-3a2 2 0 0 1 2-2h3' }]],
      popout: [['path', { d: 'M21 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h6' }], ['path', { d: 'm21 3-9 9' }], ['path', { d: 'M15 3h6v6' }]],
      right: [['path', { d: 'm9 18 6-6-6-6' }]],
      left: [['path', { d: 'm15 18-6-6 6-6' }]],
    };
    const ksSvg = (name, size = 20) => {
      const s = document.createElementNS(SVGNS, 'svg');
      for (const [k, v] of Object.entries({ width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', 'stroke-width': '2.5', 'stroke-linecap': 'round', 'stroke-linejoin': 'round', 'aria-hidden': 'true' })) s.setAttribute(k, String(v));
      for (const [tag, attrs] of KS_ICONS[name]) {
        const e = document.createElementNS(SVGNS, tag);
        for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v);
        s.appendChild(e);
      }
      return s;
    };
    const ksEl = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
    const ksFmt = (s) => {
      s = Math.max(0, Math.floor(s || 0));
      const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
      return (h ? `${h}:${String(m).padStart(2, '0')}` : String(m)) + ':' + String(sec).padStart(2, '0');
    };

    // kickstiny's controls bar, in px (YouTube's page sets a 10px root font size).
    const KS_CSS = `
      html.ks-native .ks { display: none !important; }
      .ks { position: fixed; inset: 0; z-index: 2147483000; color: #edeef0; font: 500 14.08px/20px Inter, system-ui, sans-serif;
        -webkit-font-smoothing: antialiased; user-select: none; }
      .ks *, .ks *::before, .ks *::after { box-sizing: border-box; }
      .ks__surface { position: absolute; inset: 0; }
      .ks--idle .ks__surface { cursor: none; }
      .ks__bar { position: absolute; inset-inline: 16px; bottom: 16px; display: flex; flex-direction: column; gap: 2px;
        background-color: #18191b; border: 1px solid #363a3f; border-radius: 8px; padding: 4px;
        opacity: 1; transition: opacity 200ms cubic-bezier(0.165, 0.84, 0.44, 1); }
      .ks--idle .ks__bar { opacity: 0; pointer-events: none; }
      .ks__row { position: relative; display: flex; align-items: center; justify-content: space-between; gap: 8px; }
      .ks__left, .ks__right { display: flex; align-items: center; gap: 8px; flex: none; }
      .ks__center { flex: 1; min-width: 0; display: flex; align-items: center; justify-content: center; }
      .ks-info { display: flex; align-items: center; gap: 10px; min-width: 0; }
      .ks-info__name { display: flex; align-items: center; gap: 6px; min-width: 0; flex: none; max-width: 100%; font: 700 14.08px/20px "JetBrains Mono", ui-monospace, monospace; }
      .ks-info__name span:last-child, .ks-info__title { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; min-width: 0; }
      .ks-info__dot { flex: none; width: 8px; height: 8px; border-radius: 999px; background: #8c333a; animation: ks-pulse 5s ease-in-out infinite; }
      .ks-info__title { font: 500 13px/20px Inter, system-ui, sans-serif; color: #afb3ba; }
      .ks-info__title:empty { display: none; }
      @keyframes ks-pulse { 0%, 100% { background-color: #8c333a; } 50% { background-color: #e5484d; } }
      .ks-btn { position: relative; display: inline-flex; align-items: center; justify-content: center; flex-shrink: 0;
        height: 40px; aspect-ratio: 1 / 1; padding: 0; border: 0; border-radius: 10px; background: none; color: #edeef0;
        cursor: pointer; transition: all 150ms ease; font: inherit; }
      .ks-btn:hover { background-color: #2e3135; }
      .ks-btn:active { background-color: #272a2d; }
      .ks-btn:focus-visible { outline: 2px solid #edeef0; outline-offset: -2px; }
      .ks-btn[aria-expanded="true"] { background-color: #272a2d; }
      .ks-btn[data-tip]::after { content: attr(data-tip); position: absolute; bottom: calc(100% + 8px); left: 50%; transform: translateX(-50%);
        background: #edeef0; color: #111113; font: 600 12px/18px Inter, system-ui, sans-serif; padding: 4px 8px;
        border-radius: 6px; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 150ms ease; }
      .ks-btn[data-tip]:hover::after { opacity: 1; }
      .ks__right .ks-btn[data-tip]::after { left: auto; right: 0; transform: none; }
      .ks__left .ks-btn[data-tip]::after { left: 0; transform: none; }
      .ks-menu-open .ks-btn[data-tip]::after { display: none; }
      .ks-vol { display: flex; align-items: center; gap: 4px; }
      .ks-vol .ks-slider { opacity: 0; transition: opacity 150ms ease; }
      .ks-vol:hover .ks-slider, .ks-vol:focus-within .ks-slider { opacity: 1; }
      .ks-slider { -webkit-appearance: none; appearance: none; width: 100px; height: 20px; margin: 0; padding: 0; cursor: pointer; --v: 0%; }
      /* The players' own pages style every text box and slider: YouTube's draws a line under them. */
      .ks input.ks-slider, .ks input.ks-slider:hover, .ks input.ks-slider:focus { border: 0 !important; box-shadow: none !important; background: transparent !important; min-height: 0; }
      .ks-slider::-webkit-slider-runnable-track { height: 3px; border-radius: 999px; background: linear-gradient(#edeef0, #edeef0) 0 / var(--v) 100% no-repeat, #777b84; }
      .ks-slider::-webkit-slider-thumb { -webkit-appearance: none; width: 16px; height: 16px; margin-top: calc((3px - 16px) / 2); border-radius: 10px; background: #edeef0; }
      .ks-slider::-moz-range-track { height: 3px; border-radius: 999px; background: #777b84; }
      .ks-slider::-moz-range-progress { height: 3px; border-radius: 999px; background: #edeef0; }
      .ks-slider::-moz-range-thumb { width: 16px; height: 16px; border: 0; border-radius: 10px; background: #edeef0; }
      .ks-slider:focus-visible { outline: 2px solid #edeef0; outline-offset: 2px; border-radius: 4px; }
      .ks__seek { display: flex; align-items: center; gap: 12px; padding: 2px 12px 0; }
      .ks__seek[hidden] { display: none; }
      .ks__seek .ks-slider { flex: 1; width: auto; }
      .ks__time { font: 400 12px/16px "JetBrains Mono", ui-monospace, monospace; color: #afb3ba; white-space: nowrap; min-width: 3ch; }
      .ks__time:empty { display: none; }
      .ks__track { position: relative; flex: 1; min-width: 0; display: flex; }
      .ks__peek { position: absolute; bottom: calc(100% + 2px); transform: translateX(-50%); padding: 2px 6px; border-radius: 6px; background: #edeef0; color: #111113;
        font: 600 12px/16px "JetBrains Mono", ui-monospace, monospace; white-space: nowrap; pointer-events: none; opacity: 0; transition: opacity 150ms ease; }
      .ks__track:hover .ks__peek:not(:empty) { opacity: 1; }
      .ks__peek:empty { padding: 0; }
      .ks-live { display: flex; align-items: center; gap: 6px; padding: 2px 6px; margin-right: -6px; border: 0; border-radius: 6px; background: none; color: #afb3ba; cursor: pointer;
        font: 700 12px/16px "JetBrains Mono", ui-monospace, monospace; }
      .ks-live::before { content: ""; width: 8px; height: 8px; border-radius: 999px; background: #777b84; }
      .ks-live:hover { background: #2e3135; color: #edeef0; }
      .ks-live:focus-visible { outline: 2px solid #edeef0; outline-offset: -2px; }
      .ks-live--now { color: #edeef0; cursor: default; }
      .ks-live--now::before { background: #e5484d; }
      .ks-live[hidden] { display: none; }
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
      /* Narrow players: the title goes under the name, then both go. */
      @media (max-width: 760px) { .ks-info { flex-direction: column; align-items: center; gap: 0; } .ks-info__title { max-width: 100%; font-size: 12px; line-height: 16px; } }
      @media (max-width: 560px) { .ks__time--dur { display: none; } }
      @media (max-width: 360px) { .ks__center { display: none; } }
      @media (max-width: 410px) { .ks-vol .ks-slider { display: none !important; } .ks__bar { inset-inline: 8px; bottom: 8px; } }
      @media (max-width: 300px) { .ks__bar { padding: 2px; } .ks__left, .ks__right { gap: 2px; } .ks-btn { height: 32px; border-radius: 8px; } .ks-btn svg { width: 18px; height: 18px; } }
      @media (max-height: 160px) { .ks__seek { display: none; } }
      /* Tiny players (small grid tiles on a zoomed-in page): keep play, mute and then settings. */
      @media (max-width: 200px) { .ks__time { display: none !important; } .ks__right > :not(:first-child) { display: none; } .ks__bar { inset-inline: 4px; bottom: 4px; } }
      @media (max-width: 140px) { .ks__right { display: none; } }
    `;
    return { ksSvg, ksEl, ksFmt, KS_CSS };
  }


  // Draws kickstiny's controls bar over a player, driven by a small per-player adapter.
  function mountControlsBar(a) {
    const { ksSvg, ksEl, ksFmt, KS_CSS } = ksKit();
    const store = {
      get: (k, d) => { try { const v = localStorage.getItem(`${a.storeKey}.${k}`); return v == null ? d : JSON.parse(v); } catch { return d; } },
      set: (k, v) => { try { localStorage.setItem(`${a.storeKey}.${k}`, JSON.stringify(v)); } catch { /* ignore */ } },
    };
    const st = document.createElement('style');
    st.textContent = KS_CSS + a.css;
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

    const root = ksEl('div', 'ks');
    const surface = ksEl('div', 'ks__surface');
    const bar = ksEl('div', 'ks__bar');
    const seekRow = ksEl('div', 'ks__seek');
    const tCur = ksEl('span', 'ks__time', '0:00');
    const seek = ksEl('input', 'ks-slider');
    Object.assign(seek, { type: 'range', min: '0', max: '1000', step: '1', value: '0' });
    seek.setAttribute('aria-label', 'Seek');
    const tDur = ksEl('span', 'ks__time ks__time--dur', '0:00');
    const track = ksEl('div', 'ks__track');
    const peek = ksEl('span', 'ks__peek', '');
    track.append(seek, peek);
    // Live streams end in LIVE instead of a length; press it to catch up after rewinding.
    const liveBtn = ksEl('button', 'ks-live', 'LIVE');
    liveBtn.type = 'button';
    liveBtn.addEventListener('click', (ev) => { ev.stopPropagation(); goLive(); });
    seekRow.append(tCur, track, tDur, liveBtn);
    const row = ksEl('div', 'ks__row');
    const left = ksEl('div', 'ks__left');
    const center = ksEl('div', 'ks__center');
    const right = ksEl('div', 'ks__right');
    const btn = (name, tip, onClick) => {
      const b = ksEl('button', 'ks-btn');
      b.type = 'button';
      b.appendChild(ksSvg(name));
      b.dataset.tip = tip;
      b.setAttribute('aria-label', tip);
      b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(ev); });
      return b;
    };
    const setBtn = (b, name, tip) => { b.replaceChildren(ksSvg(name)); b.dataset.tip = tip; b.setAttribute('aria-label', tip); };

    const playBtn = btn('pause', 'Pause (Space)', () => togglePlay());
    const vol = ksEl('div', 'ks-vol');
    const muteBtn = btn('vol', 'Mute (M)', () => toggleMute());
    const volSlider = ksEl('input', 'ks-slider');
    Object.assign(volSlider, { type: 'range', min: '0', max: '100', step: '1' });
    volSlider.setAttribute('aria-label', 'Volume');
    vol.append(muteBtn, volSlider);
    left.append(playBtn, vol);
    const info = ksEl('span', 'ks-info');
    const name = ksEl('span', 'ks-info__name');
    const dot = ksEl('span', 'ks-info__dot');
    const nameText = ksEl('span', '', '');
    name.append(dot, nameText);
    const titleText = ksEl('span', 'ks-info__title', '');
    info.append(name, titleText);
    center.append(info);
    const settingsWrap = ksEl('div', '');
    settingsWrap.style.position = 'relative';
    const settingsBtn = btn('settings', 'Settings', () => toggleMenu());
    settingsBtn.setAttribute('aria-haspopup', 'menu');
    settingsBtn.setAttribute('aria-expanded', 'false');
    const menu = ksEl('div', 'ks-menu');
    menu.setAttribute('role', 'menu');
    menu.hidden = true;
    settingsWrap.append(menu, settingsBtn);
    const fsBtn = btn('maximize', 'Fullscreen (F)', () => toggleFullscreen());
    const popBtn = btn('popout', 'Pop out', () => { togglePopOut(a.video); show(); });
    popBtn.hidden = !document.pictureInPictureEnabled || !a.video.requestPictureInPicture;
    popBtn.style.display = popBtn.hidden ? 'none' : '';
    right.append(settingsWrap, popBtn, fsBtn);
    row.append(left, center, right);
    bar.append(seekRow, row);
    root.append(surface, bar);
    document.body.appendChild(root);

    const paint = (slider, pct) => slider.style.setProperty('--v', `${pct}%`);
    function togglePlay() { a.isPlaying() ? a.pause() : a.play(); show(); setTimeout(sync, 50); }
    function toggleMute() {
      if (a.isMuted()) { a.unmute(); if (!a.getVolume()) a.setVolume(50); } else a.mute();
      show(); setTimeout(sync, 50);
    }
    function toggleFullscreen() {
      if (document.fullscreenElement) document.exitFullscreen().catch(() => {});
      else document.documentElement.requestFullscreen().catch(() => {});
      show();
    }
    volSlider.addEventListener('input', () => {
      const v = Number(volSlider.value);
      a.setVolume(v);
      if (v > 0 && a.isMuted()) a.unmute();
      if (v === 0) a.mute();
      paint(volSlider, v);
      show();
    });
    volSlider.addEventListener('wheel', (ev) => {
      ev.preventDefault();
      const v = Math.max(0, Math.min(100, (a.isMuted() ? 0 : a.getVolume()) + (ev.deltaY < 0 ? 5 : -5)));
      a.setVolume(v); if (v > 0) a.unmute(); else a.mute();
      sync();
    }, { passive: false });
    // Seeking. a.range() is { start, end, cur, live, atLive } in seconds, or null when the stream can't
    // be moved in. A live stream counts back from now ("-1:30").
    let hold = null; // where we just jumped to, shown until the player gets there
    const at = (r) => r.start + (Number(seek.value) / 1000) * (r.end - r.start);
    const label = (r, t) => (r.live ? (r.end - t < 3 ? 'LIVE' : `-${ksFmt(r.end - t)}`) : ksFmt(t));
    function seekTo(t) {
      const r = a.range();
      if (!r) return;
      if (r.live && r.end - t < 5) { goLive(); return; }
      t = Math.max(r.start, Math.min(r.end, t));
      hold = { t, until: Date.now() + 8000 };
      a.seek(t);
      show(); sync();
    }
    function goLive() {
      hold = null;
      const r = a.range();
      if (r && r.live && !r.atLive) a.goLive();
      if (!a.isPlaying()) a.play();
      show(); setTimeout(sync, 50);
    }
    // (Kick's recording ends a little before live, so the first step back from live is longer.)
    const nudge = (d) => { const r = a.range(); if (r && !(r.live && r.atLive && d > 0)) seekTo(r.live && r.atLive && !hold ? r.end - Math.max(-d, r.step || 5) : (hold ? hold.t : r.cur) + d); show(); };
    seek.addEventListener('input', () => { const r = a.range(); if (!r) return; seeking = true; tCur.textContent = label(r, at(r)); paint(seek, Number(seek.value) / 10); });
    seek.addEventListener('change', () => { const r = a.range(); seeking = false; if (r) seekTo(at(r)); });
    track.addEventListener('mousemove', (ev) => {
      const r = a.range();
      const b = seek.getBoundingClientRect();
      if (!r || !b.width) return;
      // The knob is 16px wide, so its centre runs from 8px in to 8px before the end.
      const f = Math.max(0, Math.min(1, (ev.clientX - b.left - 8) / (b.width - 16)));
      peek.textContent = label(r, r.start + f * (r.end - r.start));
      peek.style.left = `${8 + f * (b.width - 16)}px`;
    });

    // settings menu (kickstiny MainMenu / QualityMenu)
    let page = 'main';
    function item(label, value, onClick, opts = {}) {
      const b = ksEl('button', 'ks-item' + (opts.active ? ' ks-item--active' : ''));
      b.type = 'button';
      b.setAttribute('role', opts.role || 'menuitem');
      b.append(ksEl('span', '', label));
      if (opts.switchOn != null) {
        b.setAttribute('aria-checked', String(opts.switchOn));
        b.append(ksEl('span', 'ks-switch'));
      } else if (value != null) {
        const v = ksEl('span', 'ks-item__value', value);
        if (opts.nav) v.appendChild(ksSvg('right', 16));
        b.append(v);
      }
      b.addEventListener('click', (ev) => { ev.stopPropagation(); onClick(); });
      return b;
    }
    function header(label) {
      const h = ksEl('button', 'ks-menu__header');
      h.type = 'button';
      h.append(ksSvg('left', 16), ksEl('span', '', label));
      h.addEventListener('click', (ev) => { ev.stopPropagation(); page = 'main'; drawMenu(); });
      return h;
    }
    const qualityLabel = () => {
      if (quality === 'auto') { const now = a.currentQualityLabel(); return `Auto${now ? ` (${now})` : ''}`; }
      return (a.qualities().find((q) => q.value === quality) || {}).label || quality;
    };
    function drawMenu() {
      const kids = [];
      if (page === 'main') {
        if (a.qualities().length) kids.push(item('Quality', qualityLabel(), () => { page = 'quality'; drawMenu(); }, { nav: true }));
        if (!a.isLive() && a.rates().length) kids.push(item('Speed', `${a.rate()}x`, () => { page = 'speed'; drawMenu(); }, { nav: true }));
        const cc = a.captions();
        if (cc) kids.push(item('Captions', null, () => { cc.toggle(); setTimeout(drawMenu, 100); }, { role: 'menuitemcheckbox', switchOn: cc.on }));
        kids.push(item('Pause on Click', null, () => { clickToPause = !clickToPause; store.set('clickToPause', clickToPause); drawMenu(); }, { role: 'menuitemcheckbox', switchOn: clickToPause }));
        kids.push(item(a.siteLabel, null, () => { toggleMenu(false); a.openSite(); a.pause(); }));
      } else if (page === 'quality') {
        kids.push(header('Quality'), ksEl('div', 'ks-menu__sep'));
        for (const q of [...a.qualities(), { value: 'auto', label: 'Auto' }]) {
          kids.push(item(q.label, null, () => { quality = q.value; store.set('quality', q.value); a.setQuality(q.value); page = 'main'; drawMenu(); }, { role: 'menuitemradio', active: quality === q.value }));
        }
      } else if (page === 'speed') {
        kids.push(header('Speed'), ksEl('div', 'ks-menu__sep'));
        for (const r of a.rates()) kids.push(item(r === 1 ? 'Normal' : `${r}x`, null, () => { a.setRate(r); page = 'main'; drawMenu(); }, { role: 'menuitemradio', active: a.rate() === r }));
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

    // visibility (kickstiny useControlsVisibility: hide after 3s without movement)
    function setIdle(idle) {
      root.classList.toggle('ks--idle', idle);
      document.documentElement.classList.toggle('ks-shown', !idle);
      const b = bar.getBoundingClientRect();
      document.documentElement.style.setProperty('--ks-lift', `${Math.round(innerHeight - b.top + 8)}px`);
    }
    function show() {
      setIdle(false);
      clearTimeout(idleTimer);
      idleTimer = setTimeout(() => { if (!hovering && menu.hidden && a.isPlaying()) setIdle(true); }, 3000);
    }
    root.addEventListener('mousemove', show);
    root.addEventListener('touchstart', show, { passive: true });
    bar.addEventListener('mouseenter', () => { hovering = true; show(); });
    bar.addEventListener('mouseleave', () => { hovering = false; show(); });
    document.addEventListener('mouseleave', () => { if (a.isPlaying() && menu.hidden) { clearTimeout(idleTimer); setIdle(true); } });
    surface.addEventListener('click', () => {
      if (!menu.hidden) { toggleMenu(false); return; }
      if (clickToPause) togglePlay(); else show();
    });
    surface.addEventListener('dblclick', () => toggleFullscreen());
    document.addEventListener('click', (ev) => { if (!menu.hidden && !menu.contains(ev.target) && ev.target !== settingsBtn) toggleMenu(false); });
    // Keyboard (kickstiny: Space, M, F). Captured first so the player's own handlers don't also fire.
    window.addEventListener('keydown', (ev) => {
      if (ev.ctrlKey || ev.metaKey || ev.altKey || document.documentElement.classList.contains('ks-native')) return;
      const t = ev.target;
      if (t && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) && t.type !== 'range') return;
      const k = ev.key.toLowerCase();
      const handled = { ' ': togglePlay, k: togglePlay, m: toggleMute, f: toggleFullscreen,
        escape: () => (!menu.hidden ? toggleMenu(false) : null),
        arrowleft: () => nudge(-5), arrowright: () => nudge(5),
      }[k];
      if (!handled) return;
      ev.preventDefault();
      ev.stopImmediatePropagation();
      handled();
    }, true);

    let lastTitle = '';
    function sync() {
      const p = a.isPlaying();
      if (playBtn.dataset.state !== String(p)) { playBtn.dataset.state = String(p); setBtn(playBtn, p ? 'pause' : 'play', p ? 'Pause (Space)' : 'Play (Space)'); }
      const muted = a.isMuted();
      const v = muted ? 0 : a.getVolume();
      const icon = muted || v === 0 ? 'volX' : v < 50 ? 'vol1' : 'vol';
      if (muteBtn.dataset.icon !== icon) { muteBtn.dataset.icon = icon; setBtn(muteBtn, icon, muted ? 'Unmute (M)' : 'Mute (M)'); }
      if (document.activeElement !== volSlider) { volSlider.value = String(v); paint(volSlider, v); }
      const fs = !!document.fullscreenElement;
      if (fsBtn.dataset.fs !== String(fs)) { fsBtn.dataset.fs = String(fs); setBtn(fsBtn, fs ? 'minimize' : 'maximize', fs ? 'Exit fullscreen (F)' : 'Fullscreen (F)'); }
      const live = a.isLive();
      const author = a.author();
      const title = `${author}|${a.title()}|${live}`;
      if (title !== lastTitle) {
        lastTitle = title;
        nameText.textContent = author;
        titleText.textContent = a.title();
        info.title = [author, a.title()].filter(Boolean).join(' · ');
        dot.style.display = live ? '' : 'none';
      }
      const r = a.range();
      seekRow.hidden = !r;
      if (r && !seeking) {
        if (hold && (Math.abs(r.cur - hold.t) < 3 || Date.now() > hold.until)) hold = null;
        const cur = hold ? hold.t : r.cur;
        const now = r.live && r.atLive && !hold;
        // At live: how far back you can go. (The width is kept, so the slider doesn't move under the mouse.)
        tCur.textContent = now ? ksFmt(r.end - r.start) : label(r, cur);
        if (r.live) tCur.style.minWidth = `${ksFmt(r.end - r.start).length + 1}ch`;
        tDur.textContent = r.live ? '' : ksFmt(r.end);
        liveBtn.hidden = !r.live;
        liveBtn.classList.toggle('ks-live--now', now);
        liveBtn.title = now ? '' : 'Go to live';
        const pct = now ? 100 : Math.max(0, Math.min(100, ((cur - r.start) / (r.end - r.start)) * 100));
        seek.value = String(Math.round(pct * 10));
        paint(seek, pct);
      }
      // Ads, gates and error screens need the player's own UI (skip buttons, prompts).
      document.documentElement.classList.toggle('ks-native', a.native());
      if (!p && root.classList.contains('ks--idle')) setIdle(false);
    }
    for (const ev of ['play', 'pause', 'volumechange', 'durationchange', 'loadedmetadata', 'seeked']) a.video.addEventListener(ev, sync);
    document.addEventListener('fullscreenchange', sync);
    setInterval(sync, 500);
    if (quality !== 'auto') setTimeout(() => { try { a.setQuality(quality); } catch { /* ignore */ } }, 1500);
    sync();
    show();
    window.dggKs = { root, sync, userQuality: () => quality }; // for tests
    return { userQuality: () => quality, setQuality: () => a.setQuality(quality) };
  }

  // ----- YouTube -----
  function youtubeControls() {
    const dgg = embeddedOnDgg();
    if (!dgg) return;
    const QUALITY = { hd2160: '2160p', hd1440: '1440p', hd1080: '1080p', hd720: '720p', large: '480p', medium: '360p', small: '240p', tiny: '144p' };
    const start = () => {
      const mp = document.getElementById('movie_player');
      const video = mp && mp.querySelector('video');
      if (!mp || !video || typeof mp.getVideoData !== 'function' || !document.body) { setTimeout(start, 250); return; }
      const data = () => mp.getVideoData() || {};
      const isLive = () => { const d = data(); return !!(d.isLive || d.isWindowedLive) || video.duration === Infinity; };
      const bar = mountControlsBar({
        storeKey: 'dggYt', video, siteLabel: 'Watch on YouTube',
        css: `
          html:not(.ks-native) #player-control-overlay, html:not(.ks-native) #player-controls,
          html:not(.ks-native) #bottom-sheet-wrapper, html:not(.ks-native) .ytp-unmute,
          html:not(.ks-native) .ytp-player-content { display: none !important; }
          .ytp-caption-window-container { transition: transform 200ms cubic-bezier(0.165, 0.84, 0.44, 1); }
          html.ks-shown:not(.ks-native) .ytp-caption-window-container { transform: translateY(calc(-1 * var(--ks-lift, 0px))); }`,
        isPlaying: () => mp.getPlayerState() === 1 || (!video.paused && !video.ended),
        play: () => mp.playVideo(), pause: () => mp.pauseVideo(),
        isMuted: () => mp.isMuted(), mute: () => mp.mute(), unmute: () => mp.unMute(),
        getVolume: () => mp.getVolume(), setVolume: (v) => mp.setVolume(v),
        isLive, author: () => data().author || 'YouTube', title: () => data().title || '',
        range: () => {
          if (!isLive()) { const end = mp.getDuration(); return end ? { start: 0, end, cur: mp.getCurrentTime() || 0 } : null; }
          // Live: as far back as the channel allows (YouTube's "DVR", up to 12 hours).
          const p = typeof mp.getProgressState === 'function' ? mp.getProgressState() : null;
          if (!p || p.allowSeeking === false || !(p.seekableEnd - p.seekableStart > 30)) return null;
          return { start: p.seekableStart, end: p.seekableEnd, cur: p.current, live: true, atLive: !!p.isAtLiveHead || p.seekableEnd - p.current < 5 };
        },
        seek: (t) => mp.seekTo(t, true),
        goLive: () => { if (typeof mp.seekToLiveHead === 'function') mp.seekToLiveHead(); else mp.seekTo(mp.getProgressState().seekableEnd, true); },
        qualities: () => (mp.getAvailableQualityLevels() || []).filter((q) => QUALITY[q]).map((q) => ({ value: q, label: QUALITY[q] })),
        currentQualityLabel: () => QUALITY[mp.getPlaybackQuality && mp.getPlaybackQuality()] || '',
        setQuality: (q) => mp.setPlaybackQualityRange(q, q),
        rates: () => mp.getAvailablePlaybackRates() || [], rate: () => mp.getPlaybackRate(), setRate: (r) => mp.setPlaybackRate(r),
        captions: () => {
          let tracks = [];
          try { tracks = mp.getOption('captions', 'tracklist') || []; } catch { /* none */ }
          return tracks.length && typeof mp.toggleSubtitles === 'function' ? { on: !!(mp.isSubtitlesOn && mp.isSubtitlesOn()), toggle: () => mp.toggleSubtitles() } : null;
        },
        openSite: () => {
          const id = data().video_id;
          const t = Math.floor(mp.getCurrentTime() || 0);
          if (id) window.open(`https://www.youtube.com/watch?v=${encodeURIComponent(id)}${t > 5 && !isLive() ? `&t=${t}s` : ''}`, '_blank', 'noopener');
        },
        native: () => mp.classList.contains('ad-showing') || mp.classList.contains('ad-interrupting') || !!data().errorCode,
      });
      // Grid: a small tile asks for at most 480p (only while the viewer's own choice is Auto).
      let cap = 'none';
      const report = linkToGrid(dgg, (cmd) => {
        if (!cmd.cap || bar.userQuality() !== 'auto') return;
        cap = cmd.cap;
        mp.setPlaybackQualityRange(cap === 'low' ? 'large' : 'auto', cap === 'low' ? 'large' : 'auto');
      });
      setInterval(() => report({ platform: 'youtube', quality: QUALITY[mp.getPlaybackQuality()] || mp.getPlaybackQuality(), capped: cap === 'low', popped: poppedOut(video) }), 1000);
    };
    start();
  }

  // ----- Kick and Twitch (both use Amazon IVS) -----
  // Like kickstiny, find the IVS player object through React's internals.
  function findIvsCore() {
    const want = ['setQuality', 'setAutoQualityMode', 'setVolume', 'setMuted', 'getQualities'];
    const ok = (v) => { if (!v || typeof v !== 'object') return null; const t = v.core && typeof v.core === 'object' ? v.core : v; return want.every((n) => typeof t[n] === 'function') ? t : null; };
    const v = document.querySelector('video');
    const starts = [v, ...document.querySelectorAll('[data-a-target="video-ref"], .video-player, [class*="player"]')].filter(Boolean).slice(0, 40);
    for (const node of starts) {
      let fib = null;
      for (const k in node) if (k.startsWith('__reactFiber$')) { fib = node[k]; break; }
      let n = 0;
      while (fib && n++ < 300) {
        if (fib.tag === 0 || fib.tag === 1) {
          let h = fib.memoizedState;
          while (h) { const ms = h.memoizedState; const c = ok(ms && typeof ms === 'object' && 'current' in ms ? ms.current : null); if (c) return c; h = h.next; }
        }
        const props = fib.memoizedProps;
        if (props && typeof props === 'object') for (const k of Object.keys(props)) { const c = ok(props[k]); if (c) return c; }
        fib = fib.return;
      }
    }
    return null;
  }

  // What Kick's own page knows, read from its React components: the channel and stream, and the
  // address of the recording Kick makes while a stream is live.
  function kickPageData() {
    const v = document.querySelector('video');
    const k = v && Object.keys(v).find((x) => x.startsWith('__reactFiber$'));
    const out = { channel: null, recording: '' };
    for (let f = k && v[k], n = 0; f && n < 300; f = f.return, n++) {
      if (!out.channel && f.memoizedProps && f.memoizedProps.channelData) out.channel = f.memoizedProps.channelData;
      if (f.tag !== 0) continue;
      for (let h = f.memoizedState; h && typeof h === 'object' && !out.recording; h = h.next) {
        const m = Array.isArray(h.memoizedState) ? h.memoizedState[0] : null; // useMemo keeps [value, deps]
        if (m && typeof m === 'object' && m.dvr && typeof m.dvr.playbackUrl === 'string') out.recording = m.dvr.playbackUrl;
      }
    }
    return out;
  }

  // Rewinding a live Kick stream. The live feed itself only holds a few seconds, so to go back we have
  // Kick's player load the recording Kick keeps while streaming, and the live feed again to catch up.
  // The recording grows every half a minute, ends a little behind live, and is fixed once loaded, so
  // it's loaded again when playback nears its end.
  function kickRewind(core, video, onSwitch) {
    const STEP = 90; // seconds; any closer to live and there isn't always enough recording to play
    const MARGIN = 8; // never play right to its end: Kick would then show its offline page
    const page = kickPageData();
    const stream = (page.channel && page.channel.livestream) || {};
    const began = Date.parse(`${String(stream.start_time || '').replace(' ', 'T')}Z`) / 1000;
    const now = () => Date.now() / 1000;
    let master = '';
    let list = ''; // one quality's list of files, for how long the recording has become
    let head = null; // { t, at }: where live was, and when
    let rec = null; // the loaded recording: { len, at (when loaded) }
    let behind = false; // playing the recording rather than live
    let pending = null; // { t } while a recording loads
    let turn = 0;
    // Kick's address for the recording expires after an hour; the files it lists don't.
    if (page.recording && began) {
      fetch(page.recording).then((r) => (r.ok ? r.text() : '')).then((m) => {
        const first = m.split('\n').find((l) => /^https:\/\/.+\/[^/]+\/playlist\.m3u8/.test(l));
        list = first || '';
        if (first) master = first.replace(/\/[^/]+\/playlist\.m3u8.*$/, '/master.m3u8');
      }).catch(() => {});
    }
    const edge = () => (head ? head.t + now() - head.at : now() - began);
    function load(t, more = false) {
      const mine = ++turn;
      const back = edge() - t;
      const old = rec;
      const playing = more || !core.isPaused();
      const behindBefore = behind;
      let since = 0;
      behind = true;
      pending = { t };
      const stop = () => { core.removeEventListener('PlayerStateChanged', ready); clearTimeout(timer); };
      const ready = (state) => {
        if (mine !== turn) { stop(); return; }
        if (state !== 'Ready') return;
        const len = core.getDuration();
        // The new length arrives a moment later; until then this is still the last one.
        since = since || Date.now();
        const stale = behindBefore && old && len === old.len && Date.now() - since < 1500;
        if (!(len > 0 && len < Infinity) || stale) { setTimeout(ready, 50, state); return; }
        stop();
        if (more && old && len < old.len + 5) { live(); return; }
        const e = edge();
        if (!(e > len && e < len + 90)) head = { t: len + 30, at: now() }; // breaks in the stream, or a wrong clock
        rec = { len, grown: 0 };
        const to = more ? t : Math.max(0, Math.min(len - MARGIN - 30, edge() - back));
        pending = null;
        core.seekTo(to);
        if (playing) core.play();
        onSwitch();
      };
      const timer = setTimeout(() => { if (mine === turn) { stop(); live(); } }, 12000);
      core.addEventListener('PlayerStateChanged', ready);
      core.load(master);
    }
    function live() {
      const mine = ++turn;
      behind = false;
      pending = null;
      // (The live address Kick's page started with only works for ten minutes.)
      fetch(`https://kick.com/api/v2/channels/${encodeURIComponent(page.channel.slug)}/playback-url`, { credentials: 'omit' })
        .then((r) => r.json()).then((j) => {
          if (mine !== turn) return;
          core.load(j.data);
          core.play();
          onSwitch();
        }).catch(() => { if (mine === turn) location.reload(); });
    }
    function check() {
      if (!behind || pending || !rec) return;
      const left = rec.len - core.getPosition();
      if (left < 30 && now() - checked > 4) {
        checked = now();
        const r = rec;
        fetch(list, { cache: 'no-store' }).then((x) => x.text())
          .then((x) => { r.grown = Number((x.match(/TOTAL-SECS:([\d.]+)/) || [])[1]) - r.len || 0; }).catch(() => {});
      }
      if (left > MARGIN) return;
      if (rec.grown > 5) load(core.getPosition(), true); else live(); // it stopped growing: the stream is over
    }
    let checked = 0;
    // Not only on a timer: browsers slow those down in background tabs.
    video.addEventListener('timeupdate', check);
    return {
      page,
      range: () => {
        const end = master ? edge() : 0;
        if (end < STEP * 2) return null;
        return { start: 0, end, cur: pending ? pending.t : behind ? core.getPosition() : end, live: true, atLive: !behind, step: STEP };
      },
      seek: (t) => { if (behind && !pending && t < rec.len - MARGIN) core.seekTo(t); else load(Math.min(t, edge() - STEP)); },
      live,
    };
  }

  function ivsPlayerControls(platform) {
    const dgg = embeddedOnDgg();
    if (!dgg) return;
    const started = Date.now();
    const start = () => {
      const core = findIvsCore();
      const video = (core && core.getHTMLVideoElement && core.getHTMLVideoElement()) || document.querySelector('video');
      if (!core || !video || !document.body) { if (Date.now() - started < 60000) setTimeout(start, 400); return; }
      const params = new URLSearchParams(location.search);
      const qualities = () => (core.getQualities() || []).slice().sort((x, y) => (y.height || 0) - (x.height || 0));
      const twitch = platform === 'twitch';
      const vod = twitch ? params.get('video') : null;
      const channel = twitch ? params.get('channel') : decodeURIComponent(location.pathname.split('/')[1] || '');
      let info = {}; // name and title, from the grid page's live feed
      const rewind = twitch ? null : kickRewind(core, video, () => { if (bar.userQuality() === 'auto') applyCap(); else bar.setQuality(); });
      const kick = (!twitch && rewind.page.channel) || {};
      const bar = mountControlsBar({
        video, title: () => info.title || (kick.livestream && kick.livestream.session_title) || '',
        isPlaying: () => !core.isPaused(), play: () => core.play(), pause: () => core.pause(),
        isMuted: () => core.isMuted(), mute: () => core.setMuted(true), unmute: () => core.setMuted(false),
        getVolume: () => Math.round(core.getVolume() * 100), setVolume: (v) => core.setVolume(v / 100),
        isLive: () => !vod,
        range: () => {
          if (vod) { const end = core.getDuration(); return end > 0 && end < Infinity ? { start: 0, end, cur: core.getPosition() } : null; }
          return rewind && rewind.range();
        },
        seek: (t) => (rewind ? rewind.seek(t) : core.seekTo(t)),
        goLive: () => rewind && rewind.live(),
        qualities: () => qualities().map((q) => ({ value: q.group || q.name, label: q.name })),
        currentQualityLabel: () => (core.getQuality() || {}).name || '',
        setQuality: (v) => {
          if (v === 'auto') { core.setAutoQualityMode(true); return; }
          const q = qualities().find((x) => (x.group || x.name) === v);
          if (q) { core.setAutoQualityMode(false); core.setQuality(q); }
        },
        rates: () => (vod ? [0.5, 0.75, 1, 1.25, 1.5, 2] : []), rate: () => core.getPlaybackRate(), setRate: (r) => core.setPlaybackRate(r),
        captions: () => null,
        ...(twitch ? {
          storeKey: 'dggTw', siteLabel: 'Watch on Twitch',
          // Twitch draws everything over the video in .video-player__overlay: hide it, except its
          // offline panel (shown with native mode anyway).
          css: `html:not(.ks-native) .video-player__overlay > *:not(.offline-embeds) { display: none !important; }`,
          author: () => info.name || (core.getLoadedChannelLogin && core.getLoadedChannelLogin()) || channel || 'Twitch',
          openSite: () => window.open(vod ? `https://www.twitch.tv/videos/${encodeURIComponent(vod.replace(/^v/, ''))}` : `https://www.twitch.tv/${encodeURIComponent(channel || '')}`, '_blank', 'noopener'),
          // ads, the offline panel and content-warning gates keep Twitch's own UI
          native: () => !!document.querySelector('[data-a-target="video-ad-label"], [data-a-target="video-ad-countdown"], .offline-embeds, [data-a-target*="content-classification"], [data-a-target*="mature"]'),
        } : {
          storeKey: 'dggKick', siteLabel: 'Watch on Kick',
          css: `html:not(.ks-native) .z-controls { display: none !important; }`,
          author: () => info.name || (kick.user && kick.user.username) || channel || 'Kick',
          openSite: () => window.open(`https://kick.com/${encodeURIComponent(channel)}`, '_blank', 'noopener'),
          native: () => !video.isConnected, // Kick's own offline page
        }),
      });
      // Grid commands: mute, volume, and a 480p limit for small tiles (only while quality is Auto).
      let cap = 'none';
      const applyCap = () => {
        if (!core.setAutoMaxQuality || !core.isAutoQualityMode() || bar.userQuality() !== 'auto') return;
        const qs = qualities();
        if (!qs.length) return;
        const max = cap === 'low' ? qs.find((q) => q.height && q.height <= 480) || qs[qs.length - 1] : qs[0];
        core.setAutoMaxQuality(max);
        // The automatic mode only honours a new maximum at its next switch, which can take a long
        // time on a good connection; step down now, then hand control back to auto (still capped).
        const now = core.getQuality() || {};
        if (cap === 'low' && (now.height || 0) > (max.height || 0)) {
          core.setQuality(max);
          core.setAutoQualityMode(true);
          core.setAutoMaxQuality(max);
        }
      };
      const report = linkToGrid(dgg, (cmd) => {
        if ('muted' in cmd) core.setMuted(!!cmd.muted);
        if ('volume' in cmd) core.setVolume(Math.max(0, Math.min(1, cmd.volume / 100)));
        if (cmd.cap) { cap = cmd.cap; applyCap(); }
      }, (i) => { info = i; });
      let lastCount = 0;
      setInterval(() => {
        const qs = qualities();
        if (qs.length !== lastCount) { lastCount = qs.length; applyCap(); } // qualities appear once playback starts
        const q = core.getQuality() || {};
        report({ platform, muted: core.isMuted(), volume: Math.round(core.getVolume() * 100), quality: q.name || '', height: q.height || 0, capped: cap === 'low' && qs.length > 0, popped: poppedOut(core.getHTMLVideoElement ? core.getHTMLVideoElement() : video) });
      }, 500);
    };
    start();
  }
})();
