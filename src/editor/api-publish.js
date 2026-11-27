import { resolvePostFile } from './posts.js';
import { checkPublish } from './publish-checks.js';

/**
 * Handles `GET api/posts/{blog}/{slug}/publish`: the checks before Publish.
 * A refusal answers 409 with `refused` (a code) and `error` (what to do).
 *
 * @param {object} options
 * @param {import('./list.js').ListSite} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {string} options.root Folder of the configuration file.
 * @param {import('../media/config.js').MediaConfig} [options.media]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {import('../config.js').CofferConfig} [options.config] The configuration; the site is built for the checks.
 * @param {import('../build.js').BuildOptions} [options.buildOptions]
 * @param {Date} [options.now]
 * @returns {Promise<{ status: number, body: unknown }>}
 * @throws {import('./posts.js').NotFoundError}
 */
export async function publishChecksApi({ site, blogId, slug, root, media, env, config, buildOptions, now }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  const result = await checkPublish({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    root,
    media,
    timezone: site.timezone,
    env,
    config,
    siteId: /** @type {{ id?: string }} */ (site).id,
    buildOptions,
    now,
  });
  if (!result.ok) {
    const { ok: _no, code, message, ...rest } = result;
    return { status: 409, body: { refused: code, error: message, ...rest } };
  }
  const { ok: _ok, ...body } = result;
  return { status: 200, body };
}
