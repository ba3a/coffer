import { mountSource } from './source.js';
import { directiveExtensions } from './directives.js';
import { isBareVideoAddress } from './engine/urls.js';
import { attachIfLoaded, createScrollKeeper, isTogglePreviewKey, splitRatio } from './preview.js';
import { createAutosave, keepMine, statusText } from './autosave.js';

const config = JSON.parse(document.getElementById('coffer-config').textContent);
const page = document.getElementById('editor');
const api = `/__coffer/edit/api/posts/${encodeURIComponent(page.dataset.blog)}/${encodeURIComponent(page.dataset.slug)}`;
const sourceParent = document.getElementById('source');
const status = document.getElementById('status');
const notice = document.getElementById('conflict');
const mineBox = document.getElementById('mine');
const gone = document.getElementById('gone');
const goneReason = document.getElementById('gone-reason');
const mineText = document.getElementById('mine-text');

async function load() {
  const response = await fetch(api, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return response.json();
}

async function save(text, baseVersion, options) {
  const response = await fetch(api, {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive: options.keepalive,
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ text, baseVersion }),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ...body };
}

async function restore(text) {
  const response = await fetch(`${api}/restore`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ text }),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ...body };
}

function show(state) {
  status.textContent = statusText(state);
  status.dataset.state = state.kind;
  notice.hidden = state.kind !== 'conflict';
  gone.hidden = state.kind !== 'missing';
  if (state.kind === 'missing') goneReason.textContent = state.reason;
}

function setBusy(busy) {
  for (const button of document.querySelectorAll('#conflict button, #gone button')) button.disabled = busy;
}

/** The preview iframe: scroll kept across reloads, resizable, hidden with Ctrl+\\. */
function setUpPreview() {
  const frame = /** @type {HTMLIFrameElement} */ (document.getElementById('preview'));
  const panes = /** @type {HTMLElement} */ (document.querySelector('.panes'));
  const splitter = /** @type {HTMLElement} */ (document.getElementById('splitter'));
  const keeper = createScrollKeeper();
  // The page in the frame reloads itself on the dev server's event stream; each load gets the old position back.
  const onKey = (event) => {
    if (!isTogglePreviewKey(event)) return;
    event.preventDefault();
    toggle();
  };
  const keyed = new WeakSet();
  // Used for the first document and for each reload; the key handler is added once per document.
  const attachFrame = () => {
    const win = frame.contentWindow;
    if (!win) return;
    keeper.attach(/** @type {any} */ (win));
    try {
      const doc = win.document;
      if (keyed.has(doc)) return;
      keyed.add(doc);
      // Ctrl+ also works while the focus is inside the preview.
      win.addEventListener('keydown', onKey);
    } catch {
      // A window that cannot be read keeps the browser's own behavior.
    }
  };
  frame.addEventListener('load', attachFrame);
  // The frame may have loaded before this code ran.
  attachIfLoaded(frame, attachFrame);
  const toggle = () => {
    panes.classList.toggle('no-preview');
  };
  const setRatio = (ratio) => panes.style.setProperty('--source-share', String(ratio));
  const move = (event) => {
    const box = panes.getBoundingClientRect();
    setRatio(splitRatio(event.clientX, box.left, box.width));
  };
  splitter.addEventListener('pointerdown', (event) => {
    splitter.setPointerCapture(event.pointerId);
    panes.classList.add('resizing');
    splitter.addEventListener('pointermove', move);
  });
  const stop = () => {
    panes.classList.remove('resizing');
    splitter.removeEventListener('pointermove', move);
  };
  splitter.addEventListener('pointerup', stop);
  splitter.addEventListener('pointercancel', stop);
  window.addEventListener('keydown', onKey);
}

try {
  setUpPreview();
  const initial = await load();
  let autosave;
  const source = mountSource({
    parent: sourceParent,
    doc: initial.text,
    extensions: directiveExtensions({
      known: config.directives,
      isVideoAddress: (paragraph) => isBareVideoAddress(paragraph, config.videoRules),
    }),
    onChange: (text) => autosave.change(text),
    onBlur: () => void autosave.flush(),
  });
  autosave = createAutosave({ save, load, restore, onState: show }, initial);

  // The server reports changes of the open file. EventSource reconnects by itself.
  const events = new EventSource(`${api}/events`);
  events.addEventListener('disk', (event) => {
    void autosave.diskChanged(JSON.parse(event.data));
  });
  document.getElementById('save-new').addEventListener('click', async () => {
    setBusy(true);
    try {
      await autosave.saveAsNew();
    } catch (error) {
      status.textContent = `Not saved: ${error.message}`;
    } finally {
      setBusy(false);
    }
  });

  window.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
      event.preventDefault();
      void autosave.flush();
    }
  });
  window.addEventListener('pagehide', () => void autosave.flush({ keepalive: true }));
  window.addEventListener('beforeunload', () => void autosave.flush({ keepalive: true }));

  document.getElementById('load-disk').addEventListener('click', async () => {
    setBusy(true);
    try {
      const { mine, disk } = await autosave.loadDisk();
      mineText.value = keepMine(mineText.value, mine);
      mineBox.hidden = false;
      source.setText(disk);
    } catch (error) {
      status.textContent = `Not saved: ${error.message}`;
    } finally {
      setBusy(false);
    }
  });
  document.getElementById('overwrite').addEventListener('click', async () => {
    setBusy(true);
    try {
      await autosave.overwrite();
    } catch (error) {
      status.textContent = `Not saved: ${error.message}`;
    } finally {
      setBusy(false);
    }
  });
  document.getElementById('mine-close').addEventListener('click', () => {
    mineBox.hidden = true;
  });
} catch (error) {
  status.textContent = `Not saved: ${error.message}`;
  status.dataset.state = 'error';
}
