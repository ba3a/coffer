// Makes the editor and site screenshots of the starter posts again: `node scripts/screenshots.js`.
// It needs Playwright with its Chromium, which is not a dependency. See docs/starter-content.md.
import { mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

import { buildSites } from '../src/build.js';
import { loadConfig } from '../src/config.js';
import { startDev } from '../src/dev.js';
import { runInit } from '../src/init/command.js';

/** Widest screenshot that is stored. */
export const MAX_WIDTH = 1200;

const POSTS_DIR = fileURLToPath(new URL('../templates/site/content/blog/', import.meta.url));

const EDITOR = '/__coffer/edit/';

/** The made-up post that the screenshots show, and one with a warning for the list of problems. */
const BOX = 'a-box-of-walnut';
const BOWL = 'a-walnut-bowl';

/**
 * @typedef {object} Io
 * @property {(text: string) => void} out
 * @property {(text: string) => void} err
 */

/**
 * @typedef {object} Shot
 * @property {string} post Folder of the starter post that gets the picture.
 * @property {string} file File name in that folder.
 * @property {'editor' | 'site'} kind
 * @property {number} width Width of the browser window.
 * @property {number} height Height of the browser window.
 * @property {{ x: number, y: number, width: number, height: number }} [clip] The region of the window to
 *   capture, when `open` returns the page.
 * @property {(page: any, base: string) => Promise<any>} open Brings the page to the state to capture, and
 *   returns what to capture: the page, or one element of it.
 */

/**
 * Loads every picture of the page and of its preview, also those that wait to be scrolled to.
 *
 * @param {any} page
 */
async function loadImages(page) {
  await page.evaluate(`Promise.all(
    [document, ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument)]
      .flatMap((shown) => [...(shown?.images ?? [])])
      .map((image) => { image.loading = 'eager'; return image.decode().catch(() => {}); }),
  )`);
}

/**
 * @param {any} page
 * @param {string} base
 * @param {string} slug
 * @returns {Promise<void>} Resolves when the editor shows the text, the deck and the preview of the post.
 */
async function openEditor(page, base, slug) {
  await page.goto(`${base}${EDITOR}blog/${slug}`);
  await page.waitForSelector('#source .cm-content');
  await page.waitForSelector('.deck-card[data-name]');
  await page.frameLocator('#preview').locator('article img').first().waitFor();
  await loadImages(page);
}

// The pictures of one carousel need one shape, or the lower ones leave blank areas below them.
// The carousel of "Add photos" is 5 to 4.

/** @type {readonly Shot[]} */
export const SHOTS = Object.freeze([
  {
    post: 'start-here',
    file: 'editor-posts.webp',
    kind: 'editor',
    width: 1000,
    height: 700,
    open: async (page, base) => {
      await page.goto(`${base}${EDITOR}`);
      await page.waitForSelector('.documents .document');
      return page;
    },
  },
  {
    post: 'start-here',
    file: 'editor-post.webp',
    kind: 'editor',
    width: 1200,
    height: 800,
    open: async (page, base) => {
      await openEditor(page, base, BOX);
      return page;
    },
  },
  {
    post: 'start-here',
    file: 'site-blog.webp',
    kind: 'site',
    width: 1000,
    height: 700,
    open: async (page, base) => {
      await page.goto(`${base}/blog/`);
      await loadImages(page);
      return page;
    },
  },
  {
    post: 'write-a-post',
    file: 'new-post.webp',
    kind: 'editor',
    width: 800,
    height: 700,
    open: async (page, base) => {
      await page.goto(`${base}${EDITOR}`);
      await page.locator('#new-post summary').click();
      await page.locator('#new-post input[name="title"]').fill('A shelf of ash');
      const tags = page.locator('#new-post').getByRole('combobox', { name: 'Tags' });
      await tags.fill('workshop/shelves');
      await tags.press('Enter');
      // The open list would cover the fields below.
      await tags.press('Escape');
      return page.locator('#new-post');
    },
  },
  {
    post: 'add-photos',
    file: 'deck.webp',
    kind: 'editor',
    width: 1200,
    height: 722,
    // The text with the deck under it, below the form.
    clip: { x: 0, y: 234, width: 590, height: 472 },
    open: async (page, base) => {
      await openEditor(page, base, BOX);
      return page;
    },
  },
  {
    post: 'add-photos',
    file: 'insert-dialog.webp',
    kind: 'editor',
    width: 1000,
    height: 800,
    open: async (page, base) => {
      await openEditor(page, base, BOX);
      await page.locator('.deck-card[data-name="boards.jpg"]').click();
      await page.locator('.deck-card[data-name="clamps.jpg"]').click({ modifiers: ['Control'] });
      await page.locator('[data-deck-insert]').click();
      const dialog = page.locator('dialog.insert-dialog');
      await dialog.getByLabel('Alt text').nth(0).fill('Four walnut boards on a bench.');
      await dialog.getByLabel('Alt text').nth(1).fill('The glued box in two clamps.');
      await loadImages(page);
      // Filling the second field scrolled the list, which cut off the first picture.
      await dialog.locator('.insert-rows').evaluate((/** @type {{ scrollTop: number }} */ list) => {
        list.scrollTop = 0;
      });
      // The whole window: the dialog alone is much higher than it is wide.
      return page;
    },
  },
  {
    post: 'add-photos',
    file: 'site-carousel.webp',
    kind: 'site',
    width: 1000,
    height: 800,
    open: async (page, base) => {
      await page.goto(`${base}/blog/${BOX}/`);
      await page.waitForSelector('section.carousel img');
      await loadImages(page);
      return page;
    },
  },
  {
    post: 'what-your-photos-reveal',
    file: 'location-panel.webp',
    kind: 'editor',
    width: 800,
    height: 800,
    open: async (page, base) => {
      await openEditor(page, base, BOX);
      await page.locator('button[aria-label="Actions for walnut-box.jpg"]').click();
      await page.locator('.deck-card[data-name="walnut-box.jpg"] [data-action="location"]').click();
      const dialog = page.locator('dialog.location-panel');
      await dialog.locator('.location-choice').first().waitFor();
      return dialog;
    },
  },
  {
    post: 'when-something-fails',
    file: 'problems.webp',
    kind: 'editor',
    width: 1200,
    height: 800,
    open: async (page, base) => {
      await openEditor(page, base, BOWL);
      await page.waitForSelector('#problems:not([hidden])');
      return page.locator('#preview-pane');
    },
  },
]);

/**
 * Narrows a screenshot to `MAX_WIDTH` and compresses it. sharp copies no
 * metadata to its output unless asked to, so none is left.
 *
 * @param {Buffer} input
 * @returns {Promise<Buffer>} A WebP picture.
 */
export function processImage(input) {
  return sharp(input).autoOrient().resize({ width: MAX_WIDTH, withoutEnlargement: true }).webp({ quality: 80, effort: 6 }).toBuffer();
}

/**
 * @param {string} text What a page shows.
 * @param {string[]} secrets Tokens and local paths.
 * @returns {string[]} The secrets that the text holds, whatever the letter case and the path separator.
 */
export function findLeaks(text, secrets) {
  const plain = (/** @type {string} */ value) => value.replace(/\\/g, '/').toLowerCase();
  const shown = plain(text);
  // A very short value, such as the home folder `/`, would match any page.
  return secrets.filter((secret) => secret.length > 3 && shown.includes(plain(secret)));
}

/** Runs in the page: all text that a picture of it can show. */
const VISIBLE_TEXT = `[
  document.body.innerText,
  ...[...document.querySelectorAll('input, textarea, select')].map((field) => field.value),
  ...[...document.querySelectorAll('iframe')].map((frame) => frame.contentDocument?.body?.innerText ?? ''),
].join('\\n')`;

/**
 * Playwright is optional, as in test/editor/e2e.test.js.
 *
 * @param {(name: string) => Promise<any>} importer
 * @returns {Promise<any>} A running browser.
 * @throws {Error} With what to install.
 */
async function launchBrowser(importer) {
  /** @type {unknown} */
  let failure;
  for (const name of ['playwright', 'playwright-core']) {
    let module;
    try {
      module = await importer(name);
    } catch {
      continue;
    }
    try {
      return await (module.default ?? module).chromium.launch();
    } catch (error) {
      failure = error;
    }
  }
  if (failure === undefined) {
    throw new Error('Playwright is not installed. Run "npm install --no-save playwright" and "npx playwright install chromium", then start the script again.');
  }
  throw new Error(`Playwright cannot start a browser. Run "npx playwright install chromium", then start the script again.\n${describe(failure)}`);
}

/** @param {unknown} error */
const describe = (error) => (error instanceof Error ? error.message : String(error));

/**
 * A drawing in place of a photo, so that no real picture is needed.
 *
 * @param {string} file
 * @param {string} shapes SVG elements on a canvas of 1200 by 800.
 * @param {import('sharp').Exif} [exif]
 */
async function drawPhoto(file, shapes, exif) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800"><rect width="1200" height="800" fill="#d9cbb4"/>${shapes}</svg>`;
  const image = sharp(Buffer.from(svg));
  if (exif) image.withExif(exif);
  writeFileSync(file, await image.jpeg().toBuffer());
}

/**
 * Adds the made-up posts to a new site.
 *
 * @param {string} dir The site.
 */
export async function addDemoPosts(dir) {
  const box = join(dir, 'content/blog', BOX);
  const bowl = join(dir, 'content/blog', BOWL);
  mkdirSync(box, { recursive: true });
  mkdirSync(bowl, { recursive: true });
  writeFileSync(
    join(box, 'index.md'),
    `---
title: A box of walnut
date: 2026-03-14 18:30
tags: [workshop/boxes]
summary: One box, two evenings.
---

Four boards, some glue and two clamps.

:::carousel[The box, step by step]
![Four walnut boards on a bench.](boards.jpg)

![The glued box in two clamps.](clamps.jpg "Left overnight.")
:::
`,
  );
  const board = (/** @type {number} */ y) => `<rect x="150" y="${y}" width="900" height="110" rx="8" fill="#6b4428"/>`;
  await drawPhoto(join(box, 'boards.jpg'), [120, 270, 420, 570].map(board).join(''));
  await drawPhoto(
    join(box, 'clamps.jpg'),
    '<rect x="350" y="250" width="500" height="320" fill="#6b4428"/><rect x="280" y="300" width="640" height="40" fill="#555"/><rect x="280" y="480" width="640" height="40" fill="#555"/>',
  );
  // A made-up position in the middle of an ocean, for the location panel.
  await drawPhoto(
    join(box, 'walnut-box.jpg'),
    '<rect x="320" y="330" width="560" height="280" fill="#6b4428"/><polygon points="320,330 420,170 980,170 880,330" fill="#8a5c38"/>',
    { IFD3: { GPSLatitudeRef: 'N', GPSLatitude: '30/1 30/1 0/1', GPSLongitudeRef: 'W', GPSLongitude: '40/1 15/1 0/1' } },
  );
  // The empty alt text gives the warning that the list of problems shows.
  writeFileSync(join(bowl, 'index.md'), '---\ntitle: A walnut bowl\ndate: 2026-03-01\ntags: [workshop]\n---\n\nTurned from one block.\n\n![](bowl.jpg)\n');
  await drawPhoto(join(bowl, 'bowl.jpg'), '<path d="M300 330 H900 C880 560 760 640 600 640 C440 640 320 560 300 330 Z" fill="#6b4428"/>');
}

/**
 * Makes a new site with the made-up posts and builds it.
 *
 * @param {string} dir An empty or missing folder.
 * @throws {Error} When `init` or the build fails.
 */
export async function makeDemoSite(dir) {
  /** @type {string[]} */
  const errors = [];
  const io = { out: () => {}, err: (/** @type {string} */ text) => void errors.push(text) };
  if (runInit([dir, '--title', 'The example workshop'], io, {}) !== 0) throw new Error(`init failed:\n${errors.join('')}`);
  await addDemoPosts(dir);
  await buildSites(loadConfig({ cwd: dir }), { cwd: dir, out: 'dist' });
}

/**
 * Captures every shot from a running preview.
 *
 * @param {any} browser
 * @param {string} dir The demo site.
 * @param {Io} io
 * @returns {Promise<{ shot: Shot, bytes: Buffer }[]>}
 */
async function capture(browser, dir, io) {
  /** @type {string[]} */
  const lines = [];
  const dev = await startDev({
    cwd: dir,
    port: 0,
    edit: true,
    watch: false,
    // The output holds the editor token, so it is read here and not shown.
    io: { out: (text) => void lines.push(text), err: (text) => void lines.push(text) },
  });
  try {
    if (dev.phase() !== 'ready') throw new Error(`The preview did not build:\n${dev.lastError()}`);
    const link = /editor: (\S+)/.exec(lines.join(''))?.[1];
    if (link === undefined) throw new Error('The preview printed no editor link.');
    const base = new URL(link).origin;
    const token = /** @type {string} */ (new URL(link).searchParams.get('token'));
    const secrets = [token, dir, realpathSync(dir), tmpdir(), homedir()];

    const context = await browser.newContext({ locale: 'en-US', colorScheme: 'light', deviceScaleFactor: 1 });
    const page = await context.newPage();
    // The link with the token sets the cookie of the editor.
    await page.goto(link);
    /** @type {{ shot: Shot, bytes: Buffer }[]} */
    const taken = [];
    for (const shot of SHOTS) {
      const name = `${shot.post}/${shot.file}`;
      try {
        await page.setViewportSize({ width: shot.width, height: shot.height });
        const target = await shot.open(page, base);
        if (findLeaks(String(await page.evaluate(VISIBLE_TEXT)), secrets).length > 0) {
          throw new Error('the page shows a token or a local path');
        }
        taken.push({ shot, bytes: await processImage(await target.screenshot({ animations: 'disabled', clip: shot.clip })) });
      } catch (error) {
        throw new Error(`${name}: ${describe(error).replaceAll(token, '<token>')}`);
      }
      io.out(`captured ${name}\n`);
    }
    return taken;
  } finally {
    await dev.close();
  }
}

/**
 * @param {string[]} args
 * @param {object} [options] Replaced in tests.
 * @param {Io} [options.io]
 * @param {(name: string) => Promise<any>} [options.importer] Loads Playwright.
 * @param {string} [options.postsDir] The folder of the posts that get the pictures.
 * @returns {Promise<number>} 0 on success, 1 on failure, 2 for a usage error.
 */
export async function main(args, options = {}) {
  const io = options.io ?? { out: (text) => void process.stdout.write(text), err: (text) => void process.stderr.write(text) };
  if (args.length > 0) {
    io.err(`screenshots: unexpected argument "${args[0]}"\n`);
    return 2;
  }
  const postsDir = options.postsDir ?? POSTS_DIR;
  /** @type {any} */
  let browser;
  /** @type {string | undefined} */
  let temp;
  try {
    browser = await launchBrowser(options.importer ?? ((name) => import(name)));
    temp = mkdtempSync(join(tmpdir(), 'coffer-screenshots-'));
    const site = join(temp, 'site');
    await makeDemoSite(site);
    // Nothing is written until every shot is taken, so a failure leaves the old set.
    const taken = await capture(browser, site, io);
    for (const { shot, bytes } of taken) writeFileSync(join(postsDir, shot.post, shot.file), bytes);
    const total = taken.reduce((sum, { shot }) => sum + readFileSync(join(postsDir, shot.post, shot.file)).length, 0);
    io.out(`Wrote ${taken.length} screenshots, ${Math.ceil(total / 1024)} KB, in ${postsDir}\nLook at every picture before you commit it.\n`);
    return 0;
  } catch (error) {
    io.err(`screenshots: ${describe(error)}\n`);
    return 1;
  } finally {
    await browser?.close();
    if (temp) rmSync(temp, { recursive: true, force: true });
  }
}

if (process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exitCode = await main(process.argv.slice(2));
}
