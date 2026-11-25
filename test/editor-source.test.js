import { test } from 'node:test';
import assert from 'node:assert/strict';

import { undo, redo } from '@codemirror/commands';
import { createSourceState } from '../src/editor/assets/source.js';
import { createAutosave } from '../src/editor/assets/autosave.js';
import { findVendorFile } from '../src/editor/vendor.js';

/** A minimal view over a state: enough to run commands. */
function fakeView(/** @type {string} */ doc) {
  const view = {
    state: createSourceState(doc),
    dispatch(/** @type {any} */ ...specs) {
      view.state = view.state.update(...specs).state;
    },
  };
  return view;
}

function type(/** @type {ReturnType<typeof fakeView>} */ view, /** @type {string} */ text) {
  const at = view.state.doc.length;
  view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length }, userEvent: 'input.type' });
}

test('typed quotes, dashes and ellipses stay as typed', () => {
  const view = fakeView('');
  const typed = `"a" 'b' -- --- ... … “c”\r\n(x [y {z`;
  for (const char of typed) type(view, char);
  assert.equal(view.state.doc.toString(), typed);
});

test('the text of a loaded post is kept byte for byte', () => {
  const text = '---\ntitle: "T"\n---\n\nHe said "yes" -- then... left.\r\nLast line\n\n';
  assert.equal(createSourceState(text).doc.toString(), text);
});

test('undo works across an autosave', async () => {
  const view = fakeView('start');
  /** @type {string[]} */
  const saved = [];
  const autosave = createAutosave(
    {
      save: async (text) => {
        saved.push(text);
        return { status: 200, version: `v${saved.length + 1}` };
      },
      load: async () => ({ text: '', version: 'v1' }),
      onState: () => {},
    },
    { text: 'start', version: 'v1' },
  );
  type(view, ' one');
  autosave.change(view.state.doc.toString());
  await autosave.flush();
  assert.deepEqual(saved, ['start one']);
  assert.equal(undo(/** @type {any} */ (view)), true);
  assert.equal(view.state.doc.toString(), 'start');
  assert.equal(redo(/** @type {any} */ (view)), true);
  assert.equal(view.state.doc.toString(), 'start one');
});

test('the Markdown, search and history modules are served from node_modules', () => {
  for (const name of ['@codemirror/lang-markdown', '@codemirror/search', '@codemirror/commands', '@codemirror/view']) {
    assert.ok(findVendorFile(`vendor/${name}.js`), name);
  }
});
