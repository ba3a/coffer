import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mountPaneTabs } from '../../src/editor/assets/pane-tabs.js';
import { ACCEPT_ATTRIBUTE } from '../../src/editor/names.js';

const read = (/** @type {string} */ path) => readFileSync(fileURLToPath(new URL(`../../src/editor/${path}`, import.meta.url)), 'utf8');
const narrow = () => read('assets/editor.css').split('Narrow screens')[1];

test('the narrow layout stacks the panes and cannot scroll sideways', () => {
  const css = narrow();
  assert.match(css, /@media \(max-width: 40rem\)/);
  assert.match(css, /overflow-x: hidden/);
  assert.match(css, /\.panes \{ flex: none; flex-direction: column; \}/);
  assert.match(css, /\.panes > \.splitter \{ display: none; \}/);
  assert.doesNotMatch(css, /[^-]width: \d+(px|rem)/);
  assert.match(css, /\.deck-cards \{[^}]*flex-wrap: wrap/);
});

test('the preview is reachable by a tab on a narrow screen', () => {
  const css = narrow();
  assert.match(css, /\.pane-tabs \{ display: none; \}/);
  assert.match(css, /\.panes\[data-pane="source"\] > \.preview-pane \{ display: none; \}/);
  assert.match(css, /\.panes\[data-pane="preview"\] > \.source \{ display: none; \}/);
  const routes = read('routes.js');
  assert.match(routes, /data-pane-tab="source"/);
  assert.match(routes, /data-pane-tab="preview"/);
  assert.match(css, /\.panes\[data-pane="preview"\]\.no-preview > \.preview-pane \{ display: flex/);
  assert.match(read('assets/editor.js'), /mountPaneTabs\(document, panes\)/);
  execFileSync(process.execPath, ['--check', fileURLToPath(new URL('../../src/editor/assets/editor.js', import.meta.url))]);
});

test('dialogs fit the screen and controls are touch sized', () => {
  const css = narrow();
  assert.match(css, /\.insert-dialog, \.location-panel, \.publish-dialog \{[^}]*max-width: calc\(100vw - 1rem\)[^}]*max-height: calc\(100vh - 1rem\)/);
  assert.match(css, /min-height: 2\.75rem/);
});

test('the file picker accepts photos so a phone opens its library', () => {
  assert.match(read('routes.js'), /data-deck-input multiple hidden accept="\$\{ACCEPT_ATTRIBUTE\}"/);
  assert.match(ACCEPT_ATTRIBUTE, /^image\/jpeg,image\/png,image\/apng,image\/webp,image\/gif,image\/heic,image\/heif,/);
});

test('a tab click shows its pane and marks the tab pressed', () => {
  const makeTab = (/** @type {string} */ name) => {
    /** @type {Record<string, string>} */
    const attrs = { 'aria-pressed': String(name === 'source') };
    /** @type {(() => void)[]} */
    const handlers = [];
    return {
      dataset: { paneTab: name },
      attrs,
      handlers,
      setAttribute: (/** @type {string} */ k, /** @type {string} */ v) => { attrs[k] = v; },
      addEventListener: (/** @type {string} */ _t, /** @type {() => void} */ h) => { handlers.push(h); },
    };
  };
  const source = makeTab('source');
  const preview = makeTab('preview');
  const panes = { dataset: /** @type {Record<string, string | undefined>} */ ({ pane: 'source' }) };
  mountPaneTabs(({ querySelectorAll: () => [source, preview] }), panes);
  preview.handlers[0]();
  assert.equal(panes.dataset.pane, 'preview');
  assert.equal(preview.attrs['aria-pressed'], 'true');
  assert.equal(source.attrs['aria-pressed'], 'false');
  source.handlers[0]();
  assert.equal(panes.dataset.pane, 'source');
  assert.equal(source.attrs['aria-pressed'], 'true');
});
