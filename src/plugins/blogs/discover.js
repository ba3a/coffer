/**
 * The phase `discover` of one blog (specs/plugins.md, sections 6 and 14.1):
 * its posts, its addresses, what links can lead to and what `coffer dev`
 * watches.
 */

import { relative, sep } from 'node:path';

import { RESERVED_OUTPUT_NAMES, unknownFieldKeys, unknownFieldMessage } from '../api.js';
import { addedTo, fieldProblems } from './extensions.js';
import { POST_KEYS } from './fields.js';
import { discoverPosts, isPublished } from './posts.js';
import { blogUrl, postUrl } from './urls.js';

/** @typedef {import('./posts.js').Post} Post */

/** @typedef {{ found: Post[], selected: Post[], refused: Map<Post, Set<string>> }} Discovered `refused`: the added keys whose value a validator refused. */

/** @type {WeakMap<object, Discovered>} By the context of the instance. */
const discovered = new WeakMap();

/** The posts of a blog: all of them, and those that the build writes. @param {object} ctx */
export const discoveredBy = (ctx) => /** @type {Discovered} */ (discovered.get(ctx));

/** @param {any} ctx */
export function discover(ctx) {
  const blog = /** @type {import('./config.js').BlogConfig} */ (ctx.instance.options);
  const { configDir } = ctx.paths;
  const shown = (/** @type {string} */ file) => relative(configDir, file).split(sep).join('/');
  // First: `coffer dev` must see the fix of whatever fails below.
  ctx.dev.watch(blog.dir);
  // The address comes first: a page that an earlier plugin has there is reported before a folder that is not there.
  const url = blogUrl(blog);
  const claim = { source: shown(blog.dir) || '.' };
  if (blog.prefix === '') ctx.urls.claim(url, { ...claim, type: 'blog-index' });
  // The configuration accepts a blog below a name that the build writes itself, such as "img", so it claims no prefix there.
  else if (!RESERVED_OUTPUT_NAMES.includes(url.split('/')[1])) ctx.urls.claimPrefix(url, claim);

  const found = discoverPosts(blog.dir, { timezone: ctx.site.timezone });
  const selected = found.filter((post) => isPublished(post, { now: ctx.mode.now, drafts: ctx.mode.drafts }));
  /** @type {Discovered['refused']} */
  const refused = new Map();
  discovered.set(ctx, { found, selected, refused });

  const { fields, unused } = addedTo(ctx);
  // Of every post: a bad value in a draft or a scheduled post must not wait for the day the post is built.
  for (const post of found) {
    const view = Object.freeze({
      blog: blog.id,
      slug: post.slug,
      url: postUrl(blog, post.slug),
      file: post.file,
      title: post.title,
      date: post.date.toISOString(),
      tags: Object.freeze([...post.tags]),
      draft: post.draft,
    });
    const problems = fieldProblems(fields, post.frontMatter, view, ctx.site.timezone);
    for (const { message } of problems) ctx.report.error(shown(post.file), message);
    refused.set(post, new Set(problems.map(({ key }) => key)));
    const known = [...POST_KEYS, ...fields.map(({ key }) => key), ...unused];
    for (const key of unknownFieldKeys(known, post.frontMatter)) ctx.report.warning(shown(post.file), unknownFieldMessage(key));
  }

  const built = new Set(selected);
  for (const post of found) {
    ctx.links.target(post.file, postUrl(blog, post.slug), {
      as: post.kind,
      // Every text of a post page is rendered in "prepare". An unbuilt post has no page, and a link to it says why.
      ...(built.has(post) ? { complete: true } : { unbuilt: post.draft ? 'draft' : 'scheduled' }),
    });
  }
}
