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
- **Add Stream** and three icon buttons (floating layout, fullscreen, exit) sit in a row under the stream title at every window size (in portrait or narrow windows the site would otherwise stack them beside the title). Hover an icon for its name.
- A stream can only be in the grid once, however its name is capitalised, including the stream that was already on screen when Destiny is live or hosting someone.
- **Add Stream** (in that row, after the site's own buttons) opens a box where you can:
  - paste a Twitch, Kick, YouTube, Rumble, Vimeo or Linkers (`linkers.ooo/user/<name>`) link, or type `twitch/xqc`, `kick/destiny`, `youtube/VIDEO_ID`, `linkers/<name>` (for Rumble, use the video's Embed link from its Share menu: the page link's ID isn't the player's);
  - pick from **Destiny is live** and **Chat is watching**, with thumbnails, titles and watcher counts.
  - Arrow keys move between the field and the suggestions; Esc or a click outside closes the box.
  - Problems (bad link, duplicate, full grid, a stream banned on bigscreen) are explained in the box.
- **Floating layout** makes stream 1 fill the player, with the others as small windows over it. Click again for the grid.
  - Drag a small window's tab to any corner to move it there.
  - Drag the grip on its inner corner to resize the small windows (double-click for the automatic size).
  - **–** on a small window's bar, or `H`, hides them all; they keep playing. `H` or the small button at the bottom right brings them back.
  - Corners, size and hidden state are remembered.
- **Pop out**, in a YouTube or Twitch player's own controls (and at the right edge of a Kick player while the pointer moves), puts that stream in the browser's picture-in-picture window, which stays above your other apps. Click it again to bring it back. Browsers without that feature don't show the button.
- **Fullscreen** (`Shift+F`) shows the whole grid. The fullscreen button inside a player still shows just that stream.
- **Exit** goes back to one stream: the enlarged one, or the one you were listening to. **Undo** on the message that appears brings the grid back.
- Opening bigscreen from a stream link (for example `destiny.gg/bigscreen#kick/destiny`) while you have a saved grid puts that stream in slot 1 with the sound on; if the grid is full it replaces stream 1. With nothing to pair a stream with (Destiny offline and no stream picked), Add Stream or Shift+click just plays it in the site's normal player.
- Grid layouts: two side by side, three as one big plus two stacked, four as a 2×2 grid. Your streams, layout, sound choice, enlarged stream and volume are remembered across reloads.
- While a stream loads, its tile shows its name and a spinner instead of a black box.
- **Drag** a stream's tab onto another stream to swap their places (the stream under the pointer says "Swap places"). Dropping on stream 1 makes it the main one; in the floating layout it becomes the big one and gets the sound.
- A plain click on an embed link replaces stream 1, and offers **Undo**.
- Small streams that aren't the one you hear are limited to 480p to save bandwidth and CPU; the stream you hear, and big tiles, keep full quality. A player whose quality you set by hand is left alone.
- Embed links in chat that are already in your grid get a blue outline; hovering any embed link says "Shift+click to add to your grid".

### Each stream's controls

Every stream has a small tab hanging from the **middle of its top edge**. It shows the stream's number (its key: press `2` to hear stream 2), with 🔊 on the stream you hear and a dimmed 🔇 on the rest; the stream you hear also has a thin light frame.

- **Click** the tab to hear that stream. Only one plays sound at a time.
- **Point** at the tab to open the stream's bar just below it. The bar closes shortly after the pointer leaves, and never opens from pointing at the video. (By touch, the first tap opens the bar and the second switches the sound.) It also shows for a few seconds when a stream is added.
- **Drag** the tab to swap streams, or to move a small window.

Unmuting a stream with its own player's controls moves the sound there too, and the grid's slider follows volume changes made in the player.

| Control | What it does |
| --- | --- |
| Volume slider | On the stream you hear (YouTube, Twitch, and Kick when the script runs in its player). Mouse wheel works too. |
| **Enlarge** / **Shrink** | Make this stream big, with the sound, or go back to equal sizes. In the floating layout it swaps with the big stream. |
| **–** | Floating layout: hide the small windows. |
| **+** / layout / fullscreen / exit | The grid's own buttons. On stream 1's bar only, and only when the site hides its button row (Cinema Mode, fullscreen, or a short player such as a zoomed-in page). |
| **✕** | Remove the stream. Dropping to one hands back to the site's normal player. **Undo** on the message that appears puts it back. |

The bar shows as much as fits its stream: on smaller tiles it drops the name and volume, then the buttons (F, dragging the tab, and Exit still cover those). A small window's bar lines up with the window's outer edge and can open over the big stream. The big stream's tab and bar sit in the space beside the small windows; when that space is too narrow, the bar opens over the windows while it's up.

Status:
- **Offline** appears on the tab when a channel isn't live (Twitch and Linkers players report this themselves).
- Streams **banned on bigscreen** are refused, or shown as a "Blocked on bigscreen" card with the reason if one was saved earlier. They never play.

### Keyboard

With the grid up and the page focused. `1`–`4` also work after clicking into a YouTube, Twitch or Kick player:

| Key | Does |
| --- | --- |
| `1`–`4` | Listen to that stream |
| `F` | Enlarge the stream you hear (again to shrink); in the floating layout, make it the big one |
| `Shift+F` | Fullscreen the grid |
| `H` | Floating layout: hide or show the small windows |
| `Esc` | Close the Add Stream box; with the box closed, press it twice to exit the grid (once only warns, so a stray Esc doesn't lose your streams) |

## YouTube and Twitch controls

Inside YouTube and Twitch players on destiny.gg (the site's own player and grid tiles), the platform's controls are replaced with a kickstiny-style bar, the same one [kickstiny](https://github.com/destinygg/kickstiny) gives Kick:

- play/pause, mute and a volume slider;
- the channel name, with a live dot and **LIVE** on live streams (not in the grid, where the bar has the name);
- a seek bar with times on videos;
- **Settings**: quality, speed (videos) and captions (YouTube) when available, **Pause on Click**, and a link that opens the stream on YouTube or Twitch (it pauses here);
- **Pop out** and fullscreen.

Keys inside the player: `Space`/`K` play/pause, `M` mute, `F` fullscreen, `←`/`→` skip 5s on videos. The bar hides after 3 seconds without mouse movement while playing. The platform's own UI comes back during ads (so you can skip or follow them), on Twitch's offline panel and content warnings, and on YouTube error or sign-in screens.

Kick keeps its own player, or kickstiny if you have it installed. There the script only adds the grid's remote control (see How audio works) and the Pop out button.

## Works with the site

- **Cinema Mode** (theater) works, with or without a grid. The site hides its button row there, so stream 1's bar gains the grid's own buttons. The site also hides that row when the player is short, for example a page zoomed to 200% in a laptop-sized window; the same buttons appear then. Shift+click and `Esc` (twice) work too. Switching Cinema Mode on and off puts every stream back exactly where it was, in the grid and in the floating layout.
- **Browser zoom** from 50% to 200% is checked: nothing scrolls sideways, the bars and the in-player YouTube controls fit their streams, and the small windows stay inside the player.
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

`npm run test:mock` checks the grid's controls on a stand-in page with stand-in players, so it needs neither Edge nor the live site (set `CHROMIUM` to a browser's path, or run `npx playwright-core install chromium` first).

`window.dggMulti` exposes a small console API for debugging: `add('twitch/xqc')`, `remove(key)`, `audio(key)`, `volume(key, 0-100)`, `main(key)`, `clear()`, `list`.

Some tests depend on what's live at the time. They pick live Kick and Twitch channels from the site's feed, and skip with a note when there are none, or when Destiny is offline and nothing is hosted.

## Userscripts site

`site/build.mjs` builds a small install page into `_site/`: every `*.user.js` at the top of the repo or in `scripts/` gets a card with an Install button, and the published copy gets `@downloadURL`/`@updateURL` pointing at the site so installs update themselves. Bump `@version` when you change a script, or Tampermonkey won't pick up the update. `.github/workflows/pages.yml` publishes it to GitHub Pages on every push to `main`. To add another script, drop its `.user.js` file in `scripts/`. For a drawing on its card, add `site/previews/<script name>.svg`.

The page matches [mdabo.me](https://mdabo.me): its colors, type and shapes are in `site/style.css`, and the fonts, logo and icon are in `site/assets/`.

```bash
node site/build.mjs   # then open _site/index.html
```
