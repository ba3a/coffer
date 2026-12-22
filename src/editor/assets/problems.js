/**
 * The problems panel under the preview: the errors and warnings of the open
 * post in the last dev build. Each entry moves the cursor of the source to its
 * place.
 */

/**
 * @param {{ lines: number, line: (n: number) => { from: number, to: number } }} doc A CodeMirror document, or the part of it used here.
 * @param {number} line 1-based line from the build.
 * @param {number} [column] 1-based column from the build.
 * @returns {number} The offset of that place; a line or column past the end is moved to the end, since the text may have changed since the build.
 */
export function cursorPosition(doc, line, column) {
  const n = Math.min(Math.max(1, Math.trunc(line)), doc.lines);
  const { from, to } = doc.line(n);
  return Math.min(from + Math.max(0, Math.trunc(column ?? 1) - 1), to);
}

/**
 * @param {import('../problems.js').Problem} problem
 * @returns {{ kind: string, place: string, message: string }}
 */
export function describeProblem(problem) {
  const kind = problem.kind === 'error' ? 'Error' : problem.kind === 'warning' ? 'Warning' : 'Heading';
  const place = problem.line === undefined ? '' : problem.column === undefined ? `${problem.line}` : `${problem.line}:${problem.column}`;
  return { kind, place, message: problem.message };
}

/**
 * @param {import('../problems.js').Problem[]} problems
 * @param {string} [noun] What the text calls the document.
 * @returns {string}
 */
export function problemsTitle(problems, noun = 'document') {
  return problems.length === 1 ? `1 problem in this ${noun}` : `${problems.length} problems in this ${noun}`;
}

/**
 * Fills the panel. The panel is hidden when the document has no problem.
 *
 * @param {{ panel: any, title: any, list: any }} parts The DOM elements of the panel.
 * @param {import('../problems.js').Problem[]} problems
 * @param {(problem: import('../problems.js').Problem) => void} onPick
 * @param {string} [noun] What the title calls the document.
 */
export function showProblems({ panel, title, list }, problems, onPick, noun) {
  /** @type {any} */
  const document = /** @type {any} */ (globalThis).document;
  panel.hidden = problems.length === 0;
  title.textContent = problems.length === 0 ? '' : problemsTitle(problems, noun);
  list.replaceChildren(
    ...problems.map((problem) => {
      const { kind, place, message } = describeProblem(problem);
      const item = document.createElement('li');
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'problem';
      button.dataset.kind = problem.kind;
      if (problem.line !== undefined) button.dataset.line = String(problem.line);
      const kindText = document.createElement('span');
      kindText.className = 'problem-kind';
      kindText.textContent = kind;
      const placeText = document.createElement('span');
      placeText.className = 'problem-place';
      placeText.textContent = place;
      button.append(kindText, placeText, document.createTextNode(message));
      button.addEventListener('click', () => onPick(problem));
      item.append(button);
      return item;
    }),
  );
}
