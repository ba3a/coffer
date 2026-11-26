import { FIELDS, createFrontMatterForm, groupProblems, typesetLine } from './front-matter.js';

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
 * Binds the controller to the fields of the page.
 *
 * @param {object} options
 * @param {ParentNode} options.root
 * @param {(request: { text: string, form?: FormValues, more?: string }) => Promise<ServerAnswer>} options.call
 * @param {() => string} options.getText
 * @param {(text: string) => void} options.replaceText
 * @param {(error: Error) => void} [options.onError]
 */
export function mountFrontMatterForm({ root, call, getText, replaceText, onError }) {
  /** @param {string} field */
  const input = (field) => /** @type {HTMLInputElement} */ (root.querySelector(`[data-field="${field}"]`));
  const more = /** @type {HTMLTextAreaElement} */ (root.querySelector('[data-field="more"]'));
  const typeset = /** @type {HTMLElement} */ (root.querySelector('[data-typeset-title]'));
  const top =/** @type {HTMLElement} */ (root.querySelector('[data-fm-errors]'));
  const errorBoxes = /** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-error-for]'));
  const details = /** @type {HTMLDetailsElement | null} */ (root.querySelector('[data-fm-more]'));

  /**
   * @param {FormState} state
   * @param {'text' | 'form'} source
   */
  function render(state, source) {
    if (source === 'text') {
      for (const field of FIELDS) {
        const element = input(field);
        const value = state.form[/** @type {keyof FormValues} */ (field)];
        if (field === 'draft') element.checked = value === true;
        else if (element.value !== value) element.value = String(value);
      }
      if (more.value !== state.more) more.value = state.more;
    }
    for (const element of [...FIELDS.map(input), more]) element.disabled = !state.parsed;
    const line = typesetLine(state);
    typeset.textContent = line;
    typeset.hidden = line === '';
    const { all, byField } = groupProblems(state.problems);
    for (const box of errorBoxes) {
      const messages = byField[/** @type {string} */ (box.dataset.errorFor)] ?? [];
      box.textContent = messages.join('\n');
      box.hidden = messages.length === 0;
    }
    for (const field of [...FIELDS, 'more']) {
      const element = field === 'more' ? more : input(field);
      if ((byField[field] ?? []).length > 0) element.setAttribute('aria-invalid', 'true');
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

  const controller = createFrontMatterForm({ call, getText, replaceText, render, onError });
  for (const field of FIELDS) {
    const element = input(field);
    element.addEventListener('input', () => {
      controller.edit({ [field]: field === 'draft' ? element.checked : element.value });
    });
    element.addEventListener('blur', () => void controller.flush());
  }
  more.addEventListener('input', () => controller.edit({ more: more.value }));
  more.addEventListener('blur', () => void controller.flush());
  return controller;
}
