import { slugify } from './engine/slugify.js';

/**
 * The control of the id of the document. It writes nothing while the author
 * types: a new id moves files, so it waits for the button or Enter.
 *
 * @param {object} options
 * @param {HTMLElement} options.root The element with `data-rename`.
 * @param {() => string} options.getTitle The title in the form, which offers an id.
 * @param {(to: string) => Promise<void>} options.rename Resolves when the page of the new id opens.
 */
export function mountRename({ root, getTitle, rename }) {
  const input = /** @type {HTMLInputElement} */ (root.querySelector('input'));
  const button = /** @type {HTMLButtonElement} */ (root.querySelector('button'));
  const offers = /** @type {HTMLElement} */ (root.querySelector('datalist'));
  const problem = /** @type {HTMLElement} */ (root.querySelector('.fm-error'));
  const current = input.defaultValue;

  /** @param {string} message */
  const say = (message) => {
    problem.textContent = message;
    problem.hidden = message === '';
  };
  const typed = () => input.value.trim();
  const changed = () => typed() !== '' && typed() !== current;

  input.addEventListener('focus', () => {
    const made = slugify(getTitle());
    offers.replaceChildren(...(made === '' || made === current ? [] : [new Option('From the title', made)]));
  });
  input.addEventListener('input', () => {
    button.hidden = !changed();
    say('');
  });
  const send = async () => {
    if (!changed() || button.disabled) return;
    button.disabled = true;
    say('');
    try {
      await rename(typed());
    } catch (error) {
      say(error instanceof Error ? error.message : String(error));
      button.disabled = false;
    }
  };
  button.addEventListener('click', () => void send());
  input.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      void send();
    } else if (event.key === 'Escape') {
      input.value = current;
      button.hidden = true;
      say('');
    }
  });
}
