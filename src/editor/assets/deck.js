/**
 * The deck under the panes: the image and video files beside the post, and the
 * upload of new ones by drop, paste or the file picker. `createDeck` holds the logic and
 * has no DOM; `mountDeck` binds it to the page.
 */

/**
 * @typedef {object} Card
 * @property {string} name
 * @property {number} bytes
 * @property {number} width
 * @property {number} height
 * @property {number[]} used
 * @property {boolean} cover
 * @property {boolean} gps
 * @property {boolean} [animated] Whether the file is an animation; its thumbnail is a still of the first frame.
 * @property {boolean} [noCover] Set when the document has no cover.
 */

/**
 * @typedef {object} Video
 * @property {string} name Path below the post folder.
 * @property {number} bytes
 * @property {number[]} [used] Lines of the post file whose video plays the file.
 */

/**
 * @typedef {object} Upload
 * @property {number} id
 * @property {string} name Name shown on the card.
 * @property {number} progress 0 to 1.
 * @property {'queued' | 'sending'} state
 */

/**
 * @typedef {object} DeckState
 * @property {Card[]} cards
 * @property {Video[]} videos By name.
 * @property {string[]} files The other files, for the picker of a `file` field.
 * @property {Upload[]} uploads
 * @property {{ id: number, message: string }[]} refusals Refused files and other notices, such as a video over the size limit of the site.
 * @property {string | null} highlight Name of the card or video to show, after a duplicate upload.
 * @property {boolean} flat Whether the post is a flat file, which has no folder for images yet.
 */

/**
 * @typedef {{ status: number, body: any }} SendResult
 * @typedef {(file: File, name: string | undefined, onProgress: (share: number) => void) => Promise<SendResult>} SendFile
 */

/**
 * Unused cards first, then by name, as the server lists them.
 *
 * @param {Card[]} cards
 * @returns {Card[]}
 */
export function sortCards(cards) {
  return [...cards].sort((a, b) => {
    const unusedA = a.used.length === 0 ? 0 : 1;
    const unusedB = b.used.length === 0 ? 0 : 1;
    if (unusedA !== unusedB) return unusedA - unusedB;
    return a.name < b.name ? -1 : a.name > b.name ? 1 : 0;
  });
}

/**
 * Query of the thumbnail addresses. The browser keeps a thumbnail for a year, so
 * the query changes with `THUMB_VERSION` of `src/editor/thumbs.js`.
 */
export const THUMB_QUERY = 'v=2';

/**
 * The address of the thumbnail of a card.
 *
 * @param {string} api Address of the document's API.
 * @param {string} name
 * @returns {string}
 */
export function thumbUrl(api, name) {
  return `${api}/images/${encodeURIComponent(name)}/thumb?${THUMB_QUERY}`;
}

/**
 * The markers of a card, in the order they are shown.
 *
 * @param {Card} card
 * @returns {string[]}
 */
export function markersOf(card) {
  const markers = [];
  if (card.used.length > 0) markers.push('used');
  if (card.cover) markers.push('cover');
  if (card.gps) markers.push('GPS');
  if (card.animated) markers.push('animated');
  return markers;
}

/**
 * The line that plays a video file beside the post: `::video{src="name"}`.
 *
 * @param {string} name Path below the post folder.
 * @returns {string}
 */
export function videoMarkdown(name) {
  return name.includes('"') ? `::video{src='${name}'}` : `::video{src="${name}"}`;
}

/**
 * Video entries by name.
 *
 * @param {Video[]} videos
 * @returns {Video[]}
 */
function sortVideos(videos) {
  return [...videos].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

/**
 * The files of a drop or a paste. A paste takes only files, so pasted text goes to the editor.
 *
 * @param {{ files?: ArrayLike<File> | null } | null | undefined} data
 * @returns {File[]}
 */
export function filesOf(data) {
  return data?.files ? Array.from(data.files) : [];
}

/**
 * The files of a paste, when the paste is an image. A clipboard that also holds
 * text (a copy from a spreadsheet or word processor) is a text paste: no files.
 *
 * @param {{ files?: ArrayLike<File> | null, types?: ArrayLike<string> | null } | null | undefined} data
 * @returns {File[]}
 */
export function pastedFiles(data) {
  const types = data?.types ? Array.from(data.types) : [];
  if (types.includes('text/plain') || types.includes('text/html')) return [];
  return filesOf(data);
}

/**
 * Whether a drag carries files.
 *
 * @param {{ types?: ArrayLike<string> | null } | null | undefined} data
 * @returns {boolean}
 */
export function hasFiles(data) {
  return data?.types ? Array.from(data.types).includes('Files') : false;
}

/**
 * The name sent to the server. A pasted image has the name `image.png` that
 * browsers give it, so none is sent and the server makes a dated one.
 *
 * @param {{ name: string }} file
 * @param {boolean} pasted
 * @returns {string | undefined}
 */
export function uploadName(file, pasted) {
  if (file.name === '' || (pasted && /^image\.[a-z0-9]+$/i.test(file.name))) return undefined;
  return file.name;
}

/**
 * @param {object} options
 * @param {SendFile} options.send Uploads one file.
 * @param {() => Promise<{ images: Card[], videos: Video[], files?: string[], flat?: boolean }>} options.load Reads the deck.
 * @param {() => boolean | Promise<boolean>} [options.confirmConvert] Offers **Convert to a folder post** when files are added to a flat post; false cancels the add.
 * @param {() => Promise<void>} [options.convert] Converts the post to a folder post; rejects with the reason.
 * @param {(state: DeckState) => void} options.onChange Called after every change of the state.
 * @param {(error: Error) => void} [options.onError]
 * @param {(name: string) => void} [options.onVideo] Called after each accepted video upload, also for the same bytes as a video that exists, with its name.
 */
export function createDeck({ send, load, onChange, onError = () => {}, confirmConvert = () => true, convert = async () => {}, onVideo = () => {} }) {
  /** @type {DeckState} */
  const state = { cards: [], videos: [], files: [], uploads: [], refusals: [], highlight: null, flat: false };
  let nextId = 1;
  /** @type {{ id: number, file: File, name: string | undefined }[]} */
  const queue = [];
  /** @type {Promise<void> | null} */
  let running = null;

  const changed = () => onChange(state);

  async function refresh() {
    try {
      const deck = await load();
      state.cards = sortCards(deck.images);
      state.videos = sortVideos(deck.videos);
      state.files = deck.files ?? [];
      state.flat = deck.flat === true;
      changed();
    } catch (error) {
      onError(error instanceof Error ? error : new Error(String(error)));
    }
  }

  /** @param {string} fileName @param {string} message */
  function refuse(fileName, message) {
    state.refusals.push({ id: nextId++, message: message.includes(fileName) ? message : `${fileName}: ${message}` });
  }

  /** @type {Promise<boolean> | null} */
  let converting = null;

  /**
   * Offers the conversion of a flat post once, also when several drops come
   * while the question is open.
   *
   * @returns {Promise<boolean>} True when the post has a folder for the files.
   */
  function ensureFolder() {
    if (!state.flat) return Promise.resolve(true);
    converting ??= (async () => {
      try {
        if (!(await confirmConvert())) return false;
        await convert();
        state.flat = false;
        changed();
        return true;
      } catch (error) {
        state.refusals.push({ id: nextId++, message: error instanceof Error ? error.message : String(error) });
        changed();
        return false;
      }
    })().finally(() => {
      converting = null;
    });
    return converting;
  }

  /**
   * @param {File[]} files
   * @param {boolean} pasted
   * @returns {Promise<void>}
   */
  function enqueue(files, pasted) {
    for (const file of files) {
      const id = nextId++;
      const name = uploadName(file, pasted);
      state.uploads.push({ id, name: name ?? 'pasted image', progress: 0, state: 'queued' });
      queue.push({ id, file, name });
    }
    changed();
    running ??= drain().finally(() => {
      running = null;
    });
    return running;
  }

  async function drain() {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      const upload = state.uploads.find((candidate) => candidate.id === item.id);
      if (upload) upload.state = 'sending';
      changed();
      /** @type {SendResult} */
      let result;
      try {
        result = await send(item.file, item.name, (share) => {
          if (upload) upload.progress = share;
          changed();
        });
      } catch {
        result = { status: 0, body: {} };
      }
      state.uploads = state.uploads.filter((candidate) => candidate.id !== item.id);
      const shown = item.name ?? item.file.name ?? 'pasted image';
      if ((result.status === 200 || result.status === 201) && result.body?.kind === 'video') {
        /** @type {Video} */
        const video = { name: result.body.name, bytes: result.body.bytes, used: result.body.used ?? [] };
        state.videos = sortVideos([...state.videos.filter((other) => other.name !== video.name), video]);
        if (result.status === 200) state.highlight = video.name;
        if (typeof result.body.warning === 'string') state.refusals.push({ id: nextId++, message: result.body.warning });
        onVideo(video.name);
      } else if (result.status === 200 || result.status === 201) {
        const card = /** @type {Card} */ (result.body);
        state.cards = sortCards([...state.cards.filter((existing) => existing.name !== card.name), card]);
        if (result.status === 200) state.highlight = card.name;
      } else if (result.status === 0) {
        refuse(shown, 'the upload failed; check the connection to the dev server');
      } else {
        refuse(shown, typeof result.body?.error === 'string' ? result.body.error : `the server answered ${result.status}`);
      }
      changed();
    }
  }

  return {
    state,
    refresh,
    /**
     * Queues files. They go one at a time, and a refusal does not stop the rest.
     * A flat post is converted first, when the author agrees.
     *
     * @param {File[]} files
     * @param {{ pasted?: boolean }} [options]
     * @returns {Promise<void>} Settles when the queue is empty.
     */
    async add(files, { pasted = false } = {}) {
      if (!(await ensureFolder())) return;
      await enqueue(files, pasted);
    },
    /** @param {string} message A refusal of a deck action, shown with the upload refusals. */
    refuse(message) {
      state.refusals.push({ id: nextId++, message });
      changed();
    },
    clearHighlight() {
      state.highlight = null;
      changed();
    },
    /** @param {number} id */
    dismiss(id) {
      state.refusals = state.refusals.filter((refusal) => refusal.id !== id);
      changed();
    },
  };
}

/**
 * The entries of a card's menu, in order.
 *
 * @param {Card} card
 * @returns {{ id: 'cover' | 'uncover' | 'location' | 'delete', label: string }[]}
 */
export function menuItems(card) {
  return [
    ...(card.noCover
      ? []
      : [card.cover ? { id: /** @type {const} */ ('uncover'), label: 'Remove as cover' } : { id: /** @type {const} */ ('cover'), label: 'Set as cover' }]),
    ...(card.gps ? [{ id: /** @type {'location'} */ ('location'), label: 'Location and camera…' }] : []),
    { id: 'delete', label: 'Delete' },
  ];
}

/**
 * Runs a menu entry. A rejection of the server is shown as a refusal of the
 * deck; a delete asks first, and both actions read the deck again.
 *
 * @param {{ refuse: (message: string) => void, refresh: () => Promise<unknown> }} deck
 * @param {Card} card
 * @param {'cover' | 'uncover' | 'location' | 'delete'} id
 * @param {{ onCover: (name: string | null) => Promise<void>, onDelete: (name: string) => Promise<void>, onLocation?: (name: string) => void, confirm: (message: string) => boolean }} actions
 * @returns {Promise<boolean>} True when the action ran.
 */
export async function runMenuAction(deck, card, id, { onCover, onDelete, onLocation = () => {}, confirm }) {
  if (id === 'location') {
    onLocation(card.name);
    return true;
  }
  if (id === 'delete' && !confirm(`Delete ${card.name}? The file is removed and this cannot be undone.`)) return false;
  try {
    if (id === 'delete') await onDelete(card.name);
    else await onCover(id === 'cover' ? card.name : null);
  } catch (error) {
    deck.refuse(error instanceof Error ? error.message : String(error));
    return false;
  }
  await deck.refresh();
  return true;
}

/**
 * @typedef {{ add: (files: File[], options?: { pasted?: boolean }) => unknown }} FileSink
 * @typedef {Pick<EventTarget, 'addEventListener'>} Listenable
 */

/**
 * The button opens the picker; the chosen files go to the deck.
 *
 * @param {EventTarget & { click(): void, value: string, files?: ArrayLike<File> | null }} picker
 * @param {Listenable} button
 * @param {FileSink} deck
 */
export function bindPicker(picker, button, deck) {
  button.addEventListener('click', () => picker.click());
  picker.addEventListener('change', () => {
    const files = filesOf(picker);
    picker.value = '';
    void deck.add(files);
  });
}

/**
 * A drop anywhere on the document only adds to the deck.
 *
 * @param {Listenable} target
 * @param {FileSink} deck
 * @param {{ dropping: (on: boolean) => void }} page
 */
export function bindDrop(target, deck, page) {
  let depth = 0;
  /** @param {any} event @returns {any} */
  const data = (event) => /** @type {any} */ (event).dataTransfer;
  target.addEventListener('dragenter', (event) => {
    if (!hasFiles(data(event))) return;
    depth += 1;
    page.dropping(true);
  });
  target.addEventListener('dragleave', (event) => {
    if (!hasFiles(data(event))) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) page.dropping(false);
  });
  target.addEventListener('dragover', (event) => {
    if (hasFiles(data(event))) event.preventDefault();
  });
  target.addEventListener('drop', (event) => {
    if (!hasFiles(data(event))) return;
    event.preventDefault();
    depth = 0;
    page.dropping(false);
    void deck.add(filesOf(data(event)));
  });
}

/**
 * A paste of an image adds to the deck; a paste with text stays with the editor.
 *
 * @param {Listenable} target
 * @param {FileSink} deck
 */
export function bindPaste(target, deck) {
  target.addEventListener('paste', (event) => {
    const files = pastedFiles(/** @type {any} */ (event).clipboardData);
    if (files.length === 0) return;
    event.preventDefault();
    void deck.add(files, { pasted: true });
  });
}

/**
 * What the head of the deck says about a carousel. While the author picks its
 * images, each click on a card adds or removes one.
 *
 * @param {{ picking: boolean, images: number, selected: number }} state
 * @returns {{ label: string, disabled: boolean, title: string, hint: string }}
 */
export function carouselControl({ picking, images, selected }) {
  if (picking) {
    const hint = selected < 2 ? 'Click the images of the carousel in the order to show them, two or more.' : '';
    return { label: `Create carousel (${selected})`, disabled: selected < 2, title: '', hint };
  }
  const few = images < 2;
  return { label: 'Carousel', disabled: few, title: few ? 'A carousel needs two images or more. Add them first.' : 'Show several images one at a time', hint: '' };
}

/**
 * Where a turn of the mouse wheel over a strip moves it. A wheel turns up and
 * down only, and the strip is wider than high.
 *
 * @param {{ deltaX: number, deltaY: number, deltaMode: number, ctrlKey?: boolean, shiftKey?: boolean }} event
 * @param {{ scrollLeft: number, scrollWidth: number, clientWidth: number }} strip
 * @returns {number | undefined} The new `scrollLeft`; none when the browser should handle the turn: a zoom, a sideways
 *   scroll of its own, or a strip that has no more in that direction, so that what is around it can scroll.
 */
export function wheelTarget({ deltaX, deltaY, deltaMode, ctrlKey, shiftKey }, { scrollLeft, scrollWidth, clientWidth }) {
  if (ctrlKey || shiftKey || Math.abs(deltaX) >= Math.abs(deltaY)) return undefined;
  // Firefox can count in lines (1) or pages (2) instead of pixels.
  const step = deltaMode === 1 ? deltaY * 40 : deltaMode === 2 ? deltaY * clientWidth : deltaY;
  const left = Math.min(Math.max(0, scrollLeft + step), scrollWidth - clientWidth);
  // The browser may round what it keeps, so less than a pixel is no move.
  return Math.abs(left - scrollLeft) < 1 ? undefined : left;
}
