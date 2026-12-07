#!/usr/bin/env node
/**
 * Watermark one photo for several recipients, headlessly, with Playwright.
 *
 *   npm i -D playwright && npx playwright install chromium
 *   node examples/agent-batch.mjs photo.jpg "Jamie" "Morgan"
 *
 * Writes <name>-proof.<ext> next to the input for each recipient.
 */
import { readFile, writeFile } from 'node:fs/promises';
import { basename, extname } from 'node:path';
import { chromium } from 'playwright';

const APP = process.env.WATERMARK_STUDIO_URL || 'https://bdunn77.github.io/watermark-studio/';
const [photo, ...recipients] = process.argv.slice(2);

if (!photo || !recipients.length) {
  console.error('usage: node agent-batch.mjs <photo.jpg> <recipient> [recipient...]');
  process.exit(1);
}

const bytes = await readFile(photo);
const browser = await chromium.launch();
const page = await browser.newPage();

// Collect page errors so a silent failure never looks like success.
const problems = [];
page.on('pageerror', err => problems.push(String(err)));

await page.goto(APP, { waitUntil: 'load' });
await page.evaluate(() => window.WatermarkStudio.ready);

const caps = await page.evaluate(() => window.WatermarkStudio.describe());
console.log('capabilities:', caps.methods.join(', '));

for (const recipient of recipients) {
  const result = await page.evaluate(async ({ b64, recipient }) => {
    const api = window.WatermarkStudio;
    const blob = await (await fetch('data:application/octet-stream;base64,' + b64)).blob();
    await api.load(blob);

    api.setProof({ client: recipient, project: 'Client proof' });
    api.setLayers([
      { kind: 'text', text: '{client} · {project}', layout: 'tile', size: 9, opacity: 32, angle: -30 },
      { kind: 'text', text: '{proof}', x: 50, y: 93, size: 3, opacity: 90, plate: true }
    ]);

    const out = await api.exportImage({ format: 'image/jpeg', quality: 0.9 });
    const buf = new Uint8Array(await out.blob.arrayBuffer());
    let binary = '';
    for (let i = 0; i < buf.length; i += 0x8000) {
      binary += String.fromCharCode.apply(null, buf.subarray(i, i + 0x8000));
    }
    return { filename: out.filename, mime: out.mime, b64: btoa(binary) };
  }, { b64: bytes.toString('base64'), recipient });

  const stem = basename(photo, extname(photo));
  const target = `${stem}-${recipient.replace(/[^a-z0-9]+/gi, '-').toLowerCase()}-proof.jpg`;
  await writeFile(target, Buffer.from(result.b64, 'base64'));
  console.log(`wrote ${target} (${result.mime})`);
}

await browser.close();
if (problems.length) {
  console.error('page errors:', problems);
  process.exit(1);
}
