import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';

import { startDev } from '../../src/dev.js';

const CONFIG = `sites:
  - id: lathe
    baseUrl: https://example.org
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Lathe
    contentDir: content
    blogs:
      - { id: journal, dir: content/journal, prefix: journal }
`;

/**
 * Playwright is optional: the test skips when the package or a browser is missing.
 *
 * @returns {Promise<any>} The browser, or null.
 */
async function launch() {
  for (const name of ['playwright', 'playwright-core']) {
    try {
      const module = await import(name);
      return await (module.default ?? module).chromium.launch();
    } catch {
      // Try the next package.
    }
  }
  return null;
}

/** Runs in the page: drops the files on the source pane. */
const DROP = `(list) => {
  const transfer = new DataTransfer();
  for (const item of list) {
    const bytes = Uint8Array.from(atob(item.bytes), (c) => c.charCodeAt(0));
    transfer.items.add(new File([bytes], item.name, { type: 'image/png' }));
  }
  const target = document.querySelector('#source');
  for (const type of ['dragenter', 'dragover', 'drop']) {
    target.dispatchEvent(new DragEvent(type, { dataTransfer: transfer, bubbles: true, cancelable: true }));
  }
}`;

/** @type {string | undefined} */
let dir;
/** @type {import('../../src/dev.js').RunningDev | undefined} */
let dev;
/** @type {any} */
let browser;
let editorUrl = '';

before(async () => {
  browser = await launch();
  if (!browser) return;
  dir = mkdtempSync(join(tmpdir(), 'coffer-e2e-'));
  writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
  const post = join(dir, 'content/journal/dovetails');
  mkdirSync(post, { recursive: true });
  writeFileSync(join(post, 'index.md'), '---\ntitle: Dovetails\ndate: 2026-05-01\n---\n\nText.\n');
  /** @type {string[]} */
  const lines = [];
  dev = await startDev({
    cwd: dir,
    port: 0,
    edit: true,
    io: { out: (text) => void lines.push(text), err: () => {} },
  });
  const line = lines.join('').split('\n').find((text) => text.includes('editor: ')) ?? '';
  editorUrl = line.slice(line.indexOf('editor: ') + 'editor: '.length).trim();
});

after(async () => {
  await browser?.close();
  await dev?.close();
  if (dir) rmSync(dir, { recursive: true, force: true });
  if (dir) assert.equal(existsSync(dir), false);
});

test('dropping two images and inserting a carousel shows it in the preview', async (t) => {
  if (!browser) return t.skip('Playwright is not installed');
  const png = async (/** @type {string} */ background) =>
    (await sharp({ create: { width: 64, height: 48, channels: 3, background } }).png().toBuffer()).toString('base64');
  const files = [
    { name: 'one.png', bytes: await png('#cc3333') },
    { name: 'two.png', bytes: await png('#33cc33') },
  ];
  const page = await browser.newPage();
  try {
    await page.goto(editorUrl.replace('/?token', '/journal/dovetails/?token'));
    await page.waitForSelector('#source .cm-content');
    await page.evaluate(DROP, files);
    const cards = page.locator('.deck-card[data-name]');
    await cards.nth(1).waitFor();
    await cards.nth(0).click();
    await cards.nth(1).click({ modifiers: ['Control'] });
    await page.click('[data-deck-insert]');
    const dialog = page.locator('dialog.insert-dialog');
    await dialog.waitFor();
    const alts = dialog.getByLabel('Alt text');
    await alts.nth(0).fill('A red square.');
    await alts.nth(1).fill('A green square.');
    await dialog.getByRole('button', { name: 'Insert', exact: true }).click();
    await page.locator('#source .cm-content', { hasText: ':::carousel' }).waitFor();
    const frame = page.frameLocator('#preview');
    await frame.locator('section.carousel img').first().waitFor({ timeout: 30000 });
    assert.equal(await frame.locator('section.carousel .carousel-slide').count(), 2);
    await page.waitForFunction("/Saved/.test(document.getElementById('status')?.textContent ?? '')");
    const saved = readFileSync(join(/** @type {string} */ (dir), 'content/journal/dovetails/index.md'), 'utf8');
    assert.match(saved, /:::carousel/);
    assert.match(saved, /A red square\./);
    assert.match(saved, /A green square\./);
  } finally {
    await page.close();
  }
});
