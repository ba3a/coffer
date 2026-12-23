/**
 * The phase `pages` of the home page (specs/plugins.md, section 14.4): the
 * page at `/`, with the latest posts of the first blog, the featured projects
 * of the first projects section and the profile of the person.
 */

import { typesetTitle } from '../api.js';
import { DEFAULT_LATEST_POSTS } from './home.js';
import { preparedBy } from './prepare.js';

/**
 * A post as `home.njk` shows it: the same fields as a list page gives.
 *
 * @param {any} view A `PostView`.
 */
const listed = (view) => ({
  slug: view.slug,
  url: view.url,
  title: view.title,
  date: new Date(view.date),
  tags: view.tags,
  tagLinks: view.tagLinks,
  summary: view.summary,
  index: view.index,
  html: '',
  draft: view.draft,
  unpublished: view.unpublished,
  readingMinutes: view.readingMinutes,
  series: null,
});

/** @param {any} ctx */
export async function pages(ctx) {
  // A blog with an empty prefix has the front page.
  if (!ctx.urls.holds('/')) return;
  const { home, rendered } = preparedBy(ctx);
  const [posts] = ctx.services.all('posts');
  const [projects] = ctx.services.all('projects');
  const [person] = ctx.services.all('person');

  let content = '';
  /** @type {Record<string, unknown>} */
  let assets = ctx.media.pageAssets(null);
  if (home !== null && rendered !== null) {
    // A link to a file that a feature of the build registered after the text was rendered is resolved now.
    content = ctx.media.rewriteLinks(home.file, '/', rendered.html);
    assets = ctx.media.pageAssets(rendered);
  }

  const title = home?.title ?? ctx.site.title;
  ctx.output.page({
    url: '/',
    type: 'home',
    template: 'home.njk',
    // What the page loads is that of its own text, given in "data".
    assets: false,
    meta: { title, description: ctx.site.description },
    data: {
      blog: posts?.blog,
      blogUrl: posts?.blog.url ?? null,
      posts: (posts?.all() ?? []).slice(0, home?.latestPosts ?? DEFAULT_LATEST_POSTS).map(listed),
      secondaryLinks: home?.secondaryLinks ?? [],
      showcase: projects?.showcase() ?? [],
      projectsUrl: projects?.section.url ?? null,
      cv: person?.view ?? null,
      jsonLd: person?.jsonLd ?? '',
      ...assets,
      page: {
        title,
        heading: typesetTitle(title, ctx.site.resolvedTypography),
        description: ctx.site.description,
        content,
      },
    },
  });
}
