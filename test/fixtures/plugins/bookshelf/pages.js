/** The phases `prepare`, `pages` and `finish`. */

import { relative } from 'node:path';

import { excerptOf, feedUrlFor, posix, typesetTitle } from 'coffer/plugin';

import { booksOf, datesOf, indexUrl, postsAbout } from './books.js';

const STYLES = Object.freeze(['/assets/bookshelf/bookshelf.css']);

/** @type {WeakMap<object, Map<string, any>>} The rendered text of each book, by slug; by the context of the instance. */
const rendered = new WeakMap();

/** @param {any} ctx */
export async function prepare(ctx) {
  /** @type {Map<string, any>} */
  const texts = new Map();
  for (const book of booksOf(ctx)) {
    const page = ctx.images.pageImagesOf(book.file);
    const media = ctx.media.forText('book', { lookup: ctx.media.contentLookup(book.file), pageUrl: book.url, page });
    texts.set(book.slug, await ctx.media.renderText('book', book.body, media, { file: book.file, startLine: book.bodyLine }));
  }
  rendered.set(ctx, texts);
}

/** The address of the list of the books as data, which `finish` writes. @param {any} ctx */
const catalogUrl = (ctx) => `${indexUrl(ctx)}catalog.json`;

/** @param {any} ctx */
export function pages(ctx) {
  const books = booksOf(ctx);
  const texts = /** @type {Map<string, any>} */ (rendered.get(ctx));
  const title = ctx.instance.options.title ?? ctx.t('bookshelf.nav');
  const url = indexUrl(ctx);
  /** What the addresses of the lists come from. */
  const folder = posix(relative(ctx.paths.configDir, ctx.instance.options.dir));
  const heading = (/** @type {string} */ text) => typesetTitle(text, ctx.site.resolvedTypography);

  for (const book of books) {
    const text = texts.get(book.slug);
    const description = excerptOf(text.html) || ctx.site.description;
    ctx.urls.claim(book.url, { source: book.source, type: 'book' });
    ctx.output.page({
      url: book.url,
      type: 'book',
      template: 'bookshelf/book.njk',
      sitemap: book.published,
      search: book.published,
      modified: book.added,
      meta: { title: book.title, description, image: ctx.output.card(book.url, { title: book.title }) },
      data: {
        book,
        shelf: { title, url },
        posts: postsAbout(ctx, book.slug),
        styles: [...STYLES],
        page: { title: book.title, heading: heading(book.title), description, content: text.html },
      },
    });
  }

  ctx.urls.claim(url, { source: folder, type: 'index' });
  ctx.output.page({
    url,
    type: 'index',
    template: 'bookshelf/index.njk',
    meta: { title, description: ctx.site.description, image: ctx.output.card(url, { title }) },
    data: { books, styles: [...STYLES], page: { title, heading: heading(title), description: ctx.site.description, content: '' } },
  });

  const feed = feedUrlFor(url);
  ctx.urls.claim(feed, { source: folder, type: 'feed' });
  ctx.output.feed(feed, {
    page: url,
    title: `${title} | ${ctx.site.title}`,
    subtitle: ctx.site.description,
    entries: books
      .filter((book) => book.published)
      .map((book) => {
        const text = texts.get(book.slug);
        return { url: book.url, title: book.title, date: book.added, summary: excerptOf(text.html) || null, html: text.feedHtml };
      }),
  });

  ctx.urls.claim(catalogUrl(ctx), { source: folder, type: 'catalog' });
  ctx.manifest.set('bookshelf', {
    books: books.map(({ slug, url: at, title: name, source, published }) => ({ slug, url: at, title: name, source, published })),
  });
  for (const date of datesOf(ctx)) ctx.buildInfo.rebuildAt(date);
}

/** Once the site is written: the books with the number of posts about each. @param {any} ctx */
export function finish(ctx) {
  const books = booksOf(ctx)
    .filter((book) => book.published)
    .map((book) => ({ title: book.title, url: book.url, posts: postsAbout(ctx, book.slug).length }));
  ctx.output.file(catalogUrl(ctx), `${JSON.stringify(books, null, 2)}\n`);
  ctx.buildInfo.set('bookshelf', { books: books.length });
}
