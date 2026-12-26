/**
 * A small document for the tests of the scripts of a page: it reads the HTML that the build wrote, and has the part of
 * the DOM that these scripts use. A selector is a list of simple ones, such as `h2`, `.name` and `[data-name]`.
 */

import assert from 'node:assert/strict';

import { decodeEntities } from '../../src/xml.js';

const VOID = new Set(['area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr']);
const RAW = new Set(['script', 'style']);

/** @param {FakeElement} element @param {string} selector */
function matches(element, selector) {
  return selector.split(',').some((one) => {
    const parsed = /^([a-z][a-z0-9]*)?((?:\.[\w-]+)*)(?:\[([\w-]+)(?:="([^"]*)")?\])?$/.exec(one.trim());
    assert.ok(parsed, `the script uses only simple selectors: ${one}`);
    const [, tag, classes, attribute, value] = parsed;
    const own = element.className.split(/\s+/);
    if (tag && element.localName !== tag) return false;
    if (!classes.split('.').filter(Boolean).every((name) => own.includes(name))) return false;
    if (attribute === undefined) return true;
    return element.attributes.has(attribute) && (value === undefined || element.attributes.get(attribute) === value);
  });
}

export class FakeElement {
  /** @param {string} localName @param {FakeDocument} document */
  constructor(localName, document) {
    this.localName = localName;
    this.ownerDocument = document;
    /** @type {Map<string, string>} */
    this.attributes = new Map();
    /** @type {(FakeElement | string)[]} */
    this.childNodes = [];
    /** @type {FakeElement | null} */
    this.parentNode = null;
    /** @type {Map<string, ((event: any) => unknown)[]>} */
    this.listeners = new Map();
    /** @type {string | undefined} What the user or a script gave a field. */
    this.typed = undefined;
    /** @type {boolean | undefined} */
    this.ticked = undefined;
    /** Whether the user typed what the browser cannot read, such as a day without a year: the value is then empty. */
    this.validity = { badInput: false };
  }

  /** @param {string} name */
  getAttribute(name) {
    return this.attributes.get(name) ?? null;
  }
  /** @param {string} name @param {string} value */
  setAttribute(name, value) {
    this.attributes.set(name, String(value));
  }
  /** @param {string} name */
  removeAttribute(name) {
    this.attributes.delete(name);
  }

  get className() {
    return this.getAttribute('class') ?? '';
  }
  set className(value) {
    this.setAttribute('class', value);
  }
  get name() {
    return this.getAttribute('name') ?? '';
  }
  get href() {
    return this.getAttribute('href') ?? '';
  }
  set href(value) {
    this.setAttribute('href', value);
  }
  set min(/** @type {string} */ value) {
    this.setAttribute('min', value);
    // Chrome empties a date that is not complete, also when the value is the same.
    this.validity.badInput = false;
  }
  get min() {
    return this.getAttribute('min') ?? '';
  }
  get hidden() {
    return this.attributes.has('hidden');
  }
  set hidden(value) {
    if (value) this.setAttribute('hidden', '');
    else this.removeAttribute('hidden');
  }
  get checked() {
    return this.ticked ?? this.attributes.has('checked');
  }
  set checked(value) {
    this.ticked = value;
  }
  /** @returns {string} */
  get value() {
    if (this.typed !== undefined) return this.typed;
    if (this.localName === 'select') return this.querySelector('option')?.value ?? '';
    return this.localName === 'textarea' ? this.textContent : (this.getAttribute('value') ?? '');
  }
  set value(value) {
    this.typed = value;
  }
  /** @returns {Record<string, string>} */
  get dataset() {
    return Object.fromEntries([...this.attributes].filter(([name]) => name.startsWith('data-')).map(([name, value]) => [name.slice(5).replace(/-(\w)/g, (_, letter) => letter.toUpperCase()), value]));
  }

  get children() {
    return this.childNodes.filter((node) => node instanceof FakeElement);
  }
  get nextElementSibling() {
    const around = this.parentNode?.children ?? [];
    return around[around.indexOf(this) + 1] ?? null;
  }
  /** @returns {string} */
  get textContent() {
    return this.childNodes.map((node) => (typeof node === 'string' ? node : node.textContent)).join('');
  }
  set textContent(value) {
    this.replaceChildren(value);
  }
  /** @param {(FakeElement | string)[]} nodes */
  append(...nodes) {
    for (const node of nodes) if (typeof node !== 'string') node.parentNode = this;
    this.childNodes.push(...nodes);
  }
  /** @param {(FakeElement | string)[]} nodes */
  replaceChildren(...nodes) {
    // A browser takes the focus from an element that is removed.
    if (this.descendants().includes(/** @type {FakeElement} */ (this.ownerDocument.activeElement))) this.ownerDocument.activeElement = null;
    this.childNodes = [];
    this.append(...nodes);
  }

  /** @returns {FakeElement[]} */
  descendants() {
    return this.children.flatMap((child) => [child, ...child.descendants()]);
  }
  /** @param {string} selector */
  querySelectorAll(selector) {
    return this.descendants().filter((element) => matches(element, selector));
  }
  /** @param {string} selector */
  querySelector(selector) {
    return this.querySelectorAll(selector)[0] ?? null;
  }
  /** @param {string} selector @returns {FakeElement | null} */
  closest(selector) {
    return matches(this, selector) ? this : (this.parentNode?.closest(selector) ?? null);
  }

  /** The fields of a form, by position and by name, also those outside it that name it. */
  get elements() {
    const id = this.getAttribute('id');
    const fields = this.ownerDocument
      .querySelectorAll('input, select, textarea, button, fieldset')
      .filter((field) => (field.attributes.has('form') ? field.getAttribute('form') === id : field.closest('form') === this));
    return Object.assign(fields, Object.fromEntries(fields.filter(({ name }) => name !== '').map((field) => [field.name, field])));
  }

  focus() {
    this.ownerDocument.activeElement = this;
  }
  /** @param {string} type @param {(event: any) => unknown} listener */
  addEventListener(type, listener) {
    this.listeners.set(type, [...(this.listeners.get(type) ?? []), listener]);
  }
  /** Calls the listeners of the element and of those around it. @param {string} type @param {object} [event] */
  async fire(type, event = {}) {
    /** @type {FakeElement | null} */
    let at = this;
    while (at) {
      for (const listener of at.listeners.get(type) ?? []) await listener({ type, preventDefault: () => {}, ...event });
      at = at.parentNode;
    }
  }
  /** Presses a button, which then has the focus. */
  async click() {
    this.focus();
    await this.fire('click');
  }
  /** Types in a field, or chooses an option. @param {string} value */
  async type(value) {
    this.value = value;
    this.validity.badInput = false;
    await this.fire('input');
  }
  /** @param {boolean} checked */
  async tick(checked = true) {
    this.checked = checked;
    await this.fire('input');
  }
  /** Whether the element and all around it are shown. */
  get isShown() {
    /** @type {FakeElement | null} */
    let at = this;
    while (at && !at.hidden) at = at.parentNode;
    return at === null;
  }
}

export class FakeDocument extends FakeElement {
  /** @param {string} html */
  constructor(html) {
    super('#document', /** @type {any} */ (null));
    this.ownerDocument = this;
    /** @type {FakeElement | null} */
    this.activeElement = null;
    /** @type {FakeElement} */
    let at = this;
    /** @type {string | null} */
    let raw = null;
    for (const [token, close, open, attributes, text] of html.matchAll(/<!--[\s\S]*?-->|<![^>]*>|<\/([a-z][a-z0-9]*)\s*>|<([a-z][a-z0-9]*)((?:[^>"]|"[^"]*")*)>|([^<]+|<)/gi)) {
      if (raw !== null && close !== raw) at.append(token);
      else if (close !== undefined) {
        raw = null;
        assert.equal(at.localName, close, 'the elements of the page are nested');
        at = /** @type {FakeElement} */ (at.parentNode);
      } else if (open !== undefined) {
        const element = this.createElement(open);
        for (const [, name, value = ''] of attributes.matchAll(/([^\s="/]+)(?:="([^"]*)")?/g)) element.setAttribute(name, decodeEntities(value, { html: true }));
        at.append(element);
        if (!VOID.has(open) && !attributes.endsWith('/')) at = element;
        if (RAW.has(open)) raw = open;
      } else if (text !== undefined) at.append(decodeEntities(text, { html: true }));
    }
  }

  /** @param {string} name */
  createElement(name) {
    return new FakeElement(name, this);
  }
  /** @param {string} id */
  getElementById(id) {
    return this.querySelector(`[id="${id}"]`);
  }
}
