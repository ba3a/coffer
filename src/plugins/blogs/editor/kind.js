/** The editor kind `post` of a blog (specs/plugins.md, sections 11.3 and 11.5). */

import { basePathOf, convertToFolder, withBasePath } from '../../api.js';
import { addedFields, addedSuggestions } from '../extensions.js';
import { PostError, parsePostSource } from '../posts.js';
import { loadTagMeta } from '../tags.js';
import { postUrl } from '../urls.js';
import { createPostDocument } from './api-posts.js';
import { EXTRA_FIELDS } from './fields.js';
import { listEditorPosts } from './list.js';
import { postProblems, postTitleSettings, resolvePostFile } from './posts.js';
import { postPublishChecks } from './publish.js';
import { renamePost } from './rename.js';
import { postSuggestions } from './suggestions.js';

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

/**
 * A key of `posts.frontMatter.add` as a field of the form. A default matters to
 * the form only for a checkbox: it writes `false` over a default of `true`.
 *
 * @param {import('../extensions.js').PostField} added
 * @returns {import('../../api.js').EditorField}
 */
function formField({ key, type, of, values, required, name, label, default: fallback }) {
  return {
    key,
    type,
    ...(of !== undefined && { of }),
    ...(values !== undefined && { values: [...values] }),
    // A field with a default needs no value in the file.
    ...(required !== undefined && { required: required && fallback === undefined }),
    ...(type === 'boolean' && fallback !== undefined && { default: fallback }),
    ...(name !== undefined && { name }),
    ...(label !== undefined && { label }),
  };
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
    // Kept as found: the text of a post that was deleted is still checked.
    const source = { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir };
    return {
      root: found.blog.dir,
      check: (text) => postProblems(source, text, site.timezone),
      titleSettings: (text) => postTitleSettings(source, text, site.timezone),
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

  fields: (ectx) => [
    { key: 'title', type: 'string', required: true, label: 'editor.field.title', first: true },
    { key: 'date', type: 'datetime', required: true, label: 'editor.field.date', first: true },
    { key: 'tags', type: 'list', of: 'string', label: 'editor.field.tags', placeholder: 'woodworking/boxes, joinery', first: true },
    { key: 'summary', type: 'string', label: 'editor.field.summary', first: true },
    { key: 'draft', type: 'boolean', label: 'editor.field.draft', first: true },
    // The keys that other plugins add stay where the author wrote them.
    ...addedFields(/** @type {object} */ (ectx.instance.options)).map(formField),
    ...EXTRA_FIELDS,
  ],

  suggestions: (ectx, id) => ({
    ...addedSuggestions(/** @type {object} */ (ectx.instance.options)),
    ...postSuggestions(ectx, id === undefined ? undefined : postFile(ectx, id).dir),
  }),

  rename: (ectx, id, to) => renamePost(ectx, postFile(ectx, id), to),

  create: createPostDocument,

  createFields: () => [
    { key: 'date', type: 'datetime', label: 'editor.field.date_new' },
    { key: 'tags', type: 'list', of: 'string', label: 'editor.field.tags', placeholder: 'woodworking/boxes, joinery' },
    { key: 'slug', type: 'string', label: 'editor.field.slug', placeholder: 'made from the title' },
  ],
};
