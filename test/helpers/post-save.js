/** Loading, saving and checking a post by its source, as the editor does through the `post` kind. */

import { loadText, saveText } from '../../src/editor/save.js';
import { postProblems as problemsOf } from '../../src/plugins/blogs/editor/posts.js';

export { problemsOf };

/** @typedef {Parameters<typeof problemsOf>[0]} PostSource */

/**
 * @param {PostSource} source
 * @param {string} [timezone]
 * @returns {{ text: string, version: string, problems: string[] }}
 */
export function loadPost(source, timezone) {
  return loadText(source.file, (text) => problemsOf(source, text, timezone));
}

/**
 * @param {PostSource} source
 * @param {string} text Text from the editor.
 * @param {string} baseVersion
 * @param {{ timezone?: string, rename?: (from: string, to: string) => void }} [options]
 */
export function savePost(source, text, baseVersion, options = {}) {
  return saveText(source.file, text, baseVersion, (next) => problemsOf(source, next, options.timezone), options);
}
