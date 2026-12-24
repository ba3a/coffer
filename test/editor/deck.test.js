import { test } from 'node:test';
import assert from 'node:assert/strict';

import { bindDrop, bindPaste, bindPicker, carouselControl, createDeck, filesOf, hasFiles, markersOf, menuItems, pastedFiles, runMenuAction, sortCards, uploadName, videoMarkdown, wheelTarget } from '../../src/editor/assets/deck.js';
import { startDev } from '../../src/dev.js';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const CONFIG = `sites:
  - id: pro
    baseUrl: https://pro.example
    typography: { enabled: false }
    lang: en
    timezone: UTC
    title: Pro
    contentDir: content
    blogs:
      - { id: devlog, dir: content/devlog, prefix: devlog }
`;

/** @param {string} name @param {object} [extra] */
const card = (name, extra = {}) => ({ name, bytes: 1, width: 1, height: 1, used: [], cover: false, gps: false, ...extra });
/** @param {string} name */
const file = (name) => /** @type {File} */ (/** @type {unknown} */ ({ name }));

/** A deck whose server is a function of the file name. */
/**
 * @param {(f: File, name: string | undefined) => Promise<{ status: number, body: any }>} answer
 * @param {{ name: string, bytes: number, used?: number[] }[]} [videos]
 * @param {(name: string) => void} [onVideo]
 */
function setup(answer, videos = [], onVideo = () => {}) {
  /** @type {any[]} */
  const states = [];
  const deck = createDeck({
    onVideo,
    send: async (f, name, onProgress) => {
      onProgress(0.5);
      return answer(f, name);
    },
    load: async () => ({ images: [], videos }),
    onChange: (state) => states.push(structuredClone(state)),
  });
  return { deck, states };
}

test('cards sort unused first, then by name, and carry their markers', () => {
  const sorted = sortCards([card('b.jpg', { used: [3] }), card('z.jpg'), card('a.jpg', { used: [1] })]);
  assert.deepEqual(sorted.map((c) => c.name), ['z.jpg', 'a.jpg', 'b.jpg']);
  assert.deepEqual(markersOf(card('a.jpg', { used: [2], cover: true, gps: true })), ['used', 'cover', 'GPS']);
  assert.deepEqual(markersOf(card('a.jpg')), []);
});

test('picking, dropping and pasting add cards, one upload at a time', async () => {
  let active = 0;
  let most = 0;
  const { deck, states } = setup(async (/** @type {File} */ f) => {
    active += 1;
    most = Math.max(most, active);
    await new Promise((resolve) => setTimeout(resolve, 1));
    active -= 1;
    return { status: 201, body: card(f.name.toLowerCase()) };
  });
  await deck.add([file('B.JPG'), file('A.JPG')]);
  await deck.add([file('image.png')], { pasted: true });
  assert.equal(most, 1);
  assert.deepEqual(deck.state.cards.map((c) => c.name), ['a.jpg', 'b.jpg', 'image.png']);
  assert.equal(deck.state.uploads.length, 0);
  assert.ok(states.some((/** @type {any} */ s) => s.uploads.some((/** @type {any} */ u) => u.state === 'sending' && u.progress === 0.5)), 'progress per card');
  assert.ok(states.some((s) => s.uploads.length === 2 && s.uploads[1].state === 'queued'));
});

test('a pasted image with the browser name is sent without a name', () => {
  assert.equal(uploadName(file('image.png'), true), undefined);
  assert.equal(uploadName(file('image.png'), false), 'image.png');
  assert.equal(uploadName(file('IMG 4021.HEIC'), true), 'IMG 4021.HEIC');
});

test('a refused file shows its reason and the rest continue', async () => {
  const reason = 'notes.txt: this is not an image or video coffer accepts; coffer accepts JPEG, PNG, APNG, WebP, GIF and HEIC images and MP4 and WebM videos';
  const { deck } = setup(async (/** @type {File} */ f) =>
    f.name === 'notes.txt' ? { status: 415, body: { error: reason } } : { status: 201, body: card(f.name) },
  );
  await deck.add([file('a.jpg'), file('notes.txt'), file('b.jpg')]);
  assert.deepEqual(deck.state.cards.map((c) => c.name), ['a.jpg', 'b.jpg']);
  assert.deepEqual(deck.state.refusals.map((r) => r.message), [reason]);
  deck.dismiss(deck.state.refusals[0].id);
  assert.equal(deck.state.refusals.length, 0);
});

test('a failed request is a refusal and the queue goes on', async () => {
  const { deck } = setup(async (/** @type {File} */ f) => {
    if (f.name === 'x.jpg') throw new Error('network');
    return { status: 201, body: card(f.name) };
  });
  await deck.add([file('x.jpg'), file('y.jpg')]);
  assert.match(deck.state.refusals[0].message, /^x\.jpg: the upload failed/);
  assert.deepEqual(deck.state.cards.map((c) => c.name), ['y.jpg']);
});

test('a duplicate upload highlights the existing card without a second one', async () => {
  const { deck } = setup(async () => ({ status: 200, body: { ...card('dry-fit.jpg', { used: [4] }), existing: true } }));
  deck.state.cards = [card('dry-fit.jpg', { used: [4] }), card('other.jpg')];
  await deck.add([file('copy.jpg')]);
  assert.equal(deck.state.highlight, 'dry-fit.jpg');
  assert.equal(deck.state.cards.filter((c) => c.name === 'dry-fit.jpg').length, 1);
  deck.clearHighlight();
  assert.equal(deck.state.highlight, null);
});

test('videos are listed by name, not as cards', async () => {
  const { deck } = setup(async () => ({ status: 201, body: card('a.jpg') }), [{ name: 'walk.mp4', bytes: 9, used: [3] }, { name: 'tour.webm', bytes: 9 }]);
  await deck.refresh();
  assert.deepEqual(deck.state.cards, []);
  assert.deepEqual(deck.state.videos.map((video) => video.name), ['tour.webm', 'walk.mp4']);
  assert.equal(videoMarkdown('walk.mp4'), '::video{src="walk.mp4"}');
  assert.equal(videoMarkdown('a"b.mp4'), `::video{src='a"b.mp4'}`);
});

test('an uploaded video is listed and its ::video line is inserted, also for the same bytes', async () => {
  /** @type {string[]} */
  const inserted = [];
  const { deck } = setup(
    async (/** @type {File} */ f) =>
      f.name === 'copy.mp4'
        ? { status: 200, body: { kind: 'video', name: 'walk.mp4', bytes: 9, used: [], existing: true } }
        : { status: 201, body: { kind: 'video', name: f.name, bytes: 9, used: [], existing: false } },
    [],
    (name) => inserted.push(name),
  );
  await deck.add([file('walk.mp4'), file('a.webm'), file('copy.mp4')]);
  assert.deepEqual(inserted, ['walk.mp4', 'a.webm', 'walk.mp4']);
  assert.deepEqual(deck.state.videos, [
    { name: 'a.webm', bytes: 9, used: [] },
    { name: 'walk.mp4', bytes: 9, used: [] },
  ]);
  assert.deepEqual(deck.state.cards, []);
  assert.equal(deck.state.highlight, 'walk.mp4');
  assert.deepEqual(deck.state.refusals, []);
});

test('a video over the size limit is listed, inserted and its warning is shown', async () => {
  /** @type {string[]} */
  const inserted = [];
  const warning = 'big.mp4 is 30 bytes, over the limit of 20 bytes (site setting maxMediaFileBytes; raise it, set it to null, or make the file smaller). The file is saved, but the build fails while a text uses it.';
  const { deck } = setup(async () => ({ status: 201, body: { kind: 'video', name: 'big.mp4', bytes: 30, used: [], existing: false, warning } }), [], (name) => inserted.push(name));
  await deck.add([file('big.mp4')]);
  assert.deepEqual(inserted, ['big.mp4']);
  assert.deepEqual(deck.state.refusals.map((r) => r.message), [warning]);
});

test('a refused video is a refusal, not an entry, and inserts nothing', async () => {
  const reason = 'walk.mp4: this is not an MP4 file: its content does not start with an ftyp box';
  /** @type {string[]} */
  const inserted = [];
  const { deck } = setup(async () => ({ status: 415, body: { error: reason } }), [], (name) => inserted.push(name));
  await deck.add([file('walk.mp4')]);
  assert.deepEqual(deck.state.cards, []);
  assert.deepEqual(deck.state.videos, []);
  assert.deepEqual(inserted, []);
  assert.equal(deck.state.refusals[0].message, reason);
});

test('drag and paste data: only files count', () => {
  assert.equal(hasFiles({ types: ['text/plain', 'Files'] }), true);
  assert.equal(hasFiles({ types: ['text/plain'] }), false);
  assert.deepEqual(filesOf({ files: [file('a.png')] }).length, 1);
  assert.deepEqual(filesOf({ files: [] }), []);
  assert.deepEqual(filesOf(null), []);
});

test('the editor page has the deck, the picker and its script', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-deck-'));
  /** @type {import('../../src/dev.js').RunningDev | undefined} */
  let dev;
  try {
    mkdirSync(join(dir, 'content/devlog/p'), { recursive: true });
    writeFileSync(join(dir, 'coffer.yaml'), CONFIG);
    writeFileSync(join(dir, 'content/devlog/p/index.md'), '---\ntitle: P\ndate: 2026-01-10\n---\n\nBody.\n');
    /** @type {string[]} */
    const lines = [];
    dev = await startDev({
      configPath: join(dir, 'coffer.yaml'),
      port: 0,
      watch: false,
      edit: true,
      io: { out: (text) => lines.push(text), err: () => {} },
    });
    const url = dev.sites[0].url;
    const link = lines.join('').match(/editor: (\S+)/)?.[1] ?? '';
    const token = new URL(link).searchParams.get('token') ?? '';
    const login = await fetch(`${url}/__coffer/edit/?token=${token}`, { redirect: 'manual' });
    const cookie = (login.headers.get('set-cookie') ?? '').split(';')[0];
    const page = await (await fetch(`${url}/__coffer/edit/devlog/p`, { headers: { Cookie: cookie } })).text();
    for (const marker of ['id="deck"', 'data-deck-add', '+ Add images', 'data-deck-input', 'data-deck-cards', 'data-deck-videos', 'data-deck-refusals']) {
      assert.ok(page.includes(marker), marker);
    }
    const script = await fetch(`${url}/__coffer/edit/assets/deck.js`, { headers: { Cookie: cookie } });
    assert.equal(script.status, 200);
  } finally {
    await dev?.close();
    rmSync(dir, { recursive: true, force: true });
  }
});

test('a paste with text stays a text paste; an image alone is taken', () => {
  const png = file('image.png');
  assert.equal(pastedFiles({ files: [png], types: ['Files'] }).length, 1);
  assert.equal(pastedFiles({ files: [png], types: ['text/plain', 'text/html', 'Files'] }).length, 0);
  assert.equal(pastedFiles({ files: [], types: ['text/plain'] }).length, 0);
  assert.equal(pastedFiles(null).length, 0);
});

/** A fake event target that runs handlers on `fire`. */
function target() {
  /** @type {Record<string, ((e: any) => void)[]>} */
  const handlers = {};
  return {
    addEventListener: (/** @type {string} */ type, /** @type {(e: any) => void} */ fn) => (handlers[type] ??= []).push(fn),
    /** @param {string} type @param {any} [extra] */
    fire(type, extra = {}) {
      const event = { prevented: false, preventDefault() { this.prevented = true; }, ...extra };
      for (const fn of handlers[type] ?? []) fn(event);
      return event;
    },
  };
}

test('the drop, paste and picker handlers add files to the deck', () => {
  /** @type {any[]} */
  const added = [];
  const deck = { add: (/** @type {File[]} */ files, /** @type {any} */ options) => added.push({ names: files.map((f) => f.name), options }) };
  /** @type {boolean[]} */
  const dropping = [];
  const doc = target();
  bindDrop(doc, deck, { dropping: (on) => dropping.push(on) });
  bindPaste(doc, deck);

  assert.equal(doc.fire('dragover', { dataTransfer: { types: ['Files'] } }).prevented, true);
  assert.equal(doc.fire('dragover', { dataTransfer: { types: ['text/plain'] } }).prevented, false);
  const drop = doc.fire('drop', { dataTransfer: { types: ['Files'], files: [file('a.jpg')] } });
  assert.equal(drop.prevented, true);
  doc.fire('drop', { dataTransfer: { types: ['text/plain'], files: [] } });
  assert.deepEqual(added, [{ names: ['a.jpg'], options: undefined }]);
  assert.equal(dropping.at(-1), false);

  const paste = doc.fire('paste', { clipboardData: { types: ['Files'], files: [file('image.png')] } });
  assert.equal(paste.prevented, true);
  const textPaste = doc.fire('paste', { clipboardData: { types: ['text/plain', 'Files'], files: [file('image.png')] } });
  assert.equal(textPaste.prevented, false);
  assert.deepEqual(added[1], { names: ['image.png'], options: { pasted: true } });
  assert.equal(added.length, 2);

  const button = target();
  const input = Object.assign(target(), { files: [file('p.heic')], value: 'x', clicked: 0, click() { this.clicked += 1; } });
  bindPicker(/** @type {any} */ (input), button, deck);
  button.fire('click');
  assert.equal(input.clicked, 1);
  input.fire('change');
  assert.deepEqual(added[2], { names: ['p.heic'], options: undefined });
  assert.equal(input.value, '');
});

test('the Markdown pane skips a file drop and leaves it to the deck', async () => {
  const { skipFileDrop } = await import('../../src/editor/assets/source.js');
  let prevented = 0;
  const event = (/** @type {string[]} */ types) => ({ dataTransfer: { types }, preventDefault: () => prevented++ });
  assert.equal(skipFileDrop(event(['Files'])), true);
  assert.equal(prevented, 1);
  assert.equal(skipFileDrop(event(['text/plain'])), false);
  assert.equal(prevented, 1);
});

test('the card menu offers cover or remove-as-cover, and delete', () => {
  assert.deepEqual(menuItems(/** @type {any} */ ({ cover: false })).map((i) => i.id), ['cover', 'delete']);
  assert.deepEqual(menuItems(/** @type {any} */ ({ cover: true })).map((i) => i.id), ['uncover', 'delete']);
});

test('menu actions call the handlers, refresh, and show a rejection', async () => {
  /** @type {any[]} */
  const calls = [];
  const deck = { refuse: (/** @type {string} */ m) => calls.push(['refuse', m]), refresh: async () => calls.push(['refresh']) };
  const card = /** @type {any} */ ({ name: 'a.jpg' });
  const on = (/** @type {object} */ over = {}) => ({
    onCover: async (/** @type {string | null} */ n) => void calls.push(['cover', n]),
    onDelete: async (/** @type {string} */ n) => void calls.push(['delete', n]),
    confirm: () => true,
    ...over,
  });
  assert.equal(await runMenuAction(deck, card, 'cover', on()), true);
  assert.equal(await runMenuAction(deck, card, 'uncover', on()), true);
  assert.equal(await runMenuAction(deck, card, 'delete', on()), true);
  assert.deepEqual(calls, [['cover', 'a.jpg'], ['refresh'], ['cover', null], ['refresh'], ['delete', 'a.jpg'], ['refresh']]);
  calls.length = 0;
  assert.equal(await runMenuAction(deck, card, 'delete', on({ confirm: () => false })), false);
  assert.deepEqual(calls, []);
  const refused = on({ onDelete: async () => { throw new Error('used at line 3'); } });
  assert.equal(await runMenuAction(deck, card, 'delete', refused), false);
  assert.deepEqual(calls, [['refuse', 'used at line 3']]);
});

test('the wheel moves the strip sideways, and is left to the page at its ends', () => {
  const strip = { scrollLeft: 100, scrollWidth: 1000, clientWidth: 400 };
  const turn = (/** @type {object} */ event, at = strip) => wheelTarget({ deltaX: 0, deltaY: 0, deltaMode: 0, ...event }, at);
  assert.equal(turn({ deltaY: 120 }), 220);
  assert.equal(turn({ deltaY: -120 }), 0);
  assert.equal(turn({ deltaY: 3, deltaMode: 1 }), 220);
  assert.equal(turn({ deltaY: 1, deltaMode: 2 }), 500);
  assert.equal(turn({ deltaY: 5000 }), 600);
  assert.equal(turn({ deltaY: 120 }, { ...strip, scrollLeft: 600 }), undefined);
  assert.equal(turn({ deltaY: 120 }, { scrollLeft: 0, scrollWidth: 400, clientWidth: 400 }), undefined);
  assert.equal(turn({ deltaY: 120, ctrlKey: true }), undefined);
  assert.equal(turn({ deltaX: 50, deltaY: 10 }), undefined);
});

test('the Carousel button asks for two images or more', () => {
  const at = (/** @type {boolean} */ picking, /** @type {number} */ images, /** @type {number} */ selected) => carouselControl({ picking, images, selected });
  assert.deepEqual([at(false, 1, 0).disabled, at(false, 2, 0).disabled], [true, false]);
  assert.match(at(false, 1, 0).title, /needs two images/);
  assert.deepEqual([at(true, 3, 1).disabled, at(true, 3, 2).disabled, at(true, 3, 2).label], [true, false, 'Create carousel (2)']);
  assert.notEqual(at(true, 3, 0).hint, '');
});
