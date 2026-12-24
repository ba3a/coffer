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

/** Opens the editing page of a post. The first address sets the cookie. @param {any} page @param {string} slug */
async function open(page, slug) {
  await page.goto(editorUrl);
  await page.goto(new URL(`/__coffer/edit/blogs/journal/post/${slug}`, editorUrl).href);
}

test('dropping two images and inserting a carousel shows it in the preview', async (t) => {
  if (!browser) return t.skip('Playwright is not installed');
  const png = async (/** @type {string} */ background) =>
    (await sharp({ create: { width: 64, height: 48, channels: 3, background } }).png().toBuffer()).toString('base64');
  const files = [
    { name: 'one.png', bytes: await png('#cc3333') },
    { name: 'two.png', bytes: await png('#33cc33') },
  ];
  const page = await browser.newPage();
  page.setDefaultTimeout(15000);
  try {
    await open(page, 'dovetails');
    await page.waitForSelector('#source .cm-content');
    await page.evaluate(`(${DROP})(${JSON.stringify(files)})`);
    const cards = page.locator('.deck-card[data-name]');
    await cards.nth(1).waitFor();
    // The wheel over the cards scrolls them sideways.
    await page.setViewportSize({ width: 700, height: 720 });
    await page.addStyleTag({ content: '.deck-cards { max-width: 150px; }' });
    await cards.nth(0).hover();
    await page.mouse.wheel(0, 60);
    await page.waitForFunction("document.querySelector('[data-deck-cards]').scrollLeft > 0");
    await page.mouse.wheel(0, -60);
    // The Carousel button asks for the images: plain clicks add them.
    await page.getByRole('button', { name: 'Carousel', exact: true }).click();
    assert.equal(await page.getByRole('button', { name: 'Create carousel (0)' }).isDisabled(), true);
    await cards.nth(0).click();
    await cards.nth(1).click();
    assert.deepEqual(await page.locator('.deck-order').allTextContents(), ['1', '2']);
    await page.getByRole('button', { name: 'Create carousel (2)' }).click();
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

test('the form picks and adds tags, sets a typed field, and gives the post another slug', async (t) => {
  if (!browser) return t.skip('Playwright is not installed');
  const journal = join(/** @type {string} */ (dir), 'content/journal');
  mkdirSync(join(journal, 'planes'), { recursive: true });
  writeFileSync(join(journal, 'planes/index.md'), '---\ntitle: Planes\ndate: 2026-04-01\ntags: [workshop/tools, joinery]\n---\n\nText.\n');
  mkdirSync(join(journal, 'saws'), { recursive: true });
  writeFileSync(join(journal, 'saws/index.md'), '---\ntitle: Saws\ndate: 2026-04-02\n---\n\nText.\n');
  const file = (/** @type {string} */ slug) => join(journal, slug, 'index.md');
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  /** @type {string[]} */
  const errors = [];
  page.on('pageerror', (/** @type {Error} */ error) => errors.push(error.message));
  const ready = () => page.waitForFunction("document.querySelector('[data-field=title]')?.disabled === false");
  try {
    await open(page, 'saws');
    await ready();
    const tags = page.getByRole('combobox', { name: 'Tags' });
    await tags.click();
    assert.deepEqual(await page.locator('.token-name:visible').allTextContents(), ['joinery', 'workshop', 'workshop/tools']);
    // A part of a path finds the tag; the arrow chooses it.
    await tags.pressSequentially('tool');
    await tags.press('ArrowDown');
    await tags.press('Enter');
    // A new tag, and one that is typed in another case.
    await tags.pressSequentially('sharp things,JOINERY');
    await page.getByRole('button', { name: 'Add time' }).click();
    await page.click('[data-fm-extra] > summary');
    await page.selectOption('[data-field="location"]', 'strip');
    await page.locator('#source .cm-content', { hasText: 'location: strip' }).waitFor();
    await page.locator('#source .cm-content', { hasText: '[workshop/tools, sharp things, joinery]' }).waitFor();

    await page.fill('#fm-id', 'saw-notes');
    await page.getByRole('button', { name: 'Rename', exact: true }).click();
    await page.waitForURL(/\/post\/saw-notes$/);
    await ready();
    assert.equal(existsSync(join(journal, 'saws')), false);
    const saved = readFileSync(file('saw-notes'), 'utf8');
    assert.equal(
      saved,
      '---\ntitle: Saws\ndate: 2026-04-02 00:00\ntags: [workshop/tools, sharp things, joinery]\nlocation: strip\naliases: [saws]\n---\n\nText.\n',
    );
    // A chip goes away with its button.
    await page.getByRole('button', { name: 'Remove joinery' }).click();
    await page.locator('#source .cm-content', { hasText: 'tags: [workshop/tools, sharp things]' }).waitFor();
    assert.deepEqual(errors, []);
  } finally {
    await page.close();
  }
});

test('the form of a new post offers the tags of the blog', async (t) => {
  if (!browser) return t.skip('Playwright is not installed');
  const page = await browser.newPage();
  page.setDefaultTimeout(8000);
  try {
    await page.goto(editorUrl);
    await page.click('#new-post > summary');
    await page.fill('[name="title"]', 'Glue');
    const tags = page.getByRole('combobox', { name: 'Tags' });
    await tags.click();
    await page.getByRole('option', { name: 'workshop/tools' }).click();
    await page.fill('[name="value:date"]', '2026-05-02T10:30');
    await page.getByRole('button', { name: 'Create' }).click();
    await page.waitForURL(/\/post\/glue$/);
    const saved = readFileSync(join(/** @type {string} */ (dir), 'content/journal/glue/index.md'), 'utf8');
    assert.match(saved, /tags: \[workshop\/tools\]/);
    assert.match(saved, /date: 2026-05-02 10:30/);
  } finally {
    await page.close();
  }
});
