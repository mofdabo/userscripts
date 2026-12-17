# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Viewers of destiny.gg/bigscreen who want to watch embeds side by side with Destiny's stream (or with each other), and who install the script themselves. The script is shared publicly for the DGG community, not built as a personal-only tool.

## Product Purpose

DGG Bigscreen Multi-Stream turns bigscreen's single embedded player into a grid of up to four streams, and gives YouTube embeds on destiny.gg kickstiny-style controls in place of YouTube's own. Success is a viewer adding streams from chat or the Add Stream box, choosing which one they hear, and never noticing the seams between the script and the site.

## Positioning

It lives inside bigscreen rather than beside it: it reuses DGG's own live feed (what chat is watching, Destiny's live platforms, banned embeds), the site's routing and title, its button classes, and DGG's design system (libstiny, as used by kickstiny), so it reads as part of destiny.gg rather than a bolted-on overlay.

## Operating Context

- Distributed as a Tampermonkey/Violentmonkey userscript (`dgg-multistream.user.js`); runs on `destiny.gg/bigscreen*` and inside `youtube.com/embed/*` frames embedded on destiny.gg.
- Used during live viewing: streams are added by Shift+clicking embed links in chat, or from the Add Stream popover's suggestions.
- Works alongside the site's own features: chat, Cinema Mode (theater), Close Embed, embed links in chat, and the site's normal and narrow layouts.
- Verified by an end-to-end suite against the live site in Microsoft Edge (`npm test`, `tests/e2e.mjs`).

## Capabilities and Constraints

- Grid of up to 4 streams (Twitch live/VOD/clip, YouTube, Kick live/VOD, Rumble, Vimeo, Facebook, AngelThump, Linkers (linkers.ooo), matching bigscreen's own platforms); one stream has sound at a time.
- Players are other sites' cross-origin iframes. YouTube and Twitch accept mute/volume commands; Kick and others can only be muted by reloading with a URL flag.
- Userscript only: no server, no accounts, no data beyond `localStorage` and the public `wss://live.destiny.gg` feed.
- Must never break the site's own behaviour (its routing, title, player rebuilds, theater sizing, banned-embed rules); the grid lives in a shadow root for this reason.
- Respects bigscreen's banned-embed list: banned streams are refused or shown blocked, never played.
- YouTube embeds enforce Trusted Types; in-frame code must build DOM without `innerHTML`.
- Unofficial: not affiliated with or endorsed by destiny.gg.

## Brand Commitments

- Must match destiny.gg's own UI and kickstiny's player controls (https://github.com/destinygg/kickstiny): DGG's libstiny design tokens, the site's own button classes, and kickstiny's controls-bar patterns. The user made this binding.

## Evidence on Hand

- Working userscript: `dgg-multistream.user.js`.
- End-to-end test suite: `tests/e2e.mjs`.
- Install and usage notes: `README.md`.
- No users, reviews, screenshots for publication, or community feedback yet; future work must not invent them.

## Product Principles

1. Native first: if destiny.gg or kickstiny already has a pattern, token or behaviour, use it rather than inventing one.
2. Never fight the site: the site's own features keep working exactly as before, with or without a grid.
3. Stay out of the players' way: our controls never cover a player's own controls or content where avoidable.
4. One stream speaks: sound is always explicit, switchable, and never doubled.
5. Explain by doing: controls say what they do (labels, tooltips) instead of relying on hint text.
