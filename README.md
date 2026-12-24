# Userscripts

Small scripts that add features to websites I use. Install them from **[mofdabo.github.io/userscripts](https://mofdabo.github.io/userscripts/)**.

## Install

1. Get [Tampermonkey](https://www.tampermonkey.net/) or Violentmonkey. For Tampermonkey in Chrome or Edge, also turn on **Developer Mode** on the extensions page and **Allow User Scripts** in Tampermonkey's settings there.
2. Open the [install page](https://mofdabo.github.io/userscripts/) and click **Install**. Scripts update themselves.

## DGG Bigscreen Multi-Stream

Watch up to four streams at once on [destiny.gg/bigscreen](https://www.destiny.gg/bigscreen). Unofficial, not affiliated with destiny.gg.

- **Add a stream:** Shift+click a stream link in chat, or use **Add Stream**.
- **Hear a stream:** click the tab at its top edge. Only one plays sound at a time.
- **Rewind:** drag the bar at the bottom of a YouTube or Kick player, live streams included. **LIVE** catches you up.
- **Swap streams:** drag one tab onto another stream.
- **Change the layout:** use the buttons under the title for floating windows, fullscreen or exit.

| Key | Does |
|---|---|
| `1`–`4` | Hear that stream |
| `F` | Enlarge the stream you hear |
| `Shift+F` | Fullscreen all streams |
| `H` | Hide or show the floating windows |
| `Esc` twice | Exit the grid |

Your settings stay in your browser. Besides the players, the script contacts only destiny.gg's live feed, YouTube (for video titles), Kick (to rewind live streams) and Google Fonts.

## Development

```bash
npm install
npm test               # live site, needs Microsoft Edge
npm run test:mock      # stand-in page, needs Chromium
node site/build.mjs    # builds the install page into _site/
```

- **Add a script:** put its `.user.js` file in `scripts/`.
- **Update a script:** raise its `@version`, or installed copies won't update.

Merging to `main` publishes the install page.
