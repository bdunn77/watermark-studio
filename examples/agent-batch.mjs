#!/usr/bin/env node
/**
 * Install the example's optional dependencies from the repository directory:
 *   npm install --no-save --package-lock=false playwright
 *   npx playwright install chromium
 *   node examples/agent-batch.mjs proof.zip photo.jpg photo2.png -- Jamie Morgan
 * Set WATERMARK_STUDIO_URL to use a local file:// URL instead of GitHub Pages.
 * The output ZIP is not overwritten if it already exists.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { chromium } from 'playwright';

const app = process.env.WATERMARK_STUDIO_URL || 'https://bdunn77.github.io/watermark-studio/';
const [output, ...args] = process.argv.slice(2);
const split = args.indexOf('--');
const photos = args.slice(0, Math.max(0, split));
const recipients = [...new Set(args.slice(split + 1).map(name => name.trim()).filter(Boolean))];
if (!output || !photos.length || !recipients.length || photos.length * recipients.length > 100) {
  console.error('Usage: node examples/agent-batch.mjs <output.zip> <photo> [photo...] -- <recipient> [recipient...] (max 100 outputs)');
  process.exit(1);
}

const input = await Promise.all(photos.map(async path => ({
  name: basename(path), b64: (await readFile(path)).toString('base64')
})));
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', error => errors.push(error.message));
  await page.goto(app, { waitUntil: 'load' });
  await page.waitForFunction(() => Boolean(window.WatermarkStudio));
  await page.waitForFunction(async () => { await window.WatermarkStudio.ready; return true; });
  const result = await page.evaluate(async ({ input, recipients }) => {
    const api = window.WatermarkStudio;
    const files = input.map(({ name, b64 }) => new File([
      Uint8Array.from(atob(b64), ch => ch.charCodeAt(0))
    ], name));
    await api.loadMany(files);
    api.setProof({ project: 'Client proof' });
    api.setLayers([
      { kind: 'text', text: '{client} · {project}', layout: 'tile', size: 9, opacity: 32, angle: -30 },
      { kind: 'text', text: '{proof}', x: 50, y: 93, size: 3, opacity: 90, plate: true }
    ]);
    const out = await api.exportBatch({ recipients, format: 'image/jpeg', quality: 0.9 });
    const bytes = new Uint8Array(await out.blob.arrayBuffer());
    const chunks = [];
    for (let i = 0; i < bytes.length; i += 0x8000) {
      chunks.push(String.fromCharCode(...bytes.subarray(i, i + 0x8000)));
    }
    return { count: out.count, b64: btoa(chunks.join('')) };
  }, { input, recipients });
  if (errors.length) throw new Error(`Page errors: ${errors.join('; ')}`);
  if (result.count !== photos.length * recipients.length) throw new Error('Unexpected proof count. Use photo inputs only.');
  await writeFile(output, Buffer.from(result.b64, 'base64'), { flag: 'wx' });
  console.log(`Wrote ${result.count} proofs to ${output}`);
} finally {
  await browser.close();
}
