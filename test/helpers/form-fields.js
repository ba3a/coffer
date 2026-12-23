/**
 * The field set that an editing page carries, which the front-matter route wants back.
 *
 * @param {string} html
 * @returns {string} Empty for a page without the form.
 */
export function fieldsOfPage(html) {
  const carried = /data-fields="([^"]*)"/.exec(html)?.[1] ?? '';
  return carried.replace(/&(quot|#39|lt|gt|amp);/g, (_, name) => ({ quot: '"', '#39': "'", lt: '<', gt: '>', amp: '&' })[/** @type {'amp'} */ (name)]);
}
