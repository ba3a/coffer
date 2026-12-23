/**
 * The field specs of the front matter of a post (specs/plugins.md, section
 * 10.3): one for every key that {@link ./posts.js} reads. A key that no spec
 * has, and that no plugin adds, gives a warning. `parsePostSource` checks the
 * values, with its own messages.
 */

/** @type {readonly import('../api.js').FieldSpec[]} */
export const POST_FIELDS = Object.freeze([
  { key: 'title', type: 'string', required: true },
  { key: 'date', type: 'datetime', required: true },
  { key: 'tags', type: 'list', of: 'string' },
  { key: 'summary', type: 'string' },
  // A path beside the post or a URL, so not the type `image`.
  { key: 'cover', type: 'string' },
  { key: 'index', type: 'enum', values: ['summary', 'full'] },
  { key: 'series', type: 'string' },
  { key: 'seriesPosition', type: 'number' },
  { key: 'lang', type: 'string' },
  { key: 'draft', type: 'boolean' },
  { key: 'aliases', type: 'list', of: 'string' },
  { key: 'location', type: 'string' },
  { key: 'camera', type: 'string' },
  { key: 'map', type: 'boolean' },
]);

/** The keys whose value is a mapping, or a list with mappings: no type of a field describes it. */
export const POST_MAPPING_KEYS = Object.freeze(['images', 'tracks', 'typography']);

/** Every key that the blogs read themselves. */
export const POST_KEYS = Object.freeze([...POST_FIELDS.map(({ key }) => key), ...POST_MAPPING_KEYS]);
