import { isPost, openDocument } from './documents.js';
import { editorKinds } from './kinds.js';
import { runPublish } from './publish.js';
import { checkPublish } from './publish-checks.js';
import { publishDocument } from './publish-document.js';

/**
 * The document of an address as Publish sees it.
 *
 * @param {Record<string, any>} site
 * @param {import('./kinds.js').KindTarget[]} targets
 * @param {import('./documents.js').DocumentAddress} address
 * @returns {import('./publish-document.js').PublishDocument}
 * @throws {import('../plugins/api.js').NotFoundError | import('./safe-path.js').UnsafePathError | import('../plugins/api.js').PluginError}
 */
function openPublishDocument(site, targets, address) {
  const [plugin, , kind, id] = address;
  return publishDocument({ ...openDocument(site, targets, address), id, noun: isPost(plugin, kind) ? 'post' : 'document' });
}

/**
 * Handles `GET api/{plugin}/{instance}/{kind}/{id}/publish`: the checks before
 * Publish. A refusal answers 409 with `refused` (a code) and `error` (what to do).
 *
 * @param {object} options
 * @param {Record<string, any>} options.site
 * @param {import('./kinds.js').KindTarget[]} options.targets
 * @param {import('./documents.js').DocumentAddress} options.address
 * @param {string} options.root Folder of the configuration file.
 * @param {import('../media/config.js').MediaConfig} [options.media]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {import('../config.js').CofferConfig} [options.config] The configuration; the site is built for the checks.
 * @param {import('../build.js').BuildOptions} [options.buildOptions]
 * @param {Date} [options.now]
 * @returns {Promise<{ status: number, body: unknown }>}
 */
export async function documentChecksApi({ site, targets, address, root, media, env, config, buildOptions, now }) {
  const result = await checkPublish({
    document: openPublishDocument(site, targets, address),
    root,
    media,
    timezone: site.timezone,
    env,
    config,
    siteId: site.id,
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

/**
 * {@link documentChecksApi} for a post, given by its blog and slug.
 *
 * @param {Omit<Parameters<typeof documentChecksApi>[0], 'targets' | 'address'> & { blogId: string, slug: string }} options
 */
export async function publishChecksApi({ blogId, slug, ...options }) {
  const targets = editorKinds({ site: options.site, config: options.config, root: options.root, now: options.now });
  return documentChecksApi({ ...options, targets, address: ['blogs', blogId, 'post', slug] });
}

/**
 * Handles `POST api/{plugin}/{instance}/{kind}/{id}/publish`: `{ message, removeDraft, baseVersion }`.
 *
 * @param {object} options
 * @param {() => { site: Record<string, any>, targets: import('./kinds.js').KindTarget[], address: import('./documents.js').DocumentAddress }} options.open
 *   Read only after the body is accepted.
 * @param {unknown} options.data The parsed body.
 * @param {string} options.root Folder of the configuration file.
 * @param {import('../media/config.js').MediaConfig} [options.media]
 * @param {NodeJS.ProcessEnv} [options.env]
 * @param {import('../config.js').CofferConfig} [options.config]
 * @param {import('../build.js').BuildOptions} [options.buildOptions]
 * @param {(step: string, text: string) => void} [options.onProgress]
 * @returns {Promise<{ status: number, body: Record<string, unknown> }>}
 */
export async function publishApi({ open, data, root, media, env, config, buildOptions, onProgress }) {
  const body = /** @type {Record<string, unknown>} */ (data ?? {});
  if (typeof body.message !== 'string' || typeof body.baseVersion !== 'string') {
    return { status: 400, body: { error: 'The body needs "message" and "baseVersion" as strings.' } };
  }
  const { site, targets, address } = open();
  return runPublish({
    document: openPublishDocument(site, targets, address),
    root,
    message: body.message,
    removeDraft: body.removeDraft === true,
    baseVersion: body.baseVersion,
    media,
    config,
    siteId: site.id,
    timezone: site.timezone,
    env,
    buildOptions,
    onProgress,
  });
}
