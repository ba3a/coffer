import { slugify } from './engine/slugify.js';
import { imageMarkdown, insertError, moveItem, multiMarkdown, prefillName, stemOf, usedWhere } from './insert.js';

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

/** @param {string} type @param {string} [value] */
function input(type, value = '') {
  const node = /** @type {HTMLInputElement} */ (element('input'));
  node.type = type;
  node.value = value;
  return node;
}

/** @param {string} label @param {HTMLInputElement} control */
function field(label, control) {
  const wrap = element('label', '', label);
  wrap.append(control);
  return wrap;
}

/**
 * One row of the dialog: the fields of one image.
 *
 * @param {import('./deck.js').Card} card
 * @param {string} thumbUrl
 */
function createRow(initial, thumbUrl) {
  let card = initial;
  const node = element('fieldset', 'insert-row');
  node.setAttribute('aria-label', card.name);
  const preview = /** @type {HTMLImageElement} */ (element('img', 'insert-preview'));
  preview.alt = '';
  preview.src = thumbUrl;
  const usedText = usedWhere(card);
  const used = element('p', 'insert-used', usedText ?? '');
  used.hidden = usedText === null;
  const alt = input('text');
  alt.required = true;
  alt.setAttribute('aria-required', 'true');
  const decorative = input('checkbox');
  const decorativeLabel = element('label', 'insert-check');
  decorativeLabel.append(decorative, document.createTextNode('Decorative (writes ![])'));
  const caption = input('text');
  // The field holds the name without folder and extension; editing it renames the file.
  const base = card.name.slice(card.name.lastIndexOf('/') + 1);
  const folder = card.name.slice(0, card.name.length - base.length);
  const extension = base.slice(stemOf(base).length);
  const file = input('text', stemOf(base));
  let touched = false;
  file.addEventListener('input', () => {
    touched = true;
  });
  // Tab out of the alt text pre-fills the name when the file still has a camera name.
  alt.addEventListener('keydown', (event) => {
    if (event.key !== 'Tab' || event.shiftKey || touched || decorative.checked) return;
    const next = prefillName({ current: file.value, alt: alt.value, slugify });
    if (next !== null) file.value = next;
  });
  const handle = element('div', 'insert-handle');
  const up = /** @type {HTMLButtonElement} */ (element('button', '', 'Up'));
  const down = /** @type {HTMLButtonElement} */ (element('button', '', 'Down'));
  up.type = down.type = 'button';
  up.setAttribute('aria-label', `Move ${card.name} up`);
  down.setAttribute('aria-label', `Move ${card.name} down`);
  handle.append(up, down);
  node.append(handle, preview, used, field('Alt text', alt), decorativeLabel, field('Caption', caption), field('File name', file));
  decorative.addEventListener('change', () => {
    alt.disabled = decorative.checked;
    alt.required = !decorative.checked;
    if (decorative.checked) alt.removeAttribute('aria-invalid');
  });
  return {
    node,
    alt,
    up,
    down,
    /** The name the user typed, as a path below the post folder; null when the file keeps its name. */
    newName: () => {
      const typed = file.value.trim();
      if (typed === '' || typed === stemOf(base)) return null;
      return `${folder}${/\.[a-z0-9]+$/i.test(typed) ? typed : typed + extension}`;
    },
    /** @param {string} name The name after a rename. */
    renamed: (name) => {
      card = { ...card, name };
      node.setAttribute('aria-label', name);
    },
    fields: () => ({ alt: alt.value, decorative: decorative.checked, file: card.name, caption: caption.value }),
  };
}

/**
 * The insert dialog for one or more images. Each image has a row with alt text
 * (required), Decorative, caption and file name. With several images the dialog
 * asks for Carousel (default) or Separate images; a carousel has an optional
 * name, and the rows can be dragged (or moved with the buttons) to set the
 * order. Calls `onInsert` with the Markdown and closes.
 *
 * @param {object} options
 * @param {import('./deck.js').Card[]} options.cards In the order selected.
 * @param {(card: import('./deck.js').Card) => string} options.thumbUrl
 * @param {(markdown: string) => void} options.onInsert
 * @param {(name: string, to: string) => Promise<string>} [options.onRename] Renames the file and its references; resolves with the new path, rejects with the reason.
 * @returns {HTMLDialogElement}
 */
export function openInsertDialog({ cards, thumbUrl, onInsert, onRename = async (_name, to) => to }) {
  const many = cards.length > 1;
  const dialog = /** @type {HTMLDialogElement} */ (element('dialog', 'insert-dialog'));
  dialog.setAttribute('aria-label', many ? `Insert ${cards.length} images` : `Insert ${cards[0]?.name ?? 'image'}`);
  const form = element('form');
  form.setAttribute('method', 'dialog');
  form.noValidate = true;

  const rows = cards.map((card) => createRow(card, thumbUrl(card)));
  const list = element('div', 'insert-rows');

  const carousel = input('radio', 'carousel');
  carousel.name = 'insert-mode';
  carousel.checked = true;
  const separate = input('radio', 'separate');
  separate.name = 'insert-mode';
  const modeBox = element('fieldset', 'insert-mode');
  const legend = element('legend', '', 'Insert as');
  const carouselLabel = element('label', 'insert-check');
  carouselLabel.append(carousel, document.createTextNode('Carousel'));
  const separateLabel = element('label', 'insert-check');
  separateLabel.append(separate, document.createTextNode('Separate images'));
  modeBox.append(legend, carouselLabel, separateLabel);
  modeBox.hidden = !many;
  const name = input('text');
  const nameLabel = field('Carousel name (optional)', name);
  nameLabel.hidden = !many;

  const error = element('p', 'insert-error');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const actions = element('div', 'insert-actions');
  const cancel = /** @type {HTMLButtonElement} */ (element('button', '', 'Cancel'));
  cancel.type = 'button';
  const submit = /** @type {HTMLButtonElement} */ (element('button', '', 'Insert'));
  submit.type = 'submit';
  actions.append(cancel, submit);
  form.append(modeBox, nameLabel, list, error, actions);
  dialog.append(form);

  function layout() {
    list.replaceChildren(...rows.map((row) => row.node));
    rows.forEach((row, index) => {
      row.up.disabled = index === 0;
      row.down.disabled = index === rows.length - 1;
      /** @type {HTMLElement} */ (row.up.parentElement).hidden = !many || !carousel.checked;
      row.node.draggable = many && carousel.checked;
    });
  }
  /** @param {number} from @param {number} to */
  function move(from, to) {
    const next = moveItem(rows, from, to);
    rows.splice(0, rows.length, ...next);
    layout();
  }
  let dragged = -1;
  rows.forEach((row) => {
    row.up.addEventListener('click', () => {
      move(rows.indexOf(row), rows.indexOf(row) - 1);
      row.up.disabled ? row.down.focus() : row.up.focus();
    });
    row.down.addEventListener('click', () => {
      move(rows.indexOf(row), rows.indexOf(row) + 1);
      row.down.disabled ? row.up.focus() : row.down.focus();
    });
    row.node.addEventListener('dragstart', (event) => {
      dragged = rows.indexOf(row);
      event.dataTransfer?.setData('text/plain', String(dragged));
      if (event.dataTransfer) event.dataTransfer.effectAllowed = 'move';
    });
    row.node.addEventListener('dragover', (event) => {
      if (dragged >= 0) event.preventDefault();
    });
    row.node.addEventListener('drop', (event) => {
      event.preventDefault();
      if (dragged >= 0) move(dragged, rows.indexOf(row));
      dragged = -1;
    });
    row.node.addEventListener('dragend', () => {
      dragged = -1;
    });
  });
  for (const radio of [carousel, separate]) {
    radio.addEventListener('change', () => {
      nameLabel.hidden = !carousel.checked;
      layout();
    });
  }
  layout();

  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const all = rows.map((row) => row.fields());
    const bad = rows.findIndex((row, index) => insertError(all[index]) !== null);
    if (bad >= 0) {
      error.textContent = (many ? `${all[bad].file}: ` : '') + insertError(all[bad]);
      error.hidden = false;
      rows[bad].alt.setAttribute('aria-invalid', 'true');
      rows[bad].alt.focus();
      return;
    }
    submit.disabled = true;
    try {
      for (const row of rows) {
        const to = row.newName();
        if (to !== null) row.renamed(await onRename(row.fields().file, to));
      }
    } catch (failure) {
      error.textContent = failure instanceof Error ? failure.message : String(failure);
      error.hidden = false;
      submit.disabled = false;
      return;
    }
    const final = rows.map((row) => row.fields());
    for (const [index, fields] of final.entries()) all[index].file = fields.file;
    const markdown = many ? multiMarkdown({ mode: carousel.checked ? 'carousel' : 'separate', name: name.value, images: all }) : imageMarkdown(all[0]);
    onInsert(markdown);
    dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
  rows[0]?.alt.focus();
  return dialog;
}
