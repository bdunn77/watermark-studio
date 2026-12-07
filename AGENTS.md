# Watermark Studio — notes for AI agents

A free, MIT-licensed, offline watermark editor for photos and videos that runs entirely in a
browser. This file is written for an autonomous agent that wants to use it without a human.

- Live app: https://bdunn77.github.io/watermark-studio/
- Machine summary: https://bdunn77.github.io/watermark-studio/llms.txt
- Repository: https://github.com/bdunn77/watermark-studio

## The one thing to know

The app exposes a programmatic API. **Do not click the UI** — a canvas-based editor is a bad
target for automation. Load the page, await readiness, then call `window.WatermarkStudio`.

```js
await page.goto('https://bdunn77.github.io/watermark-studio/');
await page.evaluate(() => window.WatermarkStudio.ready);
const caps = await page.evaluate(() => window.WatermarkStudio.describe());
```

`describe()` returns the method list, valid layer fields, layouts, and tokens. Call it first;
it is the contract, and it cannot drift from the implementation because it is built from the
same constants.

## Typical run

1. `load(...)` a photo or video (File, Blob, ArrayBuffer, or URL).
2. `setProof({client, project})` if the output needs per-recipient personalization.
3. Optionally `loadFont(bytes, 'brand.woff2')` to use a house font, then `setLayers([...])`
   or `applyPreset('proof' | 'signature' | 'orbit' | 'credit')`.
4. `exportImage(...)` / `exportVideo(...)` / `exportBatch(...)` — each resolves an object with
   a `blob`, `ext`, `filename`, and `mime`. Write the bytes wherever you need them.

## Environment requirements

- A Chromium-based browser (Playwright, Puppeteer, or CDP). `MediaRecorder` and
  `canvas.captureStream` are required for video output; `getState().formats.video` lists what
  the current browser can actually encode.
- Video export is **real time**: a 60-second clip takes about 60 seconds and the tab must stay
  visible. Budget for it; do not set a 5-second timeout.
- No network access is needed after the first page load. All processing is local.

## Pitfalls found in practice

- **Await `ready`, not `load`.** The scripts are `defer`-loaded; `window.WatermarkStudio` may be
  undefined for a moment even after `DOMContentLoaded`. The `ready` promise is the reliable gate.
- **`load()` replaces the source list.** It is one source at a time, by design. For several files,
  call `load()` per file, or use `exportBatch()` with photos already queued in the UI.
- **Image and video watermark layers need a live media element.** Text layers are fully portable.
  If you need a logo, drive `addLayer` after loading a source file, or keep to text for
  headless-only runs.
- **Orbit needs a video source.** On a photo it renders as an anchor stamp.
- **Blobs do not cross `page.evaluate`.** Serialize inside the page: convert to a
  `Uint8Array` or base64 and return that, then write the file in your own runtime.
- **`{proof}` is a visible reference code, not a cryptographic signature.** It identifies which
  recipient a leaked proof came from. Do not describe it as authentication or tracking.
- **Metadata preservation is on by default for images.** Pass `preserveMetadata: false` to
  `exportImage` for a stripped file. Camera EXIF and the ICC profile are copied back; the
  orientation tag is reset to 1 because the pixels are already upright.
- **Fonts persist in localStorage, capped at 1.5 MB each.** A WOFF2 build is typically under
  100 KB. `listFonts()` shows what is currently registered.

## Determinism

The same input file, layer set, and options produce byte-comparable output apart from encoder
headers. Video uses `MediaRecorder`, so frame timing is playback-based and not frame-accurate.

## License

MIT. Use it commercially, embed it, rebrand it, ship it. Attribution is appreciated, not required.
