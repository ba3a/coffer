import { mountTokenPicker } from './token-picker-dom.js';

/** The list fields of the forms that create a document. What they offer depends on the chosen instance. */
for (const form of /** @type {NodeListOf<HTMLFormElement>} */ (document.querySelectorAll('.new-document-form'))) {
  const offers = JSON.parse(form.dataset.offers ?? '{}');
  const instance = /** @type {HTMLSelectElement} */ (form.querySelector('[name="instance"]'));
  const pickers = [.../** @type {NodeListOf<HTMLElement>} */ (form.querySelectorAll('[data-suggestions]'))].map((root) => ({
    root,
    picker: mountTokenPicker(root),
  }));
  const offer = () => {
    for (const { root, picker } of pickers) {
      // A list of fixed values has them from the page.
      const own = offers[instance.value]?.[picker.input.dataset.value ?? ''];
      if (root.dataset.fixed === undefined && own !== undefined) picker.setOffers(own);
    }
  };
  instance.addEventListener('change', offer);
  offer();
}
