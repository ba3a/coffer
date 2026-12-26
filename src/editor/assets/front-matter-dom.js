import { changeFor, createFrontMatterForm, groupProblems, showValue, toggleTime, typesetLine, valueFor, valueOf } from './front-matter.js';
import { mountTokenPicker } from './token-picker-dom.js';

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
 * (and `data-sub` in a group), the pickers of the lists, and the YAML box with `data-more`. `data-fields` of the root goes with every
 * request.
 *
 * @param {object} options
 * @param {ParentNode} options.root
 * @param {(request: { text: string, form?: FormValues, more?: string }) => Promise<ServerAnswer>} options.call
 * @param {() => string} options.getText
 * @param {(text: string) => void} options.replaceText
 * @param {(error: Error) => void} [options.onError]
 * @param {(title: string) => void} [options.onTitle] Gets the title of the document when the form shows or changes it.
 */
export function mountFrontMatterForm({ root, call, getText, replaceText, onError, onTitle = () => {} }) {
  const inputs = /** @type {HTMLInputElement[]} */ ([...root.querySelectorAll('[data-field]')]);
  const more = /** @type {HTMLTextAreaElement} */ (root.querySelector('[data-more]'));
  const typeset = /** @type {HTMLElement | null} */ (root.querySelector('[data-typeset-title]'));
  const errors = {
    top: /** @type {HTMLElement} */ (root.querySelector('[data-fm-errors]')),
    boxes: [.../** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-error-for]'))].map((box) => ({ box, field: box.dataset.errorFor ?? '' })),
  };
  const warnings = {
    top: /** @type {HTMLElement} */ (root.querySelector('[data-fm-warnings]')),
    boxes: [.../** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-warning-for]'))].map((box) => ({ box, field: box.dataset.warningFor ?? '' })),
  };
  const details = /** @type {HTMLDetailsElement | null} */ (root.querySelector('[data-fm-more]'));
  const extra = /** @type {HTMLDetailsElement | null} */ (root.querySelector('[data-fm-extra]'));
  const pickers = [.../** @type {NodeListOf<HTMLElement>} */ (root.querySelectorAll('[data-suggestions]'))].map(mountTokenPicker);
  const toggles = [.../** @type {NodeListOf<HTMLButtonElement>} */ (root.querySelectorAll('[data-time-toggle]'))].map((button) => ({
    button,
    input: /** @type {HTMLInputElement} */ (button.previousElementSibling),
  }));

  /** The button beside a date says what it does to the value. */
  function showToggles() {
    for (const { button, input } of toggles) {
      button.hidden = input.type === 'text' || input.value === '';
      button.disabled = input.disabled;
      button.textContent = input.type === 'date' ? 'Add time' : 'Date only';
    }
  }

  /** The folded fields say which of them the document sets. @param {FormState} state */
  function showSet({ form, locked }) {
    if (!extra) return;
    const set = Object.entries(JSON.parse(extra.dataset.fmExtra || '{}')).filter(([key, { unset }]) => {
      const value = form[key];
      if (locked.includes(key)) return true;
      return typeof value === 'object' && value !== null ? Object.values(value).some((one) => one !== '') : value !== undefined && value !== '' && value !== unset;
    });
    /** @type {HTMLElement} */ (extra.querySelector('[data-fm-extra-set]')).textContent = set.length === 0 ? '' : `: ${set.map(([, { label }]) => label).join(', ')}`;
  }

  /**
   * Shows the messages at the top and under each field.
   *
   * @param {typeof errors} places
   * @param {ReturnType<typeof groupProblems>} messages
   */
  function showMessages({ top, boxes }, { all, byField }) {
    for (const { box, field } of boxes) {
      const own = byField[field] ?? [];
      box.textContent = own.join('\n');
      box.hidden = own.length === 0;
    }
    top.replaceChildren(
      ...all.map((message) => {
        const item = document.createElement('li');
        item.textContent = message;
        return item;
      }),
    );
    top.hidden = all.length === 0;
  }

  /**
   * @param {FormState} state
   * @param {'text' | 'form'} source
   */
  function render(state, source) {
    if (source === 'text') {
      for (const element of inputs) showValue(element, valueFor(state.form, element.dataset));
      if (more.value !== state.more) more.value = state.more;
    }
    for (const element of [...inputs, more]) {
      const locked = state.locked.includes(element.dataset.field ?? '');
      element.disabled = !state.parsed || locked;
      element.title = locked ? 'This control cannot show the value. Edit it under More front matter.' : '';
    }
    if (typeset) {
      const line = typesetLine(state);
      typeset.textContent = line;
      typeset.hidden = line === '';
    }
    const found = groupProblems(state.problems.filter(({ kind }) => kind !== 'warning'));
    const warned = groupProblems(state.problems.filter(({ kind }) => kind === 'warning'));
    showMessages(errors, found);
    showMessages(warnings, warned);
    for (const element of [...inputs, more]) {
      const field = element.dataset.field ?? 'more';
      if (Object.hasOwn(found.byField, field)) element.setAttribute('aria-invalid', 'true');
      else element.removeAttribute('aria-invalid');
    }
    for (const picker of pickers) picker.refresh();
    showToggles();
    showSet(state);
    if (typeof state.form.title === 'string') onTitle(state.form.title);
    // A problem in the YAML text opens it, so it is not hidden.
    const hasProblem = (/** @type {string} */ field) => Object.hasOwn(found.byField, field) || Object.hasOwn(warned.byField, field);
    if (details && hasProblem('more')) details.open = true;
    if (extra && Object.keys(JSON.parse(extra.dataset.fmExtra || '{}')).some(hasProblem)) extra.open = true;
  }

  // The server refuses a request of a page whose fields are no longer its own.
  const fields = /** @type {HTMLElement} */ (root).dataset.fields;
  const controller = createFrontMatterForm({ call: (request) => call({ ...request, fields }), getText, replaceText, render, onError });
  for (const element of inputs) {
    element.addEventListener('input', () => {
      // A half typed date reads as an empty one, which would remove the date of the document.
      if (element.validity?.badInput) return;
      controller.edit(changeFor(controller.state.form, element.dataset, valueOf(element)));
      showToggles();
    });
    element.addEventListener('blur', () => {
      if (element.validity?.badInput) showValue(element, valueFor(controller.state.form, element.dataset));
      void controller.flush();
    });
  }
  for (const { button, input } of toggles) {
    button.addEventListener('click', () => {
      showValue(input, toggleTime(String(valueOf(input))));
      input.dispatchEvent(new Event('input'));
      void controller.flush();
    });
  }
  more.addEventListener('input', () => controller.edit({ more: more.value }));
  more.addEventListener('blur', () => void controller.settle());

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
    /** @type {HTMLInputElement | null} */
    const cover = root.querySelector('input[data-offers="image"]');
    cover?.list?.replaceChildren(...images.map((name) => new Option(name, name)));
    for (const picker of pickers) {
      const { offers } = /** @type {HTMLElement} */ (picker.input.parentElement).dataset;
      if (offers === 'file') picker.setOffers([...images, ...videos, ...others].map((value) => ({ value })));
    }
  }

  const { flush } = controller;
  return Object.assign(controller, {
    setFiles,
    /** Writes at once, with what is typed in a picker but not added yet. */
    async flush() {
      for (const picker of pickers) picker.commit();
      await flush();
    },
  });
}
