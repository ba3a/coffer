/**
 * The media surfaces of the catalogs (specs/plugins.md, section 8). The module
 * imports nothing, so that the registry of the core can read it too.
 */
export const CATALOG_SURFACES = Object.freeze({
  /** The introduction of a catalog, and the body and the `markdown` fields of an item, with the options of `post-body`. */
  'catalog-item': Object.freeze({}),
});
