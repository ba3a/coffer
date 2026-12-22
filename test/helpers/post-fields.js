/** The front-matter form of a post, in the order of the table in `docs/posts.md`, without the keys plugins add. */

import { fieldProblems as problems, mergeFrontMatter as merge, readFrontMatter as read } from '../../src/editor/front-matter.js';

/** @type {readonly import('../../src/plugins/api.js').EditorField[]} */
const POST_FIELDS = Object.freeze([
  { key: 'title', type: 'string', first: true },
  { key: 'date', type: 'datetime', first: true },
  { key: 'tags', type: 'list', of: 'string', first: true },
  { key: 'summary', type: 'string', first: true },
  { key: 'draft', type: 'boolean', first: true },
]);

/** @param {string} text @param {Parameters<typeof read>[1]} [fields] */
export const readFrontMatter = (text, fields = POST_FIELDS) => read(text, fields);

/** @param {string} text @param {Record<string, any>} form @param {string} more @param {Parameters<typeof merge>[3]} [fields] */
export const mergeFrontMatter = (text, form, more, fields = POST_FIELDS) => merge(text, form, more, fields);

/** @param {string[]} messages @param {Parameters<typeof problems>[1]} [fields] */
export const fieldProblems = (messages, fields = POST_FIELDS) => problems(messages, fields);
