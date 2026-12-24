import { existsSync, readFileSync, statSync } from 'node:fs';
import { relative, sep } from 'node:path';

import { Translator, formatDate } from '../../api.js';
import { PostError, listPostFiles, parsePostSource } from '../posts.js';

/**
 * The post list of the editor: every post of every blog of a site, drafts and
 * scheduled posts included, and the posts whose front matter is broken.
 */

/**
 * One row of the list. A post with broken front matter has `error` and no
 * `title`, `date`, `badge` or `tags`.
 *
 * @typedef {object} ListedPost
 * @property {string} blog Blog id.
 * @property {string} slug
 * @property {string} file Path of the Markdown file, relative to the project folder, with `/` as separator.
 * @property {string} [title]
 * @property {string} [date] ISO 8601 moment.
 * @property {string | null} [badge] The words of the preview banner for a draft or a scheduled post; null for a published post.
 * @property {string[]} [tags]
 * @property {string} [error] What is wrong with the front matter.
 */

/**
 * @typedef {object} ListSite
 * @property {string} [lang]
 * @property {string} [timezone]
 * @property {string | null} [theme]
 * @property {{ id: string, dir: string, lang?: string }[]} [blogs]
 * @property {import('../../../video/rules.js').SiteVideoConfig} [video]
 */

/**
 * @param {string} root
 * @param {string} file
 * @returns {string}
 */
function shown(root, file) {
  return relative(root, file).split(sep).join('/');
}

/**
 * Lists the posts of a site for the editor: parsed posts newest first, then
 * the broken ones by file.
 *
 * @param {ListSite} site
 * @param {{ root: string, now?: Date }} options `root` is the folder file paths are shown relative to.
 * @returns {ListedPost[]}
 */
export function listEditorPosts(site, options) {
  const { root, now = new Date() } = options;
  const timezone = site.timezone ?? 'UTC';
  /** @type {{ post: ListedPost, time: number }[]} */
  const good = [];
  /** @type {ListedPost[]} */
  const broken = [];

  for (const blog of site.blogs ?? []) {
    if (!existsSync(blog.dir) || !statSync(blog.dir).isDirectory()) {
      broken.push({ blog: blog.id, slug: '', file: shown(root, blog.dir), error: 'The blog folder does not exist.' });
      continue;
    }
    const lang = blog.lang ?? site.lang ?? 'en';
    /** @type {Translator | undefined} */
    let translator;
    const words = () => (translator ??= new Translator({ lang, themeDir: site.theme ?? null }));
    /** @type {string[]} */
    const slugErrors = [];
    for (const entry of listPostFiles(blog.dir, slugErrors)) {
      const own = slugErrors.find((message) => message.startsWith(`${entry.file}: `));
      /** @type {string | undefined} */
      let problem = own === undefined ? undefined : own.slice(entry.file.length + 2);
      if (problem === undefined) {
        try {
          const text = readFileSync(entry.file, 'utf8');
          const post = parsePostSource({ file: entry.file, text, slug: entry.slug, kind: entry.kind, dir: entry.dir }, { timezone });
          const scheduled = post.date.getTime() > now.getTime();
          const badge = post.draft
            ? words().t('post.banner_draft', {})
            : scheduled
              ? words().t('post.banner_scheduled', { date: formatDate(lang, post.date, 'medium', timezone) })
              : null;
          good.push({
            time: post.date.getTime(),
            post: {
              blog: blog.id,
              slug: post.slug,
              file: shown(root, post.file),
              title: post.title,
              date: post.date.toISOString(),
              badge,
              tags: post.tagSpellings ?? post.tags,
            },
          });
          continue;
        } catch (error) {
          if (error instanceof PostError) {
            problem = error.errors.map((message) => (message.startsWith(`${entry.file}: `) ? message.slice(entry.file.length + 2) : message)).join('\n');
          } else {
            problem = `cannot be read: ${error instanceof Error ? error.message : String(error)}`;
          }
        }
      }
      broken.push({ blog: blog.id, slug: entry.slug, file: shown(root, entry.file), error: problem });
    }
  }

  good.sort((a, b) => b.time - a.time || (a.post.slug < b.post.slug ? -1 : a.post.slug > b.post.slug ? 1 : 0));
  broken.sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));
  return [...good.map((entry) => entry.post), ...broken];
}
