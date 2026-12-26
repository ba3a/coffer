import { addTokens, isNew, joinTokens, matchingOffers, splitTokens } from './token-picker.js';

/**
 * Turns the text input of a list field into a picker: a chip for each value,
 * and a box that offers the known values and takes new ones. The browser code
 * only; the logic is in `token-picker.js`.
 *
 * The input stays in the page, hidden, and keeps the value as text: whoever
 * reads or writes it does not know about the picker.
 */

/** @typedef {import('./token-picker.js').Offer} Offer */
/** @typedef {{ input: HTMLInputElement, refresh: () => void, commit: () => void, setOffers: (offers: Offer[]) => void }} TokenPicker */

let made = 0;

/**
 * @param {string} tag
 * @param {string} className
 * @param {string} [text]
 */
function element(tag, className, text) {
  const node = document.createElement(tag);
  node.className = className;
  if (text !== undefined) node.textContent = text;
  return node;
}

/**
 * @param {HTMLElement} root The element with `data-suggestions` around the input (`pickerData` of `form-page.js`).
 * @returns {TokenPicker}
 */
export function mountTokenPicker(root) {
  const input = /** @type {HTMLInputElement} */ (root.querySelector('input'));
  const label = root.dataset.pickerLabel ?? '';
  const fixed = root.dataset.fixed !== undefined;
  const repeat = root.dataset.repeat !== undefined;
  /** @type {Offer[]} */
  let offers = JSON.parse(root.dataset.suggestions ?? '[]');
  /** The lines of the open list. @type {{ value: string, node: HTMLElement }[]} */
  let lines = [];
  let active = -1;

  const listId = `token-list-${++made}`;
  const box = element('span', 'token-box');
  const chips = element('span', 'token-chips');
  const entry = /** @type {HTMLInputElement} */ (element('input', 'token-entry'));
  const list = element('span', 'token-list');
  entry.type = 'text';
  entry.autocomplete = 'off';
  entry.setAttribute('autocapitalize', 'none');
  entry.setAttribute('role', 'combobox');
  entry.setAttribute('aria-label', label);
  entry.setAttribute('aria-autocomplete', 'list');
  entry.setAttribute('aria-controls', listId);
  entry.setAttribute('aria-expanded', 'false');
  list.id = listId;
  list.setAttribute('role', 'listbox');
  list.setAttribute('aria-label', label);
  list.hidden = true;
  box.append(chips, entry, list);
  input.hidden = true;
  input.after(box);
  // A hidden control that is required would stop the form without a word.
  const required = input.required;
  input.required = false;

  const chosen = () => splitTokens(input.value);

  function close() {
    list.hidden = true;
    active = -1;
    entry.setAttribute('aria-expanded', 'false');
    entry.removeAttribute('aria-activedescendant');
  }

  /** @param {number} at */
  function activate(at) {
    active = at;
    lines.forEach(({ node }, index) => node.setAttribute('aria-selected', String(index === at)));
    const node = lines[at]?.node;
    if (node === undefined) {
      entry.removeAttribute('aria-activedescendant');
      return;
    }
    entry.setAttribute('aria-activedescendant', node.id);
    node.scrollIntoView({ block: 'nearest' });
  }

  function open() {
    if (entry.disabled) return;
    const typed = entry.value.trim();
    /** @type {{ value: string, name: string, note?: string }[]} */
    const shown = matchingOffers(offers, chosen(), typed, repeat).map(({ value, label: note }) => ({ value, name: value, note }));
    if (!fixed && isNew(typed, offers, chosen(), repeat)) shown.push({ value: typed, name: `Add \u201c${typed}\u201d` });
    lines = shown.map(({ value, name, note }, index) => {
      const node = element('span', 'token-line');
      node.id = `${listId}-${index}`;
      node.setAttribute('role', 'option');
      node.append(element('span', 'token-name', name));
      if (note !== undefined && note !== value) node.append(element('span', 'token-note', note));
      node.addEventListener('click', () => take(value));
      return { value, node };
    });
    list.replaceChildren(...lines.map(({ node }) => node));
    activate(-1);
    list.hidden = lines.length === 0;
    entry.setAttribute('aria-expanded', String(lines.length > 0));
  }

  /** @param {string[]} tokens */
  function write(tokens) {
    const text = joinTokens(tokens);
    if (text !== joinTokens(chosen())) {
      input.value = text;
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
    refresh();
  }

  /** Adds a value and keeps the list open for the next one. @param {string} typed */
  function take(typed) {
    const { tokens, refused } = addTokens(chosen(), typed, offers, fixed, repeat);
    entry.value = joinTokens(refused);
    entry.setCustomValidity(refused.length === 0 ? '' : `Not one of: ${offers.map(({ value }) => value).join(', ')}`);
    write(tokens);
    if (document.activeElement === entry) open();
  }

  /** What is typed but not added yet must not be lost by a save. */
  function commit() {
    if (entry.value.trim() !== '') take(entry.value);
  }

  function refresh() {
    const tokens = chosen();
    chips.replaceChildren(
      ...tokens.map((token, index) => {
        const chip = element('span', 'token-chip', token);
        const remove = /** @type {HTMLButtonElement} */ (element('button', 'token-remove', '\u00d7'));
        remove.type = 'button';
        remove.disabled = input.disabled;
        remove.setAttribute('aria-label', `Remove ${token}`);
        remove.addEventListener('click', () => {
          write(chosen().filter((_, at) => at !== index));
          entry.focus();
        });
        chip.append(remove);
        return chip;
      }),
    );
    entry.disabled = input.disabled;
    entry.title = input.title;
    entry.required = required && tokens.length === 0;
    entry.placeholder = tokens.length === 0 ? input.placeholder : '';
    if (input.getAttribute('aria-invalid') === 'true') entry.setAttribute('aria-invalid', 'true');
    else entry.removeAttribute('aria-invalid');
  }

  // A press in the list must not take the focus, which would add the unfinished text.
  list.addEventListener('mousedown', (event) => event.preventDefault());
  box.addEventListener('click', (event) => {
    if (event.target === box || event.target === chips) entry.focus();
  });
  entry.addEventListener('focus', open);
  entry.addEventListener('click', () => {
    if (list.hidden) open();
  });
  entry.addEventListener('input', () => {
    entry.setCustomValidity('');
    // A comma ends a value, also in a pasted text.
    const comma = entry.value.lastIndexOf(',');
    if (comma !== -1) {
      const rest = entry.value.slice(comma + 1).trimStart();
      take(entry.value.slice(0, comma));
      if (entry.value === '') entry.value = rest;
    }
    open();
  });
  entry.addEventListener('keydown', (event) => {
    // Enter that ends a composed character is not for the list.
    if (event.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (list.hidden) open();
      if (lines.length === 0) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      activate(active === -1 && step === -1 ? lines.length - 1 : (active + step + lines.length) % lines.length);
    } else if (event.key === 'Enter') {
      if (active !== -1) take(lines[active].value);
      else if (entry.value.trim() !== '') take(entry.value);
      // An empty box lets Enter send the form it is in.
      else return;
      event.preventDefault();
    } else if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      close();
    } else if (event.key === 'Backspace' && entry.value === '' && !input.disabled) {
      write(chosen().slice(0, -1));
      open();
    }
  });
  entry.addEventListener('blur', () => {
    commit();
    close();
    input.dispatchEvent(new Event('blur'));
  });

  refresh();
  return {
    input,
    refresh,
    commit,
    setOffers(next) {
      offers = next;
      if (document.activeElement === entry) open();
    },
  };
}
