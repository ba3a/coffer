/** Publish of a post that a test names by its source, or by its blog and slug. */

import { documentChecksApi } from '../../src/editor/api-publish.js';
import { editorKinds } from '../../src/editor/kinds.js';
import { checkPublish as check } from '../../src/editor/publish-checks.js';
import { runPublish as run } from '../../src/editor/publish.js';
import { postPublishChecks } from '../../src/plugins/blogs/editor/publish.js';

/** @typedef {Parameters<typeof postPublishChecks>[0]} PostSource */

/**
 * @param {PostSource} source
 * @param {string} [timezone]
 * @returns {import('../../src/editor/publish-document.js').PublishDocument}
 */
function publishDocumentOf(source, timezone) {
  return {
    id: source.slug,
    noun: 'post',
    file: source.file,
    paths: [source.kind === 'folder' ? source.dir : source.file],
    checks: () => postPublishChecks(source, timezone),
  };
}

/** @param {Omit<Parameters<typeof check>[0], 'document'> & { source: PostSource }} options */
export function checkPublish({ source, ...options }) {
  return check({ ...options, document: publishDocumentOf(source, options.timezone) });
}

/** @param {Omit<Parameters<typeof run>[0], 'document'> & { source: PostSource }} options */
export function runPublish({ source, ...options }) {
  return run({ ...options, document: publishDocumentOf(source, options.timezone) });
}

/** @param {Omit<Parameters<typeof documentChecksApi>[0], 'targets' | 'address'> & { blogId: string, slug: string }} options */
export function publishChecksApi({ blogId, slug, ...options }) {
  const targets = editorKinds({ site: options.site, config: options.config, root: options.root, now: options.now });
  return documentChecksApi({ ...options, targets, address: ['blogs', blogId, 'post', slug] });
}
