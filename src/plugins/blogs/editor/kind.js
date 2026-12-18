/** The editor kind `post` of a blog (specs/plugins.md, sections 11.3 and 11.5). */

import { basePathOf, convertToFolder, withBasePath } from '../../api.js';
import { PostError, parsePostSource } from '../posts.js';
import { loadTagMeta } from '../tags.js';
import { postUrl } from '../urls.js';
import { createPostDocument } from './api-posts.js';
import { listEditorPosts } from './list.js';
import { resolvePostFile } from './posts.js';
import { postPublishChecks } from './publish.js';

/**
 * The editing address of a post before addresses named the plugin and the kind:
 * `/__coffer/edit/{blog}/{slug}`. Bookmarks and links of that form keep working.
 *
 * @param {string[]} segments
 */
export function oldPostAddress(segments) {
  if (segments.length !== 2) return undefined;
  const [instance, id] = segments;
  return { instance, kind: 'post', id };
}

/**
 * @param {import('../../api.js').EditorContext} ectx
 * @param {string} id The slug.
 */
function postFile(ectx, id) {
  const { site, instance } = ectx;
  return resolvePostFile({ timezone: site.timezone, blogs: [instance.options] }, instance.id, id);
}

/** @type {import('../../api.js').EditorKind} */
export const postKind = {
  label: 'editor.kind.post',

  list(ectx) {
    const { site, paths, mode, instance } = ectx;
    const posts = listEditorPosts(
      { lang: site.lang, timezone: site.timezone, theme: site.theme, blogs: [instance.options] },
      { root: paths.configDir, now: mode.now },
    );
    return posts.map(({ blog: _blog, slug, date, ...rest }) => ({ id: slug, ...(date === undefined ? {} : { updated: date }), ...rest }));
  },

  locate(ectx, id) {
    const { site, instance } = ectx;
    const found = postFile(ectx, id);
    return {
      file: found.file,
      mediaDir: found.dir,
      flat: found.kind === 'file',
      pageUrl: withBasePath(postUrl({ prefix: instance.options.prefix ?? '' }, found.slug), basePathOf(site.baseUrl)),
      surface: 'post-body',
      body: 'required',
      files: () => [found.kind === 'folder' ? found.dir : found.file],
    };
  },

  publishChecks(ectx, id) {
    const { file, slug, kind, dir } = postFile(ectx, id);
    return postPublishChecks({ file, slug, kind, dir }, ectx.site.timezone);
  },

  cover: { field: 'cover' },

  convert(ectx, id) {
    const { file, slug } = postFile(ectx, id);
    convertToFolder({ file, name: slug, noun: 'post' });
    return { id: slug };
  },

  policy(ectx, id, text) {
    const found = postFile(ectx, id);
    let post;
    try {
      post = parsePostSource({ file: found.file, slug: found.slug, kind: found.kind, dir: found.dir, text }, { timezone: ectx.site.timezone });
    } catch (error) {
      if (!(error instanceof PostError)) throw error;
      return null;
    }
    let tagPolicies = new Map();
    try {
      tagPolicies = loadTagMeta(found.blog.dir).meta;
    } catch {
      // A broken tags.yaml is the build's to report.
    }
    const { tags, location, camera, images } = post;
    return { tags, tagPolicies, location, camera, images };
  },

  fields: () => [
    { key: 'title', type: 'string', required: true },
    { key: 'date', type: 'datetime', required: true },
    { key: 'tags', type: 'list', of: 'string' },
    { key: 'summary', type: 'string' },
    { key: 'draft', type: 'boolean' },
  ],

  create: createPostDocument,

  createFields: () => [
    { key: 'date', type: 'datetime', label: 'editor.field.date', placeholder: 'YYYY-MM-DD HH:mm (default now)' },
    { key: 'tags', type: 'list', of: 'string', label: 'editor.field.tags', placeholder: 'woodworking/boxes, joinery' },
    { key: 'slug', type: 'string', label: 'editor.field.slug', placeholder: 'made from the title' },
  ],
};
