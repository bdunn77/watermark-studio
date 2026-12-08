# Watermark Studio — browser automation guide

**[Live editor](https://bdunn77.github.io/watermark-studio/)** · [Quick start](README.md) · [Machine summary](llms.txt) · [Runnable Playwright example](examples/agent-batch.mjs)

Free, MIT-licensed photo and video watermarking with no upload backend, account, or API key. This is an **in-page JavaScript API**, not a REST endpoint or a Node import. Use a dedicated Chromium page or context so automation does not change a human's open project. For offline use, extract the repository and navigate to its local `index.html`.

## Start here

```js
// Playwright, with an existing `page` and `photoBytes` (e.g. from fs.readFile).
await page.goto('https://bdunn77.github.io/watermark-studio/', { waitUntil: 'load' });
await page.waitForFunction(() => Boolean(window.WatermarkStudio));
await page.evaluate(() => window.WatermarkStudio.ready.then(() => undefined));

const result = await page.evaluate(async (input) => {
  const api = window.WatermarkStudio;
  await api.load(Uint8Array.from(input));
  api.setProof({ client: 'Jamie', project: 'Autumn portraits' });
  api.setLayers([
    { kind: 'text', text: '{client} · {proof}', layout: 'tile', size: 9, opacity: 34 }
  ]);
  const out = await api.exportImage({ format: 'image/jpeg', quality: 0.9 });
  return { filename: out.filename, bytes: Array.from(new Uint8Array(await out.blob.arrayBuffer())) };
}, Array.from(photoBytes));
// Write Buffer.from(result.bytes) to a destination you control.
```

For larger files, transfer bytes in chunks or use a browser-accessible URL; the example above favors readability. `Blob` objects stay inside the page. Serialize their bytes before returning from `page.evaluate`, as shown above. For URL inputs, the browser makes a fetch without credentials, subject to CORS; prefer local bytes when no network access is wanted.

## API reference

| Member | Contract |
|---|---|
| `ready` | Promise that resolves when the editor settings and fonts have initialized. |
| `version`, `describe()` | API version and supported method names, layer fields, layouts, and tokens. |
| `getState()` | Current source, layer IDs and settings, proof values, presets, limits, busy state, and browser-reported export MIME types. |
| `load(input)` | Replace the source queue with one file. Resolves `{kind, width, height, duration, count}`; photo duration is `null`. |
| `loadMany(inputs)` | Replace the queue with 1–100 inputs and open the first source. Same return shape as `load`. The remaining inputs are decoded when used. |
| `setLayers(specs)` | Replace the stack (up to 16 layers, back to front); returns count. Use `getState()` for the new IDs. |
| `addLayer(spec)` / `removeLayer(id)` | Add a layer and return its ID; remove a layer and return whether it existed. |
| `linkLayer(id, input)` | Attach or replace the file on an existing `image` or `video` layer. The media kind must match. Resolves the ID. |
| `applyPreset(name)` | Replace the stack: `proof`, `signature`, `credit`, or `orbit`. Orbit requires a video source. |
| `setProof({client, project, date})` | Set token values. `date` accepts a `YYYY-MM-DD` string or `null` to restore the local date. |
| `loadFont(bytes, name)` / `listFonts()` | Load a WOFF2/WOFF/OTF/TTF from a Blob or ArrayBuffer; resolves its selectable family name. List the available family names. Pass the returned name as a text layer's `font`. |
| `exportImage(options)` | Export the active photo. Options: `format`, `quality`, `longEdge`, `client`, `project`, `date`, `preserveMetadata`. Defaults to PNG. |
| `exportVideo(options)` | Export the active video. Options: `format`, `start`, `end`, `fps`, `quality`, `audio`, `longEdge`, `client`, `project`, `date`, `onProgress`. Audio defaults on; use `audio: false` for a silent export. |
| `exportBatch(options)` | ZIP of queued photos, not videos. Options: `recipients`, `format`, `quality`, `longEdge`, `client`, `project`, `date`, `preserveMetadata`. Defaults to PNG and the current client if no recipient list is passed. |
| `reset()` | Restore defaults and clear sources and the saved editor session without prompting. Installed fonts are kept. |

Media inputs are `File`, `Blob`, `ArrayBuffer`, typed arrays, or a supported URL string. Use a named `File` to control `{file}` and suggested names. Exports resolve `{blob, ext, filename, mime}`; batch also returns `count`. Specify format by MIME type, quality as a fraction, long edge in pixels (omit for original size), and video times in seconds. Await async operations and make changes sequentially; sharing a page between concurrent jobs is not supported.

## Media overlays and batches

```js
// Inside the page, after ready. `logoBytes` is a Uint8Array or other media input.
const api = window.WatermarkStudio;
const logo = api.addLayer({ kind: 'image', layout: 'anchor', x: 85, y: 85, size: 12 });
await api.linkLayer(logo, logoBytes);
```

Use `kind: 'video'` and link a video clip for a silent animated watermark. On photos, it uses the first frame. After a reload or recipe import, use `getState().layers` to retrieve IDs and relink media. For a ZIP, `await api.loadMany(photos)` and then `await api.exportBatch({recipients: ['Jamie', 'Morgan']})`. A multi-recipient export requires a visible text layer containing `{client}` or `{proof}`. Batches are capped at 100 outputs and 150 MiB of encoded photo data.

## Output, privacy and browser limits

- **Source metadata is not copied by default.** `preserveMetadata: true` on JPEG/PNG exports of JPEG/PNG sources opts into camera make/model, artist, and copyright only; orientation is normalized when these tags are copied. GPS, original thumbnails, and other source EXIF fields are excluded. The original ICC profile is not copied. The browser encoder determines the output color space/profile.
- **Formats are browser-dependent.** Check `getState().formats`; those MIME types are reported capabilities, not guarantees for every file or audio setting. WebM has been verified; MP4 and full Firefox/Safari support have not. Video needs `MediaRecorder` and `canvas.captureStream`; keeping audio also needs Web Audio and may require a user gesture. Keep the page visible and allow at least the clip's duration for recording. Exact timing and binary reproducibility are not guaranteed.
- **Proof fields are display text.** `{client}`, `{project}`, `{file}`, `{date}`, and `{proof}` expand; other tokens remain literal. `{proof}` is a visible reference, not a cryptographic identifier or tracking mechanism.
- **Local storage is optional.** Custom fonts are capped at 1.5 MB per file and persist subject to storage limits. Load them explicitly for portable automation. The app does not save source or layer media between sessions.
- **License:** MIT permits reuse and redistribution; keep the copyright and license notice as required by [LICENSE](LICENSE).
