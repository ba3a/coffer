import { test } from 'node:test';
import assert from 'node:assert/strict';

import { AUTOSAVE_DELAY, createAutosave, formatTime, keepMine, statusText } from '../src/editor/assets/autosave.js';

/** A fake clock with the timer functions autosave needs. */
function clock() {
  let nextId = 1;
  /** @type {Map<number, { at: number, fn: () => void }>} */
  const timers = new Map();
  let time = 0;
  return {
    setTimer: /** @type {any} */ ((/** @type {() => void} */ fn, /** @type {number} */ ms) => {
      const id = nextId++;
      timers.set(id, { at: time + ms, fn });
      return id;
    }),
    clearTimer: /** @type {any} */ ((/** @type {number} */ id) => void timers.delete(id)),
    async advance(/** @type {number} */ ms) {
      time += ms;
      for (const [id, timer] of [...timers]) {
        if (timer.at <= time) {
          timers.delete(id);
          timer.fn();
        }
      }
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

/** A fake server holding one file. */
function server(/** @type {string} */ text) {
  const state = { text, version: 'v1', counter: 1, saves: /** @type {string[]} */ ([]) };
  return {
    state,
    disk(/** @type {string} */ next) {
      state.text = next;
      state.version = `v${++state.counter}`;
    },
    async load() {
      return { text: state.text, version: state.version };
    },
    async save(/** @type {string} */ body, /** @type {string} */ base) {
      if (base !== state.version) return { status: 409, version: state.version };
      state.text = body;
      state.version = `v${++state.counter}`;
      state.saves.push(body);
      return { status: 200, version: state.version, problems: [] };
    },
  };
}

/** @param {ReturnType<typeof server>} fake */
function setup(fake) {
  const time = clock();
  /** @type {import('../src/editor/assets/autosave.js').AutosaveState[]} */
  const states = [];
  const autosave = createAutosave(
    { save: fake.save, load: fake.load, onState: (state) => states.push(state), now: () => new Date(2026, 0, 5, 9, 7), ...time },
    { text: fake.state.text, version: fake.state.version },
  );
  return { autosave, states, time };
}

test('the status words', () => {
  assert.equal(formatTime(new Date(2026, 0, 5, 9, 7)), '09:07');
  assert.equal(statusText({ kind: 'saved', time: new Date(2026, 0, 5, 12, 41) }), 'Saved 12:41');
  assert.equal(statusText({ kind: 'saving' }), 'Saving…');
  assert.equal(statusText({ kind: 'error', reason: 'offline' }), 'Not saved: offline');
});

test('typing saves 1 s after the last change and shows the time', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  autosave.change('ab');
  await time.advance(AUTOSAVE_DELAY - 1);
  autosave.change('abc');
  await time.advance(AUTOSAVE_DELAY - 1);
  assert.deepEqual(fake.state.saves, []);
  await time.advance(1);
  assert.deepEqual(fake.state.saves, ['abc']);
  assert.deepEqual(states.map((state) => state.kind), ['saving', 'saved']);
  assert.equal(statusText(/** @type {any} */ (states.at(-1))), 'Saved 09:07');
});

test('flush saves at once and a change back to the saved text saves nothing', async () => {
  const fake = server('a');
  const { autosave, time } = setup(fake);
  autosave.change('b');
  await autosave.flush();
  assert.deepEqual(fake.state.saves, ['b']);
  autosave.change('c');
  autosave.change('b');
  await time.advance(AUTOSAVE_DELAY);
  assert.deepEqual(fake.state.saves, ['b']);
});

test('a network error shows the reason and the next change tries again', async () => {
  const fake = server('a');
  const time = clock();
  /** @type {any[]} */
  const states = [];
  let fail = true;
  const autosave = createAutosave(
    { save: async (...args) => (fail ? Promise.reject(new Error('offline')) : fake.save(args[0], args[1])), load: fake.load, onState: (s) => states.push(s), ...time },
    { text: 'a', version: 'v1' },
  );
  autosave.change('b');
  await time.advance(AUTOSAVE_DELAY);
  assert.equal(statusText(states.at(-1)), 'Not saved: offline');
  fail = false;
  autosave.change('bc');
  await time.advance(AUTOSAVE_DELAY);
  assert.deepEqual(fake.state.saves, ['bc']);
});

test('a change of the file on disk gives the conflict notice on the next save and stops autosave', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  fake.disk('changed elsewhere');
  autosave.change('mine');
  await time.advance(AUTOSAVE_DELAY);
  assert.equal(states.at(-1)?.kind, 'conflict');
  assert.equal(autosave.stopped, true);
  assert.equal(fake.state.text, 'changed elsewhere');
  autosave.change('mine more');
  await time.advance(AUTOSAVE_DELAY * 3);
  assert.equal(fake.state.text, 'changed elsewhere');
  assert.equal(states.filter((state) => state.kind === 'saving').length, 1);
});

test('Load the version on disk takes the disk text and keeps mine', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  fake.disk('disk text');
  autosave.change('my text');
  await time.advance(AUTOSAVE_DELAY);
  const { mine, disk } = await autosave.loadDisk();
  assert.equal(mine, 'my text');
  assert.equal(disk, 'disk text');
  assert.equal(states.at(-1)?.kind, 'saved');
  autosave.change('disk text, edited');
  await time.advance(AUTOSAVE_DELAY);
  assert.deepEqual(fake.state.saves, ['disk text, edited']);
});

test('Overwrite it with mine writes my text over the disk version', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  fake.disk('disk text');
  autosave.change('my text');
  await time.advance(AUTOSAVE_DELAY);
  await autosave.overwrite();
  assert.equal(fake.state.text, 'my text');
  assert.equal(states.at(-1)?.kind, 'saved');
  assert.equal(autosave.stopped, false);
});

test('Overwrite meeting another change shows the notice again', async () => {
  const fake = server('a');
  const time = clock();
  /** @type {any[]} */
  const states = [];
  const autosave = createAutosave(
    {
      save: fake.save,
      load: async () => {
        const seen = await fake.load();
        fake.disk('third');
        return seen;
      },
      onState: (state) => states.push(state),
      ...time,
    },
    { text: 'a', version: 'v1' },
  );
  fake.disk('disk');
  autosave.change('mine');
  await time.advance(AUTOSAVE_DELAY);
  await autosave.overwrite();
  assert.equal(states.at(-1).kind, 'conflict');
  assert.equal(fake.state.text, 'third');
});

test('the side panel keeps earlier text when a second conflict loads the disk again', () => {
  assert.equal(keepMine('', 'first'), 'first');
  assert.equal(keepMine('first', 'first'), 'first');
  assert.equal(keepMine('first', ''), 'first');
  const both = keepMine('first', 'second');
  assert.ok(both.startsWith('first'));
  assert.ok(both.endsWith('second'));
});

test('a flush with keepalive during a running save sends the newer text with keepalive', async () => {
  const fake = server('a');
  const time = clock();
  /** @type {boolean[]} */
  const flags = [];
  /** @type {(() => void) | undefined} */
  let release;
  const autosave = createAutosave(
    {
      save: async (body, base, options) => {
        flags.push(options.keepalive);
        if (flags.length === 1) await new Promise((resolve) => (release = /** @type {any} */ (resolve)));
        return fake.save(body, base);
      },
      load: fake.load,
      onState: () => {},
      ...time,
    },
    { text: 'a', version: 'v1' },
  );
  autosave.change('b');
  const first = autosave.flush();
  autosave.change('bc');
  const second = autosave.flush({ keepalive: true });
  /** @type {() => void} */ (release)();
  await Promise.all([first, second]);
  assert.deepEqual(fake.state.saves, ['b', 'bc']);
  assert.deepEqual(flags, [false, true]);
});

test('a keepalive request that fails is sent again as a normal request', async () => {
  const fake = server('a');
  const time = clock();
  /** @type {boolean[]} */
  const flags = [];
  const autosave = createAutosave(
    {
      save: async (body, base, options) => {
        flags.push(options.keepalive);
        if (options.keepalive) throw new Error('body too large');
        return fake.save(body, base);
      },
      load: fake.load,
      onState: () => {},
      ...time,
    },
    { text: 'a', version: 'v1' },
  );
  autosave.change('b');
  await autosave.flush({ keepalive: true });
  assert.deepEqual(fake.state.saves, ['b']);
  assert.deepEqual(flags, [true, false]);
});

test('a report of an external edit shows the conflict notice at once, without a save', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  fake.disk('changed elsewhere');
  await autosave.diskChanged({ state: 'file', version: fake.state.version });
  assert.equal(states.at(-1)?.kind, 'conflict');
  assert.equal(autosave.stopped, true);
  assert.deepEqual(fake.state.saves, []);
  // Autosave stays stopped; the text is not written over the disk.
  autosave.change('mine');
  await time.advance(AUTOSAVE_DELAY * 2);
  assert.equal(fake.state.text, 'changed elsewhere');
});

test('the report of the editor own save shows nothing', async () => {
  const fake = server('a');
  const { autosave, states } = setup(fake);
  autosave.change('b');
  await autosave.flush();
  await autosave.diskChanged({ state: 'file', version: fake.state.version });
  assert.deepEqual(states.map((state) => state.kind), ['saving', 'saved']);
  assert.equal(autosave.stopped, false);
});

test('a report that arrives while the own save runs waits for it', async () => {
  const fake = server('a');
  const { autosave, states } = setup(fake);
  autosave.change('b');
  const saving = autosave.flush();
  // The watcher is quicker than the answer of the save.
  const reported = autosave.diskChanged({ state: 'file', version: 'v2' });
  await Promise.all([saving, reported]);
  assert.equal(autosave.stopped, false);
  assert.ok(!states.some((state) => state.kind === 'conflict'));
});

test('a stale report is checked against the disk before the notice shows', async () => {
  const fake = server('a');
  const { autosave, states } = setup(fake);
  autosave.change('b');
  await autosave.flush();
  await autosave.diskChanged({ state: 'file', version: 'v1' });
  assert.ok(!states.some((state) => state.kind === 'conflict'));
});

test('a deleted file keeps the text and Save as new file writes it back', async () => {
  const fake = server('a');
  const time = clock();
  /** @type {import('../src/editor/assets/autosave.js').AutosaveState[]} */
  const states = [];
  /** @type {string[]} */
  const restored = [];
  const autosave = createAutosave(
    {
      save: fake.save,
      load: fake.load,
      restore: async (text) => {
        restored.push(text);
        return { status: 200, version: 'v9' };
      },
      onState: (state) => states.push(state),
      now: () => new Date(2026, 0, 5, 9, 7),
      ...time,
    },
    { text: 'a', version: 'v1' },
  );
  autosave.change('my edit');
  await autosave.diskChanged({ state: 'missing', reason: 'The post file was deleted.' });
  assert.deepEqual(states.at(-1), { kind: 'missing', reason: 'The post file was deleted.' });
  assert.equal(statusText(/** @type {any} */ (states.at(-1))), 'Not saved: The post file was deleted.');
  assert.equal(autosave.stopped, true);
  // No save goes to a file that is gone.
  await time.advance(AUTOSAVE_DELAY * 2);
  assert.deepEqual(fake.state.saves, []);
  autosave.change('my edit, more');
  await autosave.saveAsNew();
  assert.deepEqual(restored, ['my edit, more']);
  assert.equal(states.at(-1)?.kind, 'saved');
  assert.equal(autosave.stopped, false);
  // Later saves are based on the new file.
  fake.state.version = 'v9';
  autosave.change('after');
  await autosave.flush();
  assert.deepEqual(fake.state.saves, ['after']);
});

test('Save as new file shows the conflict notice when a file is back with other content', async () => {
  const fake = server('a');
  const states = /** @type {any[]} */ ([]);
  const autosave = createAutosave(
    { save: fake.save, load: fake.load, restore: async () => ({ status: 409, version: 'v7' }), onState: (state) => states.push(state), ...clock() },
    { text: 'a', version: 'v1' },
  );
  await autosave.diskChanged({ state: 'missing', reason: 'gone' });
  await autosave.saveAsNew();
  assert.equal(states.at(-1).kind, 'conflict');
  assert.equal(autosave.stopped, true);
});

test('after adopt, a page that its own publish stopped saves again', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  // Publish writes the file, the watcher reports it, then publish fails and restores the file.
  fake.disk('a without draft');
  await autosave.diskChanged({ state: 'file', version: fake.state.version });
  assert.equal(autosave.stopped, true);
  fake.disk('a');
  await autosave.adopt('a', fake.state.version);
  assert.equal(autosave.stopped, false);
  assert.equal(states.at(-1)?.kind, 'saved');
  autosave.change('a, fixed');
  await time.advance(AUTOSAVE_DELAY);
  assert.deepEqual(fake.state.saves, ['a, fixed']);
  autosave.change('a, fixed again');
  await autosave.flush();
  assert.equal(fake.state.text, 'a, fixed again');
});

test('adopt shows the notice when another program changed the file after that request', async () => {
  const fake = server('a');
  const { autosave, states, time } = setup(fake);
  const version = fake.state.version;
  fake.disk('theirs');
  await autosave.adopt('a', version);
  assert.equal(states.at(-1)?.kind, 'conflict');
  autosave.change('mine');
  await time.advance(AUTOSAVE_DELAY);
  assert.equal(fake.state.text, 'theirs');
});

test('a save that ends after a conflict notice does not hide it', async () => {
  const fake = server('a');
  const time = clock();
  /** @type {any[]} */
  const states = [];
  /** @type {(() => void) | undefined} */
  let release;
  let reads = 0;
  const autosave = createAutosave(
    {
      save: async (body, base) => {
        const answer = await fake.save(body, base);
        await new Promise((resolve) => (release = /** @type {any} */ (resolve)));
        return answer;
      },
      load: async () => {
        // A save starts while the disk is read; it ends before the second read.
        if (reads++ === 0) {
          autosave.change('b');
          void autosave.flush();
          setImmediate(() => release?.());
        }
        return { text: 'theirs', version: 'other' };
      },
      onState: (state) => states.push(state),
      ...time,
    },
    { text: 'a', version: 'v1' },
  );
  await autosave.diskChanged({ state: 'file', version: 'other' });
  assert.equal(autosave.stopped, true);
  assert.equal(states.at(-1).kind, 'conflict');
});

test('a delete during a conflict shows the gone notice', async () => {
  const fake = server('a');
  const { autosave, states } = setup(fake);
  fake.disk('theirs');
  await autosave.diskChanged({ state: 'file', version: fake.state.version });
  await autosave.diskChanged({ state: 'missing', reason: 'gone' });
  assert.deepEqual(states.at(-1), { kind: 'missing', reason: 'gone' });
});

test('saveNow refuses while the text is not on disk, and says why', async () => {
  const fake = server('a');
  const time = clock();
  let fail = true;
  const autosave = createAutosave(
    { save: async (body, base) => (fail ? Promise.reject(new Error('offline')) : fake.save(body, base)), load: fake.load, onState: () => {}, ...time },
    { text: 'a', version: 'v1' },
  );
  autosave.change('b');
  await assert.rejects(autosave.saveNow(), { message: 'Not saved: offline. Resolve that first.' });
  fail = false;
  await autosave.saveNow();
  assert.deepEqual(fake.state.saves, ['b']);
  await autosave.diskChanged({ state: 'missing', reason: 'The file was deleted.' });
  await assert.rejects(autosave.saveNow(), { message: 'Not saved: The file was deleted. Resolve that first.' });
});

