/**
 * The command `coffer new` (specs/plugins.md, sections 12 and 14.1).
 */

import { relative, sep } from 'node:path';

import { createPost, NewPostError, splitTags } from './new-post.js';

/**
 * Reads the options of `coffer new`.
 *
 * @param {string[]} args
 * @returns {{ blog: string, title: string, configPath?: string, date?: string, tags: string[], slug?: string } | { error: string }}
 */
export function parseNewArgs(args) {
  /** @type {string[]} */
  const positional = [];
  /** @type {{ configPath?: string, date?: string, tags: string[], slug?: string }} */
  const options = { tags: [] };
  /** @type {Record<string, 'configPath' | 'date' | 'tags' | 'slug'>} */
  const valued = { '--config': 'configPath', '--date': 'date', '--tags': 'tags', '--slug': 'slug' };
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (!arg.startsWith('--')) {
      positional.push(arg);
      continue;
    }
    const [flag, inline] = arg.includes('=')
      ? [arg.slice(0, arg.indexOf('=')), arg.slice(arg.indexOf('=') + 1)]
      : [arg, undefined];
    if (!Object.hasOwn(valued, flag)) return { error: `unexpected argument "${arg}"` };
    const value = inline ?? args[i + 1];
    if (value === undefined || value === '') return { error: `${flag} needs a value` };
    if (inline === undefined) i += 1;
    const key = valued[flag];
    if (key === 'tags') options.tags.push(...splitTags(value));
    else options[key] = value;
  }
  if (positional.length === 0) return { error: 'new needs a blog and a title: coffer new <blog> "Title"' };
  if (positional.length === 1) return { error: 'new needs a title: coffer new <blog> "Title"' };
  if (positional.length > 2) {
    return { error: `unexpected argument "${positional[2]}" (put a title with spaces in quotes)` };
  }
  return { blog: positional[0], title: positional[1], ...options };
}

/**
 * @param {Exclude<ReturnType<typeof parseNewArgs>, { error: string }>} options
 * @param {{ out: (text: string) => void, err: (text: string) => void }} io
 * @param {any} ctx
 * @returns {number}
 */
function run(options, io, ctx) {
  const [siteId, blogId] = options.blog.includes('/') ? options.blog.split('/', 2) : [undefined, options.blog];
  const searched = ctx.sites.filter((/** @type {any} */ site) => site.id === (siteId ?? site.id));
  const matches = searched.flatMap((/** @type {any} */ site) =>
    site.instances.filter((/** @type {any} */ blog) => blog.id === blogId).map((/** @type {any} */ blog) => ({ site, blog: blog.options })),
  );
  if (matches.length !== 1) {
    const known = ctx.instances.map((/** @type {any} */ blog) => `${blog.site}/${blog.id}`);
    const off = matches.length === 0 ? ctx.disabledNote(searched) : '';
    io.err(
      `coffer: ${matches.length === 0 ? `no blog "${options.blog}"` : `"${options.blog}" names several blogs; write site/blog`} (known: ${known.join(', ') || 'none'})${off}\n`,
    );
    return 1;
  }
  const { site, blog } = matches[0];
  try {
    const post = createPost({
      blog,
      timezone: site.settings.timezone,
      title: options.title,
      date: options.date,
      tags: options.tags,
      slug: options.slug,
      now: ctx.outside.now,
    });
    const shown = relative(process.cwd(), post.file).split(sep).join('/');
    io.out(`Created ${shown.startsWith('..') ? post.file : shown} (a draft; remove "draft: true" to publish)\n`);
    return 0;
  } catch (error) {
    if (!(error instanceof NewPostError)) throw error;
    io.err(`${error.errors.join('\n')}\n`);
    return 1;
  }
}

export const newCommand = {
  usage: `<blog> "Title"
Create {blogDir}/{slug}/index.md as a draft, with the front
matter filled in and a slug made from the title
(--date <date>, --tags <a,b/c>, --slug <slug>,
--config <path>; <blog> may be written site/blog)`,
  parse: parseNewArgs,
  run,
};
