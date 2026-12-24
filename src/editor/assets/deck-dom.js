import { selectCard } from './insert.js';
import { bindDrop, bindPaste, bindPicker, carouselControl, createDeck, markersOf, menuItems, runMenuAction, thumbUrl, videoMarkdown, wheelTarget } from './deck.js';

/**
 * The deck on the editor page. The browser code only; the logic is in `deck.js`.
 *
 * @typedef {import('./deck.js').DeckState} DeckState
 * @typedef {import('./deck.js').SendFile} SendFile
 */

/**
 * Uploads one file with a progress report.
 *
 * @param {string} url
 * @returns {SendFile}
 */
export function xhrSender(url) {
  return (file, name, onProgress) =>
    new Promise((resolve) => {
      const request = new XMLHttpRequest();
      request.open('POST', url);
      request.setRequestHeader('X-Coffer-Editor', '1');
      if (name !== undefined) request.setRequestHeader('X-File-Name', encodeURIComponent(name));
      request.upload.onprogress = (event) => {
        if (event.lengthComputable) onProgress(event.loaded / event.total);
      };
      request.onload = () => {
        let body = {};
        try {
          body = JSON.parse(request.responseText);
        } catch {
          // Not JSON: the status says enough.
        }
        resolve({ status: request.status, body });
      };
      request.onerror = () => resolve({ status: 0, body: {} });
      request.send(file);
    });
}

/**
 * @param {string} tag
 * @param {string} [className]
 * @param {string} [text]
 * @returns {HTMLElement}
 */
function element(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * Binds the deck to the page: the strip, drop anywhere, paste and the picker.
 *
 * @param {object} options
 * @param {string} options.api Address of the document's API.
 * @param {HTMLElement} options.root The deck section.
 * @param {HTMLIFrameElement | null} [options.frame] The preview frame; a drop on it adds to the deck too.
 * @param {(images: import('./deck.js').Card[], videos: import('./deck.js').Video[], files: string[]) => void} [options.onImages] Called with the cards and videos after each change.
 * @param {(name: string | null) => Promise<void>} [options.onCover] Sets the cover to the image, or removes it with null; rejects with the reason.
 * @param {(name: string) => void} [options.onLocation] Opens the location and camera panel of the image.
 * @param {() => Promise<void>} [options.onConvert] Converts the flat post to a folder post; rejects with the reason.
 * @param {(name: string) => Promise<void>} [options.onDelete] Deletes the image file; rejects with the reason.
 * @param {(cards: import('./deck.js').Card[]) => void} [options.onInsert] Called when Insert is pressed, with the selected cards in the order they were chosen.
 * @param {((markdown: string) => void) | null} [options.onInsertVideo] Inserts the `::video` line of a video: after its upload, or when its Insert is pressed; null for a document without a body.
 */
export function mountDeck({ api, root, frame = null, onImages = () => {}, onInsert = () => {}, onInsertVideo = () => {}, onCover = async () => {}, onDelete = async () => {}, onLocation = () => {}, onConvert = async () => {} }) {
  const strip = /** @type {HTMLElement} */ (root.querySelector('[data-deck-cards]'));
  const videoList = /** @type {HTMLElement} */ (root.querySelector('[data-deck-videos]'));
  const refusals = /** @type {HTMLElement} */ (root.querySelector('[data-deck-refusals]'));
  const picker = /** @type {HTMLInputElement} */ (root.querySelector('[data-deck-input]'));
  const add = /** @type {HTMLButtonElement} */ (root.querySelector('[data-deck-add]'));
  const insert = /** @type {HTMLButtonElement} */ (root.querySelector('[data-deck-insert]'));
  const carousel = /** @type {HTMLButtonElement} */ (root.querySelector('[data-deck-carousel]'));
  const cancel = /** @type {HTMLButtonElement} */ (root.querySelector('[data-deck-cancel]'));
  const hint = /** @type {HTMLElement} */ (root.querySelector('[data-deck-hint]'));
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {string[]} */
  let selected = [];
  /** @type {string | null} */
  let anchor = null;
  /** The author chooses the images of a carousel: a plain click adds a card to the others. */
  let picking = false;

  const noun = root.dataset?.noun ?? 'document';

  const deck = createDeck({
    send: xhrSender(`${api}/images`),
    load: async () => {
      const response = await fetch(`${api}/images`, { credentials: 'same-origin' });
      if (!response.ok) throw new Error(`the deck could not be read (${response.status})`);
      return /** @type {Promise<any>} */ (response.json());
    },
    onChange: render,
    onVideo: (name) => onInsertVideo?.(videoMarkdown(name)),
    convert: onConvert,
    confirmConvert: () =>
      window.confirm(`This ${noun} is a single file, so it has no folder for images. Convert to a folder ${noun}?\n\nThe slug and the address stay the same, and the images the ${noun} uses now stay where they are.`),
    onError: (error) => {
      refusals.replaceChildren(element('li', 'deck-refusal', error.message));
      refusals.hidden = false;
    },
  });

  /** @param {string} name @param {{ range?: boolean, toggle?: boolean }} how */
  function choose(name, how) {
    ({ selected, anchor } = selectCard({ selected, anchor, order: deck.state.cards.map((card) => card.name), name, ...how, ...(picking && !how.range && { toggle: true }) }));
    render(deck.state);
  }

  strip.addEventListener(
    'wheel',
    (event) => {
      const left = wheelTarget(event, strip);
      if (left === undefined) return;
      event.preventDefault();
      strip.scrollLeft = left;
    },
    { passive: false },
  );

  function insertSelected() {
    const cards = selected.flatMap((name) => deck.state.cards.filter((card) => card.name === name));
    if (cards.length > 0) onInsert(cards);
  }
  insert.addEventListener('click', insertSelected);

  /** @param {boolean} on */
  function pick(on) {
    picking = on;
    render(deck.state);
  }
  // Images that are selected already make the carousel at once.
  carousel.addEventListener('click', () => {
    if (selected.length < 2) {
      pick(true);
      return;
    }
    pick(false);
    insertSelected();
  });
  function stopPicking() {
    selected = [];
    pick(false);
    carousel.focus();
  }
  cancel.addEventListener('click', stopPicking);
  root.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && picking) stopPicking();
  });

  /** @param {import('./deck.js').Card} card */
  function menuOf(card) {
    const menu = element('span', 'deck-menu');
    const button = element('button', 'deck-menu-button', '⋯');
    button.setAttribute('type', 'button');
    button.setAttribute('aria-label', `Actions for ${card.name}`);
    button.setAttribute('aria-haspopup', 'true');
    const list = element('span', 'deck-menu-list');
    list.setAttribute('role', 'menu');
    list.hidden = true;
    for (const entry of menuItems(card)) {
      const choice = element('button', 'deck-menu-item', entry.label);
      choice.setAttribute('type', 'button');
      choice.setAttribute('role', 'menuitem');
      choice.dataset.action = entry.id;
      choice.addEventListener('click', (event) => {
        event.stopPropagation();
        list.hidden = true;
        void runMenuAction(deck, card, entry.id, { onCover, onDelete, onLocation, confirm: (message) => window.confirm(message) });
      });
      list.append(choice);
    }
    button.addEventListener('click', (event) => {
      event.stopPropagation();
      const open = list.hidden;
      closeMenus();
      list.hidden = !open;
    });
    button.addEventListener('keydown', (event) => event.stopPropagation());
    list.addEventListener('keydown', (event) => event.stopPropagation());
    menu.append(button, list);
    return menu;
  }

  function closeMenus() {
    for (const list of strip.querySelectorAll('.deck-menu-list')) /** @type {HTMLElement} */ (list).hidden = true;
  }

  /** @param {DeckState} state */
  function render(state) {
    onImages(state.cards, state.videos, state.files);
    selected = selected.filter((name) => state.cards.some((card) => card.name === name));
    insert.disabled = selected.length === 0 || picking;
    const shown = carouselControl({ picking, images: state.cards.length, selected: selected.length });
    carousel.textContent = shown.label;
    carousel.disabled = shown.disabled;
    carousel.title = shown.title;
    hint.textContent = shown.hint;
    cancel.hidden = !picking;
    const nodes = state.cards.map((card) => {
      const item = element('li', 'deck-card');
      item.dataset.name = card.name;
      if (state.highlight === card.name) item.classList.add('deck-highlight');
      const picked = selected.includes(card.name);
      item.classList.toggle('deck-selected', picked);
      item.setAttribute('role', 'option');
      item.setAttribute('aria-selected', String(picked));
      item.tabIndex = 0;
      item.addEventListener('click', (event) => {
        const touch = /** @type {PointerEvent} */ (event).pointerType === 'touch';
        choose(card.name, { range: event.shiftKey, toggle: event.ctrlKey || event.metaKey || touch });
      });
      item.addEventListener('keydown', (event) => {
        if (event.key !== ' ' && event.key !== 'Enter') return;
        event.preventDefault();
        choose(card.name, { range: event.shiftKey, toggle: event.ctrlKey || event.metaKey });
      });
      const image = /** @type {HTMLImageElement} */ (element('img', 'deck-thumb'));
      image.loading = 'lazy';
      image.alt = '';
      image.src = thumbUrl(api, card.name);
      const name = element('span', 'deck-name', card.name);
      name.title = card.name;
      const marks = element('span', 'deck-marks');
      for (const marker of markersOf(card)) {
        const mark = element('span', 'deck-mark', marker);
        mark.dataset.marker = marker.toLowerCase();
        if (marker === 'animated') mark.title = 'An animation. The thumbnail shows its first frame; the page shows it moving.';
        marks.append(mark);
      }
      item.append(image, name, marks, menuOf(card));
      // Several images go into the text in the order they were chosen.
      if (picked && (picking || selected.length > 1)) item.append(element('span', 'deck-order', String(selected.indexOf(card.name) + 1)));
      return item;
    });
    for (const upload of state.uploads) {
      const item = element('li', 'deck-card deck-uploading');
      item.dataset.upload = String(upload.id);
      const bar = /** @type {HTMLProgressElement} */ (element('progress', 'deck-progress'));
      bar.max = 1;
      bar.value = upload.progress;
      bar.setAttribute('aria-label', `Uploading ${upload.name}`);
      item.append(element('span', 'deck-name', upload.name), bar);
      nodes.push(item);
    }
    const focused = strip.contains(document.activeElement) ? /** @type {HTMLElement} */ (document.activeElement).dataset.name : undefined;
    strip.setAttribute('role', 'listbox');
    strip.setAttribute('aria-multiselectable', 'true');
    strip.replaceChildren(...nodes);
    if (focused !== undefined) {
      const again = nodes.find((node) => node.dataset.name === focused);
      if (again) again.focus();
    }
    videoList.replaceChildren(
      ...state.videos.map((video) => {
        const item = element('li', 'deck-video');
        item.dataset.name = video.name;
        if (state.highlight === video.name) item.classList.add('deck-highlight');
        const name = element('span', 'deck-name', video.name);
        name.title = video.name;
        item.append(element('span', 'deck-mark', 'video'), name);
        if ((video.used ?? []).length > 0) {
          const mark = element('span', 'deck-mark', 'used');
          mark.dataset.marker = 'used';
          item.append(mark);
        }
        if (onInsertVideo !== null) {
          const add = element('button', 'deck-video-insert', 'Insert');
          add.setAttribute('type', 'button');
          add.setAttribute('aria-label', `Insert ${video.name}`);
          add.addEventListener('click', () => onInsertVideo(videoMarkdown(video.name)));
          item.append(add);
        }
        return item;
      }),
    );
    videoList.hidden = state.videos.length === 0;
    refusals.replaceChildren(
      ...state.refusals.map((refusal) => {
        const item = element('li', 'deck-refusal', refusal.message);
        const close = element('button', 'deck-dismiss', 'Dismiss');
        close.setAttribute('type', 'button');
        close.addEventListener('click', () => deck.dismiss(refusal.id));
        item.append(close);
        return item;
      }),
    );
    refusals.hidden = state.refusals.length === 0;
    if (state.highlight !== null) {
      root.querySelector('.deck-highlight')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      clearTimeout(timer);
      timer = setTimeout(() => deck.clearHighlight(), 2500);
    }
  }

  document.addEventListener('click', closeMenus);
  bindPicker(picker, add, deck);
  const page = { dropping: (/** @type {boolean} */ on) => document.body.classList.toggle('dropping', on) };
  bindDrop(document, deck, page);
  bindPaste(document, deck);
  // Drag events in the preview frame do not reach the page: bind its document too, after each load.
  if (frame) {
    const attach = () => {
      try {
        if (frame.contentDocument) bindDrop(frame.contentDocument, deck, page);
      } catch {
        // A frame from another origin cannot be reached.
      }
    };
    frame.addEventListener('load', attach);
    if (frame.contentDocument?.readyState === 'complete') attach();
  }

  void deck.refresh();
  return deck;
}
