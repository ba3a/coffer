/**
 * The sample plugin (coffer specs/plugins.md, section 15.2): a shelf of books,
 * one page each, from the Markdown files of a folder. It imports only the public
 * API, `coffer/plugin`, so a copy of this folder is a plugin of any site.
 *
 * - The import command adds books from a list, and `coffer dev` has routes
 *   that read and add them. The editor lists, creates and edits them.
 * - A post names a book with the front-matter key `book`.
 * - The book page lists the posts about it, and each of these posts gets a box
 *   that leads to the book (the slot `post.after-body`).
 */

import { definePlugin, feedUrlFor } from 'coffer/plugin';

import { importCommand } from './command.js';
import { config, configAll } from './config.js';
import { afterPost, discover, indexUrl } from './books.js';
import { routes } from './dev.js';
import { bookKind } from './editor.js';
import { finish, pages, prepare } from './pages.js';

/** The place in the navigation: after the blogs, before the collections. */
const NAV_RANK = 45;

export default definePlugin({
  name: 'bookshelf',
  apiVersion: 1,
  instances: 'one',
  keys: ['bookshelf'],
  postKeys: ['book'],
  uses: [{ name: 'posts', optional: true }],
  surfaces: { book: {} },
  templates: './templates',
  i18n: './i18n',
  assets: './assets',
  slots: {
    'post.after-body': afterPost,
    nav(_data, /** @type {any} */ ctx) {
      const { nav, title } = ctx.instance.options;
      const named = title === undefined ? { key: 'bookshelf.nav' } : { label: title };
      return nav ? [{ rank: NAV_RANK, ...named, url: indexUrl(ctx) }] : [];
    },
    'core.feeds': (_data, /** @type {any} */ ctx) => [{ url: feedUrlFor(indexUrl(ctx)), title: ctx.instance.options.title ?? ctx.t('bookshelf.nav') }],
  },
  config,
  configAll,
  discover,
  prepare,
  pages,
  finish,
  commands: { import: importCommand },
  dev: { routes },
  editor: { kinds: { book: bookKind } },
});
