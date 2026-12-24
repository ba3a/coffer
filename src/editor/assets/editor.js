import { mountSource } from './source.js';
import { directiveExtensions } from './directives.js';
import { isBareVideoAddress } from './engine/urls.js';
import { attachIfLoaded, createScrollKeeper, isTogglePreviewKey, splitRatio } from './preview.js';
import { collectMarks, connectDocument, createScrollSync } from './sync.js';
import { mountPaneTabs } from './pane-tabs.js';
import { showProblems } from './problems.js';
import { createAutosave, keepMine, statusText } from './autosave.js';
import { mountFrontMatterForm } from './front-matter-dom.js';
import { mountRename } from './rename-dom.js';
import { mountDeck } from './deck-dom.js';
import { thumbUrl } from './deck.js';
import { openInsertDialog } from './insert-dom.js';
import { openLocationPanel } from './location-panel-dom.js';
import { readPublishResponse } from './publish-dialog.js';
import { openPublishDialog } from './publish-dialog-dom.js';
import { imageWidgetExtensions, setImages } from './image-widgets.js';

const config = JSON.parse(document.getElementById('coffer-config').textContent);
const page = document.getElementById('editor');
const api = page.dataset.api;
const noun = page.dataset.noun;
const sourceParent = document.getElementById('source');
const status = document.getElementById('status');
const notice = document.getElementById('conflict');
const mineBox = document.getElementById('mine');
const gone = document.getElementById('gone');
const goneReason = document.getElementById('gone-reason');
const mineText = document.getElementById('mine-text');

async function load() {
  const response = await fetch(`${api}/document`, { credentials: 'same-origin' });
  if (!response.ok) throw new Error(`the server answered ${response.status}`);
  return response.json();
}

async function save(text, baseVersion, options) {
  const response = await fetch(`${api}/document`, {
    method: 'PUT',
    credentials: 'same-origin',
    keepalive: options.keepalive,
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ text, baseVersion }),
  });
  const body = await response.json().catch(() => ({}));
  return { status: response.status, ...body };
}

/**
 * Renames an image and rewrites its references on the server. The text in the
 * editor is saved first, so the server works on what the author sees.
 *
 * @param {string} name Path of the image below the post folder.
 * @param {string} to The new path.
 * @returns {Promise<string>} The new path.
 */
async function renameImage(name, to) {
  await form.flush();
  await autosave.saveNow();
  const response = await fetch(`${api}/images/${encodeURIComponent(name)}/rename`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ to: to.slice(to.lastIndexOf('/') + 1), baseVersion: autosave.version }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? (response.status === 409 ? 'The file changed on disk. Reload the editor.' : `The server answered ${response.status}`));
  autosave.adopt(body.text, body.version);
  source.setSavedText(body.text);
  void deckView.refresh();
  return body.name;
}

/**
 * Sets or removes the cover on the server. The text is saved first; the answer
 * carries the new text, and the form reads it again.
 *
 * @param {string | null} name
 */
async function setCover(name) {
  await form.flush();
  await autosave.saveNow();
  const response = await fetch(`${api}/cover`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ name, baseVersion: autosave.version }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? (response.status === 409 ? 'The file changed on disk. Reload the editor.' : `The server answered ${response.status}`));
  autosave.adopt(body.text, body.version);
  source.setSavedText(body.text);
  void form.load();
}

/**
 * Converts a flat post to a folder post. The text is saved first; the answer
 * carries the text with the moved references.
 */
async function convertDocument() {
  await form.flush();
  await autosave.saveNow();
  const response = await fetch(`${api}/convert`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ baseVersion: autosave.version }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? (response.status === 409 ? 'The file changed on disk. Reload the editor.' : `The server answered ${response.status}`));
  autosave.adopt(body.text, body.version);
  source.setSavedText(body.text);
  void form.load();
}

/**
 * Gives the document another id, which moves its files, and opens its new page.
 *
 * @param {string} to
 */
async function renameDocument(to) {
  await form.flush();
  await autosave.saveNow();
  // An edit after the save would go to the old file.
  page.inert = true;
  try {
    const response = await fetch(`${api}/rename`, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
      body: JSON.stringify({ to, baseVersion: autosave.version }),
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.error ?? `The server answered ${response.status}`);
    if (body.notes.length > 0) window.alert(body.notes.join('\n\n'));
    location.replace(body.page);
  } catch (error) {
    page.inert = false;
    throw error;
  }
}

/**
 * Deletes an image file. The server refuses while the post uses it.
 *
 * @param {string} name
 */
async function deleteImage(name) {
  await form.flush();
  await autosave.saveNow();
  const response = await fetch(`${api}/images/${encodeURIComponent(name)}`, {
    method: 'DELETE',
    credentials: 'same-origin',
    headers: { 'X-Coffer-Editor': '1' },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `The server answered ${response.status}`);
}

async function loadLocation(name) {
  const response = await fetch(`${api}/images/${encodeURIComponent(name)}/location`, { credentials: 'same-origin' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `The server answered ${response.status}`);
  return body;
}

/**
 * Writes or removes the `images:` override of an image, then shows the new text.
 *
 * @param {string} name
 * @param {'location' | 'camera'} setting
 * @param {string | null} value
 */
async function saveLocation(name, setting, value) {
  await form.flush();
  await autosave.saveNow();
  const response = await fetch(`${api}/images/${encodeURIComponent(name)}/location`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify({ setting, value, baseVersion: autosave.version }),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? (response.status === 409 ? 'The file changed on disk. Reload the editor.' : `The server answered ${response.status}`));
  autosave.adopt(body.text, body.version);
  source.setSavedText(body.text);
  void form.load();
}

async function frontMatter(request) {
  const response = await fetch(`${api}/front-matter`, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
    body: JSON.stringify(request),
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error ?? `the server answered ${response.status}`);
  return body;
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
function setUpPreview(onFrameLoad = (_win) => {}) {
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
    onFrameLoad(win);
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
  // On a narrow screen the preview sits behind a tab; the CSS shows the tabs only there.
  mountPaneTabs(document, panes);
  return frame;
}

/**
 * Links the scroll of the source and the preview through the `data-source-line` marks.
 *
 * @param {ReturnType<typeof mountSource>} source
 * @param {HTMLIFrameElement} frame
 * @returns {(win: any) => void} Call it for each document that loads in the frame.
 */
function setUpScrollSync(source, frame) {
  const view = source.view;
  const win = () => frame.contentWindow;
  const sync = createScrollSync({
    source: {
      get: () => view.state.doc.lineAt(view.lineBlockAtHeight(view.scrollDOM.scrollTop).from).number,
      set: (line) => {
        const n = Math.min(Math.max(1, Math.round(line)), view.state.doc.lines);
        view.scrollDOM.scrollTop = view.lineBlockAt(view.state.doc.line(n).from).top;
      },
    },
    preview: {
      get: () => win()?.scrollY ?? 0,
      set: (y) => win()?.scrollTo({ top: y, left: win()?.scrollX ?? 0, behavior: 'instant' }),
    },
    marks: () => {
      try {
        const doc = frame.contentDocument;
        return doc ? collectMarks(doc, win()?.scrollY ?? 0) : [];
      } catch {
        return [];
      }
    },
    tolerance: { source: 0, preview: 2 },
  });
  view.scrollDOM.addEventListener('scroll', () => sync.sourceScrolled(), { passive: true });
  const seen = new WeakSet();
  return (w) => {
    try {
      connectDocument(sync, w, seen);
    } catch {
      // A window that cannot be read keeps the browser's own behavior.
    }
  };
}

let attachSync = (_win) => {};
let autosave;
let form;
let source;
let deckView;
try {
  const frame = setUpPreview((w) => attachSync(w));
  const initial = await load();
  source = mountSource({
    parent: sourceParent,
    doc: initial.text,
    extensions: [
      ...imageWidgetExtensions({ thumbUrl: (name) => thumbUrl(api, name) }),
      ...directiveExtensions({
      known: config.directives,
      isVideoAddress: (paragraph) => isBareVideoAddress(paragraph, config.videoRules),
      }),
    ],
    onChange: (text) => {
      autosave.change(text);
      form.docChanged();
    },
    onBlur: () => void autosave.flush(),
  });
  const formRoot = document.getElementById('front-matter');
  form = formRoot
    ? mountFrontMatterForm({
        root: formRoot,
        call: frontMatter,
        getText: source.getText,
        replaceText: source.replaceText,
        onError: (error) => {
          status.textContent = `Front matter: ${error.message}`;
        },
        onTitle: (title) => {
          if (title.trim() === '') return;
          document.querySelector('[data-bar-title]').textContent = title;
          document.title = `${title} - coffer editor`;
        },
      })
    : { load: async () => {}, flush: async () => {}, docChanged: () => {}, setFiles: () => {} };
  void form.load();
  const renameRoot = document.querySelector('[data-rename]');
  if (renameRoot) mountRename({ root: renameRoot, getTitle: () => String(form.state.form.title ?? ''), rename: renameDocument });
  // A document without a body has no text to insert into.
  const hasBody = page.dataset.body !== 'none';
  deckView = mountDeck({
    api,
    root: document.getElementById('deck'),
    frame,
    onCover: setCover,
    onDelete: deleteImage,
    onConvert: convertDocument,
    onLocation: (name) =>
      openLocationPanel({
        name,
        noun,
        load: () => loadLocation(name),
        save: (setting, value) => saveLocation(name, setting, value),
      }),
    onImages: (cards, videos, others) => {
      source.view.dispatch({ effects: setImages.of(cards) });
      form.setFiles(cards.map((card) => card.name), videos.map((video) => video.name), others);
    },
    onInsertVideo: hasBody ? (markdown) => source.insertBlock(markdown) : null,
    onInsert: (cards) =>
      openInsertDialog({
        cards,
        thumbUrl: (card) => thumbUrl(api, card.name),
        onRename: renameImage,
        onInsert: (markdown) => source.insertBlock(markdown),
      }),
  });
  attachSync = setUpScrollSync(source, frame);
  if (frame.contentWindow && frame.contentDocument?.readyState === 'complete') attachSync(frame.contentWindow);
  autosave = createAutosave({ save, load, restore, onState: show }, initial);

  const problemParts = {
    panel: document.getElementById('problems'),
    title: document.getElementById('problems-title'),
    list: document.getElementById('problems-list'),
  };
  const showAll = (problems) =>
    showProblems(problemParts, problems, (problem) => {
      if (problem.line !== undefined) source.goTo(problem.line, problem.column);
    }, noun);

  // The server reports changes of the open file. EventSource reconnects by itself.
  const events = new EventSource(`${api}/events`);
  events.addEventListener('disk', (event) => {
    void autosave.diskChanged(JSON.parse(event.data));
  });
  // The problems of this post come with the stream, after each build.
  events.addEventListener('problems', (event) => showAll(JSON.parse(event.data)));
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
      void form.flush().then(() => autosave.flush());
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
      void form.load();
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
  const publishButton = document.getElementById('publish');
  if (publishButton) publishButton.disabled = false;
  publishButton?.addEventListener('click', () =>
    openPublishDialog({
      noun,
      flush: async () => {
        await form.flush();
        await autosave.saveNow();
      },
      checks: async () => {
        const response = await fetch(`${api}/publish`, { credentials: 'same-origin' });
        return { status: response.status, body: await response.json().catch(() => ({})) };
      },
      publish: async (request, onProgress) => {
        const response = await fetch(`${api}/publish`, {
          method: 'POST',
          credentials: 'same-origin',
          headers: { 'Content-Type': 'application/json', 'X-Coffer-Editor': '1' },
          body: JSON.stringify({ ...request, baseVersion: autosave.version }),
        });
        return readPublishResponse(response, onProgress);
      },
      // Removing the draft key changed the file on disk; read it again.
      onPublished: async () => {
        try {
          const disk = await load();
          if (disk.text !== source.getText()) source.setSavedText(disk.text);
          autosave.adopt(disk.text, disk.version);
          void form.load();
        } catch {
          // The disk notice of the editor takes over.
        }
      },
    }),
  );
  document.getElementById('mine-close').addEventListener('click', () => {
    mineBox.hidden = true;
  });
} catch (error) {
  status.textContent = `Not saved: ${error.message}`;
  status.dataset.state = 'error';
}
