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
 * @returns {Promise<{ status: number, body: unknown }>}
 * @throws {import('./posts.js').NotFoundError}
 */
export async function publishChecksApi({ site, blogId, slug, root, media, env }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  const result = await checkPublish({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    root,
    media,
    timezone: site.timezone,
    env,
  });
  if (!result.ok) return { status: 409, body: { refused: result.code, error: result.message } };
  const { ok: _ok, ...body } = result;
  return { status: 200, body };
}
