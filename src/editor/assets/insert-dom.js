import { imageMarkdown, insertError, usedWhere } from './insert.js';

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
 * The insert dialog for one image: alt text (focused, required), Decorative,
 * caption and file name. Calls `onInsert` with the Markdown and closes.
 *
 * @param {object} options
 * @param {import('./deck.js').Card} options.card
 * @param {string} options.thumbUrl
 * @param {(markdown: string) => void} options.onInsert
 * @returns {HTMLDialogElement}
 */
export function openInsertDialog({ card, thumbUrl, onInsert }) {
  const dialog = /** @type {HTMLDialogElement} */ (element('dialog', 'insert-dialog'));
  dialog.setAttribute('aria-label', `Insert ${card.name}`);
  const form = element('form');
  form.setAttribute('method', 'dialog');
  form.noValidate = true;

  /** @param {string} label @param {HTMLInputElement} input */
  const field = (label, input) => {
    const wrap = element('label', '', label);
    wrap.append(input);
    return wrap;
  };
  /** @param {string} type @param {string} [value] */
  const input = (type, value = '') => {
    const node = /** @type {HTMLInputElement} */ (element('input'));
    node.type = type;
    node.value = value;
    return node;
  };

  const preview = /** @type {HTMLImageElement} */ (element('img', 'insert-preview'));
  preview.alt = '';
  preview.src = thumbUrl;
  const used = element('p', 'insert-used', usedWhere(card) ?? '');
  used.hidden = usedWhere(card) === null;
  const alt = input('text');
  alt.required = true;
  alt.setAttribute('aria-required', 'true');
  const decorative = input('checkbox');
  const decorativeLabel = element('label', 'insert-check');
  decorativeLabel.append(decorative, document.createTextNode('Decorative (writes ![])'));
  const caption = input('text');
  // The file is renamed in a later step; until then the name is shown, not edited.
  const file = input('text', card.name);
  file.readOnly = true;
  const error = element('p', 'insert-error');
  error.setAttribute('role', 'alert');
  error.hidden = true;
  const actions = element('div', 'insert-actions');
  const cancel = /** @type {HTMLButtonElement} */ (element('button', '', 'Cancel'));
  cancel.type = 'button';
  const submit = /** @type {HTMLButtonElement} */ (element('button', '', 'Insert'));
  submit.type = 'submit';
  actions.append(cancel, submit);
  form.append(preview, used, field('Alt text', alt), decorativeLabel, field('Caption', caption), field('File name', file), error, actions);
  dialog.append(form);

  decorative.addEventListener('change', () => {
    alt.disabled = decorative.checked;
    alt.required = !decorative.checked;
    if (decorative.checked) error.hidden = true;
  });
  cancel.addEventListener('click', () => dialog.close());
  form.addEventListener('submit', (event) => {
    event.preventDefault();
    const fields = { alt: alt.value, decorative: decorative.checked, file: file.value, caption: caption.value };
    const problem = insertError(fields);
    if (problem !== null) {
      error.textContent = problem;
      error.hidden = false;
      alt.setAttribute('aria-invalid', 'true');
      alt.focus();
      return;
    }
    onInsert(imageMarkdown(fields));
    dialog.close();
  });
  dialog.addEventListener('close', () => dialog.remove());

  document.body.append(dialog);
  dialog.showModal();
  alt.focus();
  return dialog;
}
