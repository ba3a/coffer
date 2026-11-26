/**
 * The preview pane: keeps the scroll position of the iframe across reloads,
 * the Ctrl+\\ key and the split between the panes. The page in the iframe
 * reloads itself when the dev server sends `reload` on its event stream, so
 * this code only has to put the scroll position back.
 */

/**
 * The part of a window the keeper uses.
 *
 * @typedef {object} ScrollWindow
 * @property {number} scrollX
 * @property {number} scrollY
 * @property {(x: number, y: number) => void} scrollTo
 * @property {(name: string, listener: () => void, options?: { passive: boolean }) => void} addEventListener
 * @property {(callback: () => void) => unknown} [requestAnimationFrame]
 * @property {object} [document]
 */

/**
 * Remembers the scroll position of the document in the iframe and puts it
 * back into the next one. Call `attach` each time the iframe has loaded.
 */
export function createScrollKeeper() {
  let x = 0;
  let y = 0;
  const seen = new WeakSet();
  return {
    /**
     * @param {ScrollWindow} win The window of the document that has just loaded.
     */
    attach(win) {
      // One document gets its listeners once, even if both the early check and the load event call this.
      // The key is the document: the window of an iframe stays the same object across navigations.
      let key;
      try {
        key = win.document ?? win;
      } catch {
        return;
      }
      if (seen.has(key)) return;
      seen.add(key);
      try {
        let restoring = true;
        win.scrollTo(x, y);
        // Images and fonts may change the height after the load; try once more.
        const settle = () => {
          win.scrollTo(x, y);
          restoring = false;
        };
        if (typeof win.requestAnimationFrame === 'function') win.requestAnimationFrame(settle);
        else settle();
        const remember = () => {
          if (restoring) return;
          x = win.scrollX;
          y = win.scrollY;
        };
        win.addEventListener('scroll', remember, { passive: true });
        // Scrolling is saved as it happens. On the way out only a real position counts: a short page,
        // such as the build error page, cannot scroll, and its 0 is not the author's position.
        win.addEventListener('pagehide', () => {
          if (win.scrollX !== 0 || win.scrollY !== 0) remember();
        });
      } catch {
        // A window that cannot be read keeps the browser's own behavior.
      }
    },
  };
}

/**
 * @param {{ key: string, ctrlKey?: boolean, metaKey?: boolean, altKey?: boolean }} event
 * @returns {boolean} Whether the key hides or shows the preview.
 */
export function isTogglePreviewKey(event) {
  return event.key === '\\' && (event.ctrlKey === true || event.metaKey === true) && event.altKey !== true;
}

/**
 * @param {number} pointer Pointer position along the panes.
 * @param {number} start Start of the panes.
 * @param {number} size Size of the panes.
 * @returns {number} The share of the source pane, between 0.15 and 0.85.
 */
export function splitRatio(pointer, start, size) {
  if (!(size > 0)) return 0.5;
  return Math.min(0.85, Math.max(0.15, (pointer - start) / size));
}

/**
 * Calls `attach` for the document in the frame when that document has already loaded,
 * so the first load is not lost if it finished before the `load` listener was added.
 *
 * @param {{ contentWindow: any, contentDocument?: any }} frame
 * @param {(win: any) => void} attach
 * @returns {boolean} Whether a loaded document was found.
 */
export function attachIfLoaded(frame, attach) {
  try {
    const doc = frame.contentDocument;
    const win = frame.contentWindow;
    if (!win || !doc || doc.readyState !== 'complete') return false;
    if (String(win.location?.href) === 'about:blank') return false;
    attach(win);
    return true;
  } catch {
    return false;
  }
}
