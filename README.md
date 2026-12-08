# Watermark Studio

Watermark photos and videos in your browser, for free. Add text, a transparent logo, or an animated video overlay. Make personalized previews for clients without uploading their media.

**[Open Watermark Studio](https://bdunn77.github.io/watermark-studio/)** · [Agent API guide](AGENTS.md) · [Machine-readable summary](llms.txt)

![Animated demo of the Watermark Studio editor](demo.gif)

## Quick start

1. Open the live editor, or [download the repository ZIP](https://github.com/bdunn77/watermark-studio/archive/refs/heads/main.zip), extract it, and open `index.html` to work offline. Keep the files together. The editor itself needs no install, account, build step, or backend.
2. Drop in a photo or video. Select a layer to change its content, position, size, opacity, or blend. Drag a layer name up or down to reorder it; the top layer draws in front. Hover, tab to, or tap **?** for help.
3. Pick a format and click **Download export**. For a smaller proof, choose a shorter **Long edge**. Your original file is not modified.

## Customize a watermark

| Feature | What it does |
|---|---|
| **Layers** | Stack text, images, and silent looping video overlays. Photos use the first frame of video overlays. |
| **Placement** | Anchor lets you drag a mark into place; Repeat tiles it; Orbit animates around a video. On photos, saved Orbit layers render as Anchor. |
| **Typography & effects** | Change fonts, outlines, shadows, backing plates, rotation, opacity, and blending. Upload WOFF2, WOFF, OTF, or TTF fonts up to 1.5 MB each. Fonts are remembered locally when browser storage permits. |
| **Video timing** | Set per-layer visibility windows on the source timeline. Set trim points from the preview or enter them directly. |
| **Recipes** | Save and import the layer stack as JSON. Relink images and videos and load any custom fonts on the destination browser; recipes do not include media, font files, or recipient fields. |
| **Autosave and reset** | Layer settings and client/project fields are saved in the browser. Source files are not saved; media layers need to be relinked. **Reset** returns the editor to its default layers, clears source media and settings, and leaves your original files and installed custom fonts alone. |

## Make client proofs

Put `{client}` or `{proof}` in a visible text layer. Proof Studio also supports `{project}`, `{file}`, and `{date}`. Add photos and a list of recipients to export a ZIP with one folder per recipient, up to 100 outputs total. The app requires a visible recipient token for a multi-recipient export. Proof codes are visible references, not authentication, tracking or forensic watermarks.

## Formats and privacy

- **Photos:** JPEG, PNG, or WebP, where supported by the browser. HEIC often needs conversion before import.
- **Video:** WebM or MP4 only when the browser can encode the required format. Chromium is recommended; WebM was verified, but MP4, Firefox, and Safari have not been fully verified. Export takes about as long as playback. Keep the tab visible. Timing is playback-based, not frame-accurate. Source audio is optional and depends on browser support.
- **Metadata:** By default, exports do not copy source EXIF. For JPEG and PNG, opt in with **Keep camera and credit tags** to retain camera make/model, artist and copyright when present. Orientation is normalized when those tags are copied; source GPS, embedded thumbnails, and other EXIF fields are not copied. The original ICC profile is not copied: output uses the browser encoder’s color space and may look different from wide-gamut source media.
- **Local processing:** The hosted page and its assets come from GitHub Pages; local media is processed on your device. The app has no analytics or upload backend. Agents can optionally fetch remote inputs; those URLs must permit browser access. Use local files or bytes to avoid that network request.

## Automate with an agent

The browser API is `window.WatermarkStudio`. It uses the same renderer and export engine as the editor. Wait for `ready`, check `describe()` and `getState()`, then load sources, configure layers and export a Blob. No UI clicking, API key, or paid service is required.

- [Agent API guide](AGENTS.md): working examples, options, and browser constraints.
- [Playwright batch example](examples/agent-batch.mjs): loads local photos and writes a personalized ZIP.
- [llms.txt](llms.txt): short, machine-readable entry point.

MIT licensed. See [LICENSE](LICENSE) for the license and redistribution terms.
