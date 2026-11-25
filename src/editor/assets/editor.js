import { mountSource } from './source.js';
import { directiveExtensions } from './directives.js';
import { isBareVideoAddress } from './engine/urls.js';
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

try {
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
