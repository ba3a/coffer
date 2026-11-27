/**
 * @typedef {object} Tab
 * @property {Record<string, string | undefined>} dataset
 * @property {(name: string, value: string) => void} setAttribute
 * @property {(type: 'click', handler: () => void) => void} addEventListener
 */

/**
 * Wire the narrow-screen tabs that switch between the source and the preview.
 * @param {{ querySelectorAll: (selector: string) => Iterable<Tab> }} root
 * @param {{ dataset: Record<string, string | undefined> }} panes
 */
export function mountPaneTabs(root, panes) {
  const tabs = [...root.querySelectorAll('[data-pane-tab]')];
  const show = (/** @type {string} */ which) => {
    panes.dataset.pane = which;
    for (const tab of tabs) tab.setAttribute('aria-pressed', String(tab.dataset.paneTab === which));
  };
  for (const tab of tabs) tab.addEventListener('click', () => show(tab.dataset.paneTab || 'source'));
  return show;
}
