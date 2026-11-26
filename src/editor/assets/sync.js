/**
 * Scroll sync between the Markdown source and the preview. The build marks the
 * top-level blocks of the page with `data-source-line` (1-based line in the
 * file). A position in one pane maps to the nearest marked block in the other.
 */

/**
 * @typedef {object} Mark
 * @property {number} line 1-based source line of the block.
 * @property {number} top Distance of the block from the top of the page, in pixels.
 */

/**
 * Reads the marks of a document, ordered by line.
 *
 * @param {{ querySelectorAll: (selector: string) => Iterable<any> }} doc
 * @param {number} scrollY Scroll position of the document's window.
 * @returns {Mark[]}
 */
export function collectMarks(doc, scrollY) {
  /** @type {Mark[]} */
  const marks = [];
  for (const element of doc.querySelectorAll('[data-source-line]')) {
    const line = Number(element.getAttribute('data-source-line'));
    if (!Number.isInteger(line) || line < 1) continue;
    marks.push({ line, top: element.getBoundingClientRect().top + scrollY });
  }
  marks.sort((a, b) => a.line - b.line || a.top - b.top);
  return marks;
}

/**
 * @param {Mark[]} marks
 * @param {'line' | 'top'} key
 * @param {number} value
 * @returns {number} Index of the last mark whose `key` is at most `value`, or -1.
 */
function lastAtMost(marks, key, value) {
  let found = -1;
  for (let i = 0; i < marks.length; i++) {
    if (marks[i][key] <= value) found = i;
    else break;
  }
  return found;
}

/**
 * @param {Mark[]} marks
 * @param {number} line
 * @returns {number | null} The preview position of a source line, or null without marks.
 */
export function lineToTop(marks, line) {
  if (marks.length === 0) return null;
  const i = lastAtMost(marks, 'line', line);
  if (i < 0) return 0;
  const a = marks[i];
  const b = marks[i + 1];
  if (b === undefined || b.line === a.line) return a.top;
  return Math.max(a.top, a.top + ((line - a.line) / (b.line - a.line)) * (b.top - a.top));
}

/**
 * @param {Mark[]} marks
 * @param {number} top
 * @returns {number | null} The source line at a preview position, or null without marks.
 */
export function topToLine(marks, top) {
  if (marks.length === 0) return null;
  const i = lastAtMost(marks, 'top', top);
  if (i < 0) return 1;
  const a = marks[i];
  const b = marks[i + 1];
  if (b === undefined || b.top <= a.top) return a.line;
  return Math.max(a.line, Math.round(a.line + ((top - a.top) / (b.top - a.top)) * (b.line - a.line)));
}

/**
 * @typedef {object} Pane
 * @property {() => number} get Current scroll position.
 * @property {(position: number) => void} set Scrolls at once, without animation.
 */

/**
 * Links the two panes. A scroll that this code causes is recognised by its
 * position and not passed back, so the panes cannot drive each other in a loop.
 *
 * @param {object} options
 * @param {Pane} options.source Position is the top source line.
 * @param {Pane} options.preview Position is the scroll offset in pixels.
 * @param {() => Mark[]} options.marks Marks of the current preview document.
 * @param {number | { source: number, preview: number }} [options.tolerance] By how much a scroll still counts as
 *   the one that was caused: lines for the source, pixels for the preview.
 */
export function createScrollSync({ source, preview, marks, tolerance = 1 }) {
  const limit = typeof tolerance === 'number' ? { source: tolerance, preview: tolerance } : tolerance;
  let held = false;
  /** @type {{ source: number | null, preview: number | null }} */
  const pending = { source: null, preview: null };

  /**
   * @param {'source' | 'preview'} name
   * @param {Pane} pane
   * @param {number} position
   */
  function move(name, pane, position) {
    const before = pane.get();
    if (Math.abs(before - position) <= limit[name]) return;
    pane.set(position);
    const after = pane.get();
    // Only a pane that moved raises a scroll event; remember where it landed.
    pending[name] = after !== before ? after : null;
  }

  /**
   * @param {'source' | 'preview'} name
   * @param {Pane} pane
   * @returns {boolean} Whether the event came from this code.
   */
  function ours(name, pane) {
    const expected = pending[name];
    if (expected === null) return false;
    pending[name] = null;
    return Math.abs(pane.get() - expected) <= limit[name];
  }

  return {
    /** Call when the source pane scrolls. */
    sourceScrolled() {
      if (ours('source', source)) return;
      const top = lineToTop(marks(), source.get());
      if (top !== null) move('preview', preview, top);
    },
    /** Call when the preview scrolls. */
    previewScrolled() {
      if (held) return;
      if (ours('preview', preview)) return;
      const line = topToLine(marks(), preview.get());
      if (line !== null) move('source', source, line);
    },
    /**
     * Ignores the scroll of the preview while true. Use it while a reloaded preview restores its own
     * position, so that the restore does not move the source.
     *
     * @param {boolean} on
     */
    holdPreview(on) {
      held = on;
      pending.preview = null;
    },
    /** Forget caused scrolls, for example when a new document has loaded in the preview. */
    reset() {
      pending.source = null;
      pending.preview = null;
    },
  };
}

/**
 * Connects a document that has just loaded in the preview frame. The scroll keeper restores the old
 * position in it, and those scrolls must not move the source, so they are held until it has settled.
 *
 * @param {ReturnType<typeof createScrollSync>} sync
 * @param {any} win Window of the loaded document. Call this after the scroll keeper attached.
 * @param {WeakSet<object>} seen Documents that are connected already.
 */
export function connectDocument(sync, win, seen) {
  const doc = win.document;
  if (seen.has(doc)) return;
  seen.add(doc);
  sync.reset();
  sync.holdPreview(true);
  win.addEventListener('scroll', () => sync.previewScrolled(), { passive: true });
  const release = () => sync.holdPreview(false);
  if (typeof win.requestAnimationFrame === 'function') {
    // The keeper restores in the next frame; its scroll events arrive one frame later.
    win.requestAnimationFrame(() => win.requestAnimationFrame(release));
  } else {
    release();
  }
}
