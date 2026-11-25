import { Prec } from '@codemirror/state';
import { Decoration, EditorView, ViewPlugin, keymap } from '@codemirror/view';

/**
 * HTML comments in the source: where they are, how they look, and Ctrl+/ to
 * comment lines out or back in. The scan follows the build: a comment runs from
 * `<!--` to the next `-->`, `<!-->` and `<!--->` are empty comments, and one that
 * is never closed is no comment. Code is no place for a comment, so fenced code
 * and inline code are skipped.
 */

/**
 * @typedef {{ from: number, to: number }} Range
 */

const FENCE_OPEN = /^ {0,3}(`{3,}|~{3,})/;
const COMMENT_OR_CODE = /(`+)(?:(?!\n[ \t]*\n)[^])*?\1(?!`)|<!--(?:-?>|[^]*?-->)/g;

/**
 * The fenced code blocks of a text, each from the start of its opening line to
 * the end of its closing line (or of the text).
 *
 * @param {string} text
 * @returns {Range[]}
 */
export function fencedRanges(text) {
  /** @type {Range[]} */
  const ranges = [];
  let open = null;
  let offset = 0;
  for (const line of text.split('\n')) {
    const end = offset + line.length;
    if (open === null) {
      const found = FENCE_OPEN.exec(line);
      if (found !== null) open = { from: offset, mark: found[1] };
    } else if (new RegExp(`^ {0,3}\\${open.mark[0]}{${open.mark.length},}[ \\t\\r]*$`).test(line)) {
      ranges.push({ from: open.from, to: end });
      open = null;
    }
    offset = end + 1;
  }
  if (open !== null) ranges.push({ from: open.from, to: text.length });
  return ranges;
}

/**
 * The comments and the inline code spans of a text outside fenced code.
 *
 * @param {string} text
 * @returns {{ comments: Range[], code: Range[], fences: Range[] }}
 */
export function scanComments(text) {
  const fences = fencedRanges(text);
  /** @type {Range[]} */
  const comments = [];
  /** @type {Range[]} */
  const code = [];
  let from = 0;
  /** @param {number} to */
  const segment = (to) => {
    if (to <= from) return;
    const part = text.slice(from, to);
    for (const found of part.matchAll(COMMENT_OR_CODE)) {
      const range = { from: from + found.index, to: from + found.index + found[0].length };
      (found[0].startsWith('<!--') ? comments : code).push(range);
    }
  };
  for (const fence of fences) {
    segment(fence.from);
    from = fence.to;
  }
  segment(text.length);
  return { comments, code, fences };
}

// One comment covers the whole line: its body holds no other `<!--` or `-->`.
const WHOLE_COMMENT = /^(\s*)<!-- ?((?:(?!-->|<!--).)*?) ?-->(\s*)$/;

/**
 * Comments the selected lines out, or back in when every one of them is a
 * comment on its own. Blank lines stay as they are. A line that holds `-->`
 * cannot be wrapped in a comment, so nothing changes then.
 *
 * @param {{ state: import('@codemirror/state').EditorState, dispatch: (spec: import('@codemirror/state').TransactionSpec) => void }} view
 * @returns {boolean}
 */
export function toggleComment({ state, dispatch }) {
  const { doc } = state;
  const numbers = new Set();
  for (const range of state.selection.ranges) {
    const first = doc.lineAt(range.from);
    let last = doc.lineAt(range.to);
    if (range.to > range.from && range.to === last.from && last.number > first.number) {
      last = doc.line(last.number - 1);
    }
    for (let n = first.number; n <= last.number; n++) numbers.add(n);
  }
  const lines = [...numbers].map((n) => doc.line(n)).filter((line) => line.text.trim() !== '');
  if (lines.length === 0) return true;
  const uncomment = lines.every((line) => WHOLE_COMMENT.test(line.text));
  if (!uncomment && lines.some((line) => line.text.includes('-->'))) return true;
  const changes = lines.map((line) => {
    if (uncomment) {
      const [, indent, body, tail] = /** @type {RegExpExecArray} */ (WHOLE_COMMENT.exec(line.text));
      return { from: line.from, to: line.to, insert: indent + body + tail };
    }
    const body = line.text.trimEnd();
    const indent = /^\s*/.exec(body)?.[0] ?? '';
    return {
      from: line.from,
      to: line.to,
      insert: `${indent}<!-- ${body.slice(indent.length)} -->${line.text.slice(body.length)}`,
    };
  });
  dispatch({ changes, userEvent: 'input.comment', scrollIntoView: true });
  return true;
}

const dimmed = Decoration.mark({ class: 'cm-coffer-comment' });

const dimPlugin = ViewPlugin.fromClass(
  class {
    /** @param {EditorView} view */
    constructor(view) {
      this.decorations = this.build(view);
    }
    /** @param {import('@codemirror/view').ViewUpdate} update */
    update(update) {
      if (update.docChanged) this.decorations = this.build(update.view);
    }
    /** @param {EditorView} view */
    build(view) {
      const { comments } = scanComments(view.state.doc.toString());
      return Decoration.set(comments.filter((c) => c.to > c.from).map((c) => dimmed.range(c.from, c.to)));
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const theme = EditorView.baseTheme({
  '.cm-coffer-comment': { opacity: '0.5', fontStyle: 'italic' },
});

/**
 * Dims HTML comments and binds Ctrl+/ (Cmd+/ on a Mac).
 *
 * @returns {import('@codemirror/state').Extension[]}
 */
export function commentExtensions() {
  return [dimPlugin, theme, Prec.high(keymap.of([{ key: 'Mod-/', run: toggleComment }]))];
}
