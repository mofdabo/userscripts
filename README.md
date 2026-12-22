# DGG Bigscreen Multi-Stream

A userscript for [destiny.gg/bigscreen](https://www.destiny.gg/bigscreen) that lets you watch up to four streams at once, and gives YouTube and Twitch embeds on destiny.gg kickstiny-style controls.

It is built to feel like part of the site: it uses destiny.gg's own buttons, DGG's design system (libstiny) and the controls-bar design from [kickstiny](https://github.com/destinygg/kickstiny), and it reads the same live feed the bigscreen page does. Unofficial; not affiliated with destiny.gg.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) (or Violentmonkey).
   - Chrome/Edge: also turn on **Developer Mode** on the extensions page and Tampermonkey's **Allow User Scripts** setting.
2. Open the [userscripts site](https://mofdabo.github.io/userscripts/) and click **Install**, then confirm in the tab Tampermonkey opens. Installed this way, it updates itself.
   - Or by hand: Tampermonkey dashboard → **+** (Create a new script) → replace everything with the contents of `dgg-multistream.user.js` → **Ctrl+S**. A copy pasted in by hand doesn't update itself.
3. Reload `destiny.gg/bigscreen`.

The script runs on `destiny.gg/bigscreen` and inside the YouTube, Twitch and Kick players that sit on destiny.gg. It does nothing anywhere else, including those players on other sites.

## Watching several streams

- **Shift+click** any embed link in chat (or in the chat header's list of what people are watching) to add it next to the current stream. A plain click still switches the player as usual.
- The buttons sit in a row under the stream title at every window size (in portrait or narrow windows the site would otherwise stack them beside the title).
- A stream can only be in the grid once, however its name is capitalised, including the stream that was already on screen when Destiny is live or hosting someone.
- **Add Stream** (in that row, after the site's own buttons) opens a box where you can:
  - paste a Twitch, Kick, YouTube, Rumble, Vimeo or Linkers (`linkers.ooo/user/<name>`) link, or type `twitch/xqc`, `kick/destiny`, `youtube/VIDEO_ID`, `linkers/<name>` (for Rumble, use the video's Embed link from its Share menu: the page link's ID isn't the player's);
  - pick from **Destiny is live** and **Chat is watching**, with thumbnails, titles and watcher counts.
  - Arrow keys move between the field and the suggestions; Esc or ✕ closes the box.
  - The `2/4` count shows how full the grid is. Problems (bad link, duplicate, full grid, a stream banned on bigscreen) are explained in the box.
- **Picture in Picture** switches layout: stream 1 fills the player and the others float as small windows up its right side. Click again for the grid.
- **Exit Grid** goes back to one stream: the enlarged one, or the one you were listening to. **Undo** on the message that appears brings the grid back.
- Opening bigscreen from a stream link (for example `destiny.gg/bigscreen#kick/destiny`) while you have a saved grid puts that stream in slot 1 with the sound on; if the grid is full it replaces stream 1. With nothing to pair a stream with (Destiny offline and no stream picked), Add Stream or Shift+click just plays it in the site's normal player.
- Grid layouts: two side by side, three as one big plus two stacked, four as a 2×2 grid. Your streams, layout, sound choice, enlarged stream and volume are remembered across reloads.
- While a stream loads, its tile shows its name and a spinner instead of a black box.
- **Drag** a stream's tab onto another stream to swap their places (the stream under the pointer says "Swap places"). Dropping on stream 1 (or the big stream in Picture in Picture) makes it the main one.
- Small streams that aren't the one you hear are limited to 480p to save bandwidth and CPU; the stream you hear, and big tiles, keep full quality. A player whose quality you set by hand is left alone.
- Embed links in chat that are already in your grid get a blue outline; hovering any embed link says "Shift+click to add to your grid".

### Each stream's controls

Every stream has a small pull-down tab hanging from the **middle of its top edge**. It shows the stream's number (its key: press `2` to hear stream 2), with 🔊 on the stream you hear and a dimmed 🔇 on the rest; the stream you hear also has a thin light frame. Hovering the tab says what it does. Point at it to open that stream's bar just below it, along the top of the stream so it stays off the picture (it also shows for a few seconds when a stream is added). The corners are left alone for the players' own badges, like Twitch's LIVE. The tab is also what you drag to swap streams.

| Control | What it does |
| --- | --- |
| **Listen** / **Listening** | Only one stream plays sound. Listen moves the sound to this stream and mutes the other. |
| Volume slider | On the stream you hear (YouTube, Twitch, and Kick when the script runs in its player). Mouse wheel works too. |
| **Enlarge** / **Shrink** | Make this stream big with the others in a side strip, or go back to equal sizes. Hidden in Picture in Picture, where Main does this. |
| **Main** | Make this stream slot 1 (the big one in Picture in Picture). The page title and badges ("Embedding …") follow it. |
| **+** / **⧉** / **□** | Add a stream / Picture in Picture / exit the grid. On stream 1's bar only, and only when the site hides its button row (Cinema Mode, or a short player such as a zoomed-in page). |
| **✕** | Remove the stream. Dropping to one hands back to the site's normal player. **Undo** on the message that appears puts it back. |

The bar shows as much as fits its stream: on smaller tiles (or with a long YouTube title, or a zoomed-in page) it drops the platform name, then the button text (hovering still says what each does), then the channel name, and on the very smallest tiles Enlarge, Main and Remove (F, dragging the tab, and Exit still cover those). In Picture in Picture a small window's bar lines up with the window's right edge and opens leftwards over the big stream, so it keeps its labels and tooltips and doesn't cover the small picture. The main stream's tab and bar sit in the space left of the small windows; when that space is too narrow, the bar opens over the windows while it's up.

Status:
- **Offline** appears on the tab when a channel isn't live (Twitch and Linkers players report this themselves).
- Streams **banned on bigscreen** are refused, or shown as a "Blocked on bigscreen" card with the reason if one was saved earlier. They never play.

### Keyboard

With the grid up (and the page focused, not chat or a player):

| Key | Does |
| --- | --- |
| `1`–`4` | Listen to that stream |
| `F` | Enlarge the stream you hear (again to shrink); in Picture in Picture, make it the big one |
| `Esc` | Close the Add Stream box; with the box closed, press it twice to exit the grid (once only warns, so a stray Esc doesn't lose your streams) |

## YouTube and Twitch controls

Inside YouTube and Twitch players on destiny.gg (the site's own player and grid tiles), the platform's controls are replaced with a kickstiny-style bar, the same one [kickstiny](https://github.com/destinygg/kickstiny) gives Kick:

- play/pause, mute and a volume slider;
- the channel name, with a live dot and **LIVE** on live streams;
- a seek bar with times on videos;
- **Settings**: quality, speed (videos) and captions (YouTube) when available, plus **Pause on Click**;
- fullscreen, and a button to open the stream on YouTube or Twitch (it pauses here).

Keys inside the player: `Space`/`K` play/pause, `M` mute, `F` fullscreen, `←`/`→` skip 5s on videos. The bar hides after 3 seconds without mouse movement while playing. The platform's own UI comes back during ads (so you can skip or follow them), on Twitch's offline panel and content warnings, and on YouTube error or sign-in screens.

Kick keeps its own player, or kickstiny if you have it installed. There the script only adds the grid's remote control (see How audio works).

## Works with the site

- **Cinema Mode** (theater) works, with or without a grid. The site hides its button row there, so stream 1's bar gains **+** (Add Stream), **⧉** (Picture in Picture) and **□** (Exit Grid). The site also hides that row when the player is short, for example a page zoomed to 200% in a laptop-sized window; the same buttons appear then. Shift+click and `Esc` (twice) work too. Switching Cinema Mode on and off puts every stream back exactly where it was, in the grid and in Picture in Picture.
- **Browser zoom** from 50% to 200% is checked: nothing scrolls sideways, the bars and the in-player YouTube controls fit their streams, and the Picture in Picture windows stay inside the player.
- The site's own title, badges, Close Embed, banned-embed rules and narrow/phone layouts keep working. The grid lives in a shadow root so the site's code and CSS never collide with it.

## How audio works

Players are other sites' iframes.
- **YouTube and Twitch:** they accept mute and volume commands, so switching sound is instant with no reload.
- **Kick:** it has no such API, but the script also runs inside Kick's player and takes the grid's commands there, using the same internal player object kickstiny uses. So Kick switches instantly too, and it works alongside kickstiny.
- **Linkers, Rumble, Vimeo and the rest:** they're started muted or unmuted, and switching sound to or from them reloads those players. Kick falls back to this too if the script isn't running inside its player.

## Privacy

Besides the players themselves, the script connects only to:
- `wss://live.destiny.gg`: the same public feed the bigscreen page reads, for what chat is watching, Destiny's live platforms and banned embeds;
- YouTube's public oEmbed endpoint: for video titles;
- Google Fonts (`fonts.googleapis.com` and `fonts.gstatic.com`): for the JetBrains Mono and Inter typefaces the controls use, on destiny.gg and inside the YouTube, Twitch and Kick players.

Settings are kept in your browser's `localStorage` (per-stream volumes for the 30 most recently adjusted streams). There are no accounts and no other servers.

## Development

End-to-end tests run against the live site in the installed Microsoft Edge (via `playwright-core`, no browser download). They inject `dgg-multistream.user.js` from disk into the page and its YouTube, Twitch and Kick frames, as Tampermonkey does.

```bash
npm install
npm test            # headless
HEADED=1 npm test   # watch it run
```

`window.dggMulti` exposes a small console API for debugging: `add('twitch/xqc')`, `remove(key)`, `audio(key)`, `volume(key, 0-100)`, `main(key)`, `clear()`, `list`.

Some tests depend on what's live at the time. They pick live Kick and Twitch channels from the site's feed, and skip with a note when there are none, or when Destiny is offline and nothing is hosted.

## Userscripts site

`site/build.mjs` builds a small install page into `_site/`: every `*.user.js` at the top of the repo or in `scripts/` gets a card with an Install button, and the published copy gets `@downloadURL`/`@updateURL` pointing at the site so installs update themselves. Bump `@version` when you change a script, or Tampermonkey won't pick up the update. `.github/workflows/pages.yml` publishes it to GitHub Pages on every push to `main`. To add another script, drop its `.user.js` file in `scripts/`. For a drawing on its card, add `site/previews/<script name>.svg`.

The page matches [mdabo.me](https://mdabo.me): its colors, type and shapes are in `site/style.css`, and the fonts, logo and icon are in `site/assets/`.

```bash
node site/build.mjs   # then open _site/index.html
```
