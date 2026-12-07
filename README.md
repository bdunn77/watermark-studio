# Watermark Studio

A watermark editor for photos **and** videos that runs entirely in your browser.
Nothing is uploaded. No account, no build step, no server.

![Watermark Studio demo](demo.gif)

Open `index.html` and you're working.

**[Try it live →](https://bdunn77.github.io/watermark-studio/)**

---

## Why this exists

Every watermark tool does the same thing: stamp a logo on a file. That protects an
image, but it doesn't help you *sell* one.

Photographers and retouchers have a workflow problem. You show a client a proof,
they say yes, then they pay. Between "show" and "pay" the file is in the wild, and
a generic `PREVIEW` stamp tells you nothing about who leaked it.

Watermark Studio's answer is **Proof Studio**: every proof carries a visible,
recipient-specific reference derived from the client name, project, filename,
date, and recipient. Send Jamie and Morgan the same shot and the files differ —
visibly and traceably — before any money changes hands.

Still honest about what it is: a visible reference label, **not** hidden tracking,
not steganography, and not cryptographic proof.

---

## Features

### Layers
- **Text layers** — multiline, any colour, adjustable outline, drop shadow, dark backing plate for legibility on white
- **Image layers** — PNG logos with transparency, aspect ratio preserved, scalable to 0.1% precision
- **Custom fonts** — upload a WOFF2, WOFF, OTF or TTF; it becomes a selectable family and is remembered across reloads
- **Video layers** — an animated logo or motion graphic that plays *inside* your watermark
- **Blend modes** — normal, multiply, screen, overlay, soft light, difference, color dodge
- Layer ordering, duplication, and per-layer visibility

### Placement
- **Anchor** — position anywhere; drag directly on the preview or use the nine-point grid
- **Repeat** — tiled across the frame. Symmetric, rotation-aware, safe on ultra-wide and tall crops, capped at a bounded stamp count so it stays fast at 4K
- **Orbit** — the mark circles the frame on a configurable period. Requires a video source; orbiting layers render as **Anchor** on photos

### Timing (video)
Per-layer appear/disappear times, measured from the start of the source even when
trimmed. Overlay video layers loop silently and independently of the base clip.

### Proof Studio
- Tokens in any text layer: `{client}`, `{project}`, `{file}`, `{date}`, `{proof}`
- `{proof}` generates a stable reference from the recipient and file
- **Batch proofs** — one photo set × many recipients → a single ZIP, one folder per person
- Guard rail: multi-recipient export refuses to run unless a visible `{client}` or `{proof}` token is present, so nobody silently sends identical "personalized" proofs

### Persistence
- Layer settings (including canvas positioning), client and project fields survive a reload
- Stored in `localStorage` only — never uploaded, never in a cookie
- **Reset** in the header clears sources, layers, client details and the saved session, returning the app to a first-run state
- Image and video layers come back with their geometry but need to be relinked after reload. The app does not save the media itself.

### Recipes
- Export and import layer setups as JSON
- Strictly validated on import: schema version, layer count cap, type whitelist, numeric clamps, hex-colour checks, size cap
- Media and recipient fields are deliberately **not** embedded — relink after import

### Export
- Photos: JPEG, PNG, or WebP at original size or a chosen long edge
- **EXIF and ICC preservation** for JPEG and PNG — camera metadata and colour profile are copied into the export, with orientation reset so photos are never rotated twice
- Video: WebM (VP8/VP9) or MP4 (H.264) where the browser can encode it, with a trim range, FPS cap, quality control, and optional source audio
- Set video trim points from the preview playhead or enter them directly. Each loaded clip keeps its own trim range while the editor stays open.
- Size and memory guards with actionable errors instead of a silent tab crash

---

## What's genuinely new

Most of this feature set exists somewhere. Three parts don't:

1. **Recipient-specific visible proofs from a static watermark.** Batch a shoot for
   five clients and every file carries its own reference label. The deterrent is
   targeted instead of generic.
2. **Video watermark *layers*, composited locally.** Animated overlays that loop,
   start and stop on cue, and follow the base clip's own source time. No ffmpeg,
   no upload, no server.
3. **Zero-install, zero-upload, still offline-capable.** `file://` works for the
   whole engine. Closed-source desktop tools own the offline niche; hosted tools
   own the browser niche. This is the argument that both can be true at once.

---

## For AI agents

Everything the UI does is also available programmatically, so an agent never has to click a
canvas. Load the page, await `window.WatermarkStudio.ready`, then call the API.

```js
await page.goto('https://bdunn77.github.io/watermark-studio/');
await page.evaluate(() => window.WatermarkStudio.ready);

await page.evaluate(async () => {
  const api = window.WatermarkStudio;
  await api.load(await (await fetch('/photo.jpg')).blob());
  api.setProof({ client: 'Jamie', project: 'Autumn portraits' });
  api.setLayers([{ kind: 'text', text: '{client} · {proof}', layout: 'tile', size: 9, opacity: 34 }]);
  const { blob, filename } = await api.exportImage({ format: 'image/jpeg', quality: 0.9 });
  return filename;
});
```

`describe()` returns the method list, valid layer fields, layouts, and tokens — call it first if
you are unsure of the contract. `getState()` reports the current source, layers, proof fields,
and which formats the browser can actually encode.

| Resource | Purpose |
|---|---|
| [`llms.txt`](llms.txt) | Capability summary written for language models |
| [`AGENTS.md`](AGENTS.md) | Integration notes, requirements, and known pitfalls |
| [`examples/agent-batch.mjs`](examples/agent-batch.mjs) | Runnable Playwright script: one photo, many recipients |
| [`robots.txt`](robots.txt) | Explicitly allows named AI crawlers |

No network calls are made after load, no telemetry exists, and no API key is required.

## Quick start

```
git clone <this-repo>
cd watermark-studio
open index.html        # macOS
start index.html       # Windows
xdg-open index.html    # Linux
```

That's it. No `npm install`, no bundler, no dependencies.

Drag photos or a video onto the page, or paste an image straight from the
clipboard, and adjust the layers on the right.

---

## Honest limitations

- **Video export is real-time.** A 60-second clip takes about 60 seconds. Keep the
  tab in the foreground; losing visibility cancels it deliberately rather than
  producing a broken file.
- **Frame timing is playback-based, not frame-accurate.** Encoder output size and
  exact frame count follow the browser's `MediaRecorder`. Fine for proofs and
  delivery, not for broadcast mastering.
- **Codec support is the browser's**, which here means Chromium-family browsers. Safari
  and Firefox have narrower `MediaRecorder` coverage. The app hides formats your
  browser can't encode instead of failing at the end.
- **Audio capture needs Web Audio.** If the browser blocks it, the export says so;
  it does not pretend to include audio.
- **No HEIC on most browsers.** Convert first if you shoot iPhone-native.
- **Proof labels are visible, not forensic.** Anyone who reads this README knows where
  the label is. That's the point: it's a deterrent and a reference, not a tracker.
- **Photos use the first frame of video watermark layers.** The layer only animates on a video source.

---

## Files

| File | Purpose |
| --- | --- |
| `index.html` | UI structure |
| `studio.css` | Styling |
| `studio.js` | Editor state, export orchestration, ZIP writer |
| `renderer.js` | The single compositor shared by preview and export |
| `video-export.js` | Real-time `MediaRecorder` pipeline for video output |

One design rule holds it together: **the preview and the export call the same
renderer with the same numbers.** What you see is what they get.

---

## License

MIT. See [LICENSE](LICENSE).
