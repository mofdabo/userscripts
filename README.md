# DGG Bigscreen Multi-Stream

A userscript that lets you watch up to four embeds at once on <https://www.destiny.gg/bigscreen>.
The per-stream controls follow the [kickstiny](https://github.com/destinygg/kickstiny) controls bar (same `@destinygg/libstiny` tokens: surface, border, radii, mono channel name with a live dot, ghost icon buttons, dark-on-light tooltips). The page buttons reuse the site's own `button button--secondary` classes.

## Install

1. Install [Tampermonkey](https://www.tampermonkey.net/) or Violentmonkey.
2. Open the dashboard → **Create a new script**, paste the contents of `dgg-multistream.user.js`, save.
   - Chrome/Edge: enable Developer Mode on the extensions page and Tampermonkey's "Allow User Scripts" setting.
3. Reload `destiny.gg/bigscreen`.

## Use

- **Shift+click** any embed link (e.g. `#kick/destiny` in chat) to add it next to the current stream.
- A one-line hint under the "Embedding …" title always says what to do next.

Buttons under the player (after the site's own):

| Button | What it does |
| --- | --- |
| **+ Add Stream** `2/4` | Type `twitch/xqc`, `kick/destiny`, `youtube/VIDEO_ID`, or paste a Twitch / Kick / YouTube URL. The counter shows how full the grid is. |
| **Click to Add** (switch) | On: a plain click on an embed link adds it to the grid. Off: it switches the player as usual (Shift+click still adds). |
| **Exit Grid** | Close the grid and keep watching one stream (the enlarged one, or the one you're hearing). |

Each stream has a small speaker chip in its **top-right corner**: a bright 🔊 on the stream you hear, a dim 🔇 on the rest. Point at it to open that stream's controls (they also show for a few seconds when a stream is added). Browsers don't tell the page when the mouse is over a Twitch/Kick/YouTube player, so the controls open from the chip rather than on a general hover over the video.

| Control | What it does |
| --- | --- |
| **Listen** / **Listening** | Only one stream plays sound. Listen moves the sound here and mutes the other; only those two players reload. |
| **Enlarge** / **Shrink** | Make this stream big with the rest in a side strip, or go back to equal sizes. |
| **✕** (red on hover) | Remove from the grid. Dropping to one stream hands back to the site's player. |

On small tiles the buttons go icon-only; hovering any button shows a tooltip saying what it does.

- With Click to Add off, a normal click on an embed link while the grid is showing replaces the first stream.
- The grid (streams, enlarged stream, audio, Click to Add) is remembered in `localStorage` across reloads.

Supported platforms are the same ones bigscreen supports: Twitch (live/VOD/clip), YouTube, Kick (live/VOD), Rumble, Vimeo, Facebook and AngelThump.

Console helpers: `dggMulti.add('twitch/xqc')`, `dggMulti.remove(key)`, `dggMulti.audio(key)`, `dggMulti.clear()`, `dggMulti.list`.

## Tests

End-to-end tests run against the live site in the installed Microsoft Edge (via `playwright-core`, no browser download) and inject `dgg-multistream.user.js` from disk:

```bash
npm install
npm test            # headless
HEADED=1 npm test   # watch it run
```

## Notes

- The players are cross-origin iframes, so the script controls audio through each player's URL mute flag (`muted=true`, `mute=1`). The volume slider inside each player still works as usual.
- The site's own player is blanked (not removed) while the grid is up, so it can't play hidden audio. When you leave the grid the site rebuilds it through its normal `popstate` routing.
