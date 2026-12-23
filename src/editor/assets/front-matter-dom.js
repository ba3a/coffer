import { createFrontMatterForm, groupProblems, showValue, typesetLine, valueOf } from './front-matter.js';

/**
 * The fields of the front matter form on the editor page. The browser code
 * only; the logic is in `front-matter.js`.
 */

/**
 * @typedef {import('./front-matter.js').FormValues} FormValues
 * @typedef {import('./front-matter.js').FormState} FormState
 * @typedef {import('./front-matter.js').ServerAnswer} ServerAnswer
 */

/**
 * Binds the controller to the fields of the page: every control with `data-field`
 * and the YAML box with `data-more`. `data-fields` of the root goes with every
 * request.
 *
 * @param {object} options
 * @param {ParentNode} options.root
 * @param {(request: { text: string, form?: FormValues, more?: string }) => Promise<ServerAnswer>} options.call
 * @param {() => string} options.getText
 * @param {(text: string) => void} options.replaceText
 * @param {(error: Error) => void} [options.onError]
 */
export function mountFrontMatterForm({ root, call, getText, replaceText, onError }) {
  const inputs = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('[data-field]')]);
  const more = /** @type {HTMLTextAreaElement} */ (root.querySelector('[data-more]'));
  const typeset = /** @type {HTMLElement | null} */ (root.querySelector('[data-typeset-title]'));
  const top =/** @type {HTMLElement} */ (root.querySelector('[data-fm-errors]'));
  const errorBoxes = /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-error-for]'));
  const details = /** @type {HTMLDetailsElement | null} */ (root.querySelector('[data-fm-more]'));

  /**
   * @param {FormState} state
   * @param {'text' | 'form'} source
   */
  function render(state, source) {
    if (source === 'text') {
      for (const element of inputs) showValue(element, state.form[/** @type {string} */ (element.dataset.field)] ?? '');
      if (more.value !== state.more) more.value = state.more;
    }
    for (const element of [...inputs, more]) element.disabled = !state.parsed;
    if (typeset) {
      const line = typesetLine(state);
      typeset.textContent = line;
      typeset.hidden = line === '';
    }
    const { all, byField } = groupProblems(state.problems);
    for (const box of errorBoxes) {
      const messages = byField[/** @type {string} */ (box.dataset.errorFor)] ?? [];
      box.textContent = messages.join('\n');
      box.hidden = messages.length === 0;
    }
    for (const element of [...inputs, more]) {
      const field = element.dataset.field ?? 'more';
      if (Object.hasOwn(byField, field)) element.setAttribute('aria-invalid', 'true');
      else element.removeAttribute('aria-invalid');
    }
    // A problem in the YAML text opens it, so it is not hidden.
    if (details && (byField.more ?? []).length > 0) details.open = true;
    top.replaceChildren(
      ...all.map((message) => {
        const item = document.createElement('li');
        item.textContent = message;
        return item;
      }),
    );
    top.hidden = all.length === 0;
  }

  // The server refuses a request of a page whose fields are no longer its own.
  const fields = /** @type {HTMLElement} */ (root).dataset.fields;
  const controller = createFrontMatterForm({ call: (request) => call({ ...request, fields }), getText, replaceText, render, onError });
  for (const element of inputs) {
    element.addEventListener('input', () => {
      controller.edit({ [/** @type {string} */ (element.dataset.field)]: valueOf(element) });
    });
    element.addEventListener('blur', () => void controller.flush());
  }
  more.addEventListener('input', () => controller.edit({ more: more.value }));
  more.addEventListener('blur', () => void controller.flush());

  /**
   * Fills the pickers of image and file fields with the files of the deck.
   *
   * @param {string[]} images
   * @param {string[]} videos
   * @param {string[]} [others] The other files, for a `file` field.
   */
  function setFiles(images, videos, others = []) {
    for (const element of /** @type {any[]} */ (inputs)) {
      const kind = element.dataset.media;
      if (kind === undefined) continue;
      const value = element.value;
      const names = kind === 'image' ? images : [...images, ...videos, ...others];
      element.replaceChildren(...['', ...names].map((name) => new Option(name, name)));
      showValue(element, value);
    }
  }
  return Object.assign(controller, { setFiles });
}
