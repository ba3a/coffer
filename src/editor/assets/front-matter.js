/**
 * The front matter form of the editor page. The server does the reading and
 * writing of the YAML (`api/.../front-matter`); this module keeps the form and
 * the text of the Markdown pane in step. The controller has no DOM and no
 * globals, so node tests can drive it with a fake server and fake timers.
 */

/** Milliseconds of quiet after the last keystroke before the form is written into the text. */
export const FORM_DELAY = 300;

/** The value of each control by field key: a boolean of a checkbox, the values of the controls of a group by their key, else a text. @typedef {Record<string, any>} FormValues */

/**
 * One problem of the text. Without `kind` it is an error.
 *
 * @typedef {{ field: string | null, message: string, kind?: 'warning' }} FieldProblem
 */

/**
 * @typedef {object} FormState
 * @property {boolean} parsed False when the YAML cannot be read: the form has nothing to show then.
 * @property {FormValues} form
 * @property {string} more
 * @property {FieldProblem[]} problems
 * @property {string} typesetTitle The title as the page shows it; empty when there is none.
 * @property {string[]} locked The fields whose value only the YAML box can show.
 */

/**
 * @typedef {object} ServerAnswer
 * @property {string} text
 * @property {boolean} parsed
 * @property {FormValues} form
 * @property {string} more
 * @property {FieldProblem[]} problems
 * @property {string} [typesetTitle]
 * @property {string[]} [locked]
 */

/**
 * The muted line under the title field.
 *
 * @param {FormState} state
 * @returns {string} The typeset title, or an empty string when it equals the typed title (the line is hidden then).
 */
export function typesetLine(state) {
  const shown = state.typesetTitle;
  const typed = String(state.form.title ?? '');
  return shown === '' || shown === typed.trim() || shown === typed ? '' : shown;
}

/**
 * Shows the value of a field in its control. A picker of a date takes only its
 * own format, and a select only its options: a value that they would lose is
 * shown as text, or added as an option.
 *
 * @param {any} element An input, textarea or select.
 * @param {string | boolean} value
 */
export function showValue(element, value) {
  if (element.type === 'checkbox') {
    element.checked = value === true;
    return;
  }
  const text = String(value);
  if (element.options !== undefined) {
    if (![...element.options].some((option) => option.value === text)) element.add(new element.ownerDocument.defaultView.Option(text, text));
    element.value = text;
    return;
  }
  const picker = element.dataset.picker;
  if (picker !== undefined) {
    const picked = picker === 'datetime-local' ? text.replace(' ', 'T') : text;
    // A day without a time is a value of its own, which the picker of a time would lose.
    element.type = /^\d{4}-\d\d-\d\d$/.test(text) ? 'date' : picker;
    element.value = picked;
    if (element.value === picked) return;
    element.type = 'text';
  }
  if (element.value !== text) element.value = text;
}

/**
 * @param {any} element
 * @returns {string | boolean} The value of the control, as the server takes it.
 */
export function valueOf(element) {
  if (element.type === 'checkbox') return element.checked;
  return element.type === 'datetime-local' ? element.value.replace('T', ' ') : element.value;
}

/**
 * @param {FormValues} form
 * @param {{ field?: string, sub?: string }} control The `data-` attributes of a control.
 * @returns {string | boolean} The value that the control shows.
 */
export function valueFor(form, { field = '', sub }) {
  return (sub === undefined ? form[field] : form[field]?.[sub]) ?? '';
}

/**
 * @param {FormValues} form
 * @param {{ field?: string, sub?: string }} control
 * @param {string | boolean} value
 * @returns {FormValues} The change of the form when the control gets a value; a group goes as a whole.
 */
export function changeFor(form, { field = '', sub }, value) {
  return { [field]: sub === undefined ? value : { ...form[field], [sub]: value } };
}

/**
 * Adds the time to a day, or takes it away.
 *
 * @param {string} value
 * @returns {string}
 */
export function toggleTime(value) {
  return value.includes(' ') ? value.slice(0, value.indexOf(' ')) : `${value} 00:00`;
}

/**
 * Sorts problems under their field.
 *
 * @param {FieldProblem[]} problems
 * @returns {{ all: string[], byField: Record<string, string[]> }} `all` is the list at the top: every problem, with the field named; `byField` has the messages for under each field (`more` for the YAML text).
 */
export function groupProblems(problems) {
  /** @type {Record<string, string[]>} */
  const byField = {};
  for (const problem of problems) {
    if (problem.field === null) continue;
    if (!Object.hasOwn(byField, problem.field)) byField[problem.field] = [];
    byField[problem.field].push(problem.message);
  }
  return { all: problems.map((problem) => problem.message), byField };
}

/**
 * @param {string} before
 * @param {string} after
 * @returns {{ from: number, to: number, insert: string }} The smallest single change that turns `before` into `after`, so the cursor in the body stays where it is.
 */
export function smallestChange(before, after) {
  let start = 0;
  const limit = Math.min(before.length, after.length);
  while (start < limit && before[start] === after[start]) start++;
  let end = 0;
  while (end < limit - start && before[before.length - 1 - end] === after[after.length - 1 - end]) end++;
  return { from: start, to: before.length - end, insert: after.slice(start, after.length - end) };
}

/**
 * Where the body starts: after the closing `---` line of the front matter. Reads
 * the front matter like the build does (`src/editor/front-matter.js`, which
 * needs the YAML parser and so cannot load in the browser).
 *
 * @param {string} text
 * @returns {number} 0 when the text has no front matter.
 */
export function bodyStart(text) {
  const bom = text.startsWith('﻿') ? 1 : 0;
  const source = text.slice(bom);
  const open = /^---[ \t]*\r?\n/.exec(source);
  if (open === null) return 0;
  const rest = source.slice(open[0].length);
  const close = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (close === null) return 0;
  return bom + open[0].length + close.index + close[0].length;
}

/**
 * @typedef {object} ControllerOptions
 * @property {(request: { text: string, form?: FormValues, more?: string }) => Promise<ServerAnswer>} call Asks the server to read or to merge.
 * @property {() => string} getText The whole text of the Markdown pane.
 * @property {(text: string) => void} replaceText Puts a new whole text into the pane as an edit of the user (saved, one undo step).
 * @property {(state: FormState, source: 'text' | 'form') => void} render Shows the state; `source` says what changed it. For `form` the fields keep what was typed.
 * @property {(error: Error) => void} [onError] Called when a request fails. The pane text stays as it is; `flush` still resolves.
 * @property {number} [delay]
 * @property {(fn: () => void, ms: number) => any} [setTimer]
 * @property {(id: any) => void} [clearTimer]
 */

/**
 * @param {ControllerOptions} options
 */
export function createFrontMatterForm(options) {
  const { call, getText, replaceText, render } = options;
  const onError = options.onError ?? (() => {});
  const delay = options.delay ?? FORM_DELAY;
  const setTimer = options.setTimer ?? ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = options.clearTimer ?? ((id) => clearTimeout(id));

  /** @type {FormState} */
  let state = {
    parsed: false,
    form: {},
    more: '',
    problems: [],
    typesetTitle: '',
    locked: [],
  };
  /** Whether the YAML of the last answer could be read. */
  let readable = false;
  /** @type {any} */
  let timer = null;
  /** True while the form itself puts text into the pane. */
  let internal = false;
  /** Answers of older requests are dropped. */
  let latest = 0;
  /** The form has changes that are not in the text yet. */
  let dirty = false;

  /** @param {ServerAnswer} answer */
  const take = (answer) => {
    readable = answer.parsed;
    state = {
      parsed: answer.parsed,
      form: answer.form,
      more: answer.more,
      problems: answer.problems,
      typesetTitle: answer.typesetTitle ?? '',
      locked: answer.locked ?? [],
    };
  };

  /** Reads the form values and the other YAML out of the text of the pane. */
  async function read() {
    const id = ++latest;
    const text = getText();
    let answer;
    try {
      answer = await call({ text });
    } catch (error) {
      onError(/** @type {Error} */ (error));
      return;
    }
    if (id !== latest || dirty) return;
    take(answer);
    render(state, 'text');
  }

  /** Writes the form into the text of the pane, if the text did not change meanwhile. */
  async function write() {
    timer = null;
    if (!dirty) return;
    const id = ++latest;
    const text = getText();
    let answer;
    try {
      answer = await call({ text, form: state.form, more: state.more });
    } catch (error) {
      // The form stays dirty; the next edit or flush tries again. The text is not touched.
      onError(/** @type {Error} */ (error));
      return;
    }
    if (id !== latest) return;
    if (getText() !== text) {
      // The body changed while the server worked; merge again into the new text.
      schedule();
      return;
    }
    dirty = false;
    if (answer.text !== text) {
      internal = true;
      try {
        replaceText(answer.text);
      } finally {
        internal = false;
      }
    }
    // The fields keep what was typed; only the problems are new.
    readable = answer.parsed;
    state = { ...state, problems: answer.problems, typesetTitle: answer.typesetTitle ?? '', locked: answer.locked ?? [] };
    render(state, 'form');
  }

  function schedule() {
    if (timer !== null) clearTimer(timer);
    timer = setTimer(() => void write(), delay);
  }

  return {
    get state() {
      return state;
    },
    /** First read, when the page has loaded the text. */
    load: read,
    /** Called after each edit of the Markdown pane by the user. */
    docChanged() {
      if (internal) return;
      if (timer !== null) clearTimer(timer);
      timer = setTimer(() => {
        timer = null;
        void read();
      }, delay);
    },
    /**
     * Called when a field of the form changes.
     *
     * @param {Partial<FormValues> & { more?: string }} patch
     */
    edit(patch) {
      const { more, ...values } = patch;
      state = { ...state, form: { ...state.form, ...values }, more: more ?? state.more };
      dirty = true;
      schedule();
    },
    /** Writes at once: on blur of a field, and before a save. */
    async flush() {
      if (timer !== null) {
        clearTimer(timer);
        timer = null;
      }
      if (dirty) await write();
    },
    /**
     * After an edit of the YAML box: a key of a field that was typed there goes
     * to its control. YAML that cannot be read stays in the box, to be corrected.
     */
    async settle() {
      if (!dirty) return;
      await this.flush();
      if (readable) await read();
    },
  };
}
