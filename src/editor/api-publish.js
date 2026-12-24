import { openDocument } from './documents.js';
import { forgetRenames, formerPaths } from './former-paths.js';
import { kindWords } from './kinds.js';
import { runPublish } from './publish.js';
import { checkPublish } from './publish-checks.js';
import { publishDocument } from './publish-document.js';

/**
 * The document of an address as Publish sees it.
 *
 * @param {Record<string, any>} site
 * @param {import('./kinds.js').KindTarget[]} targets
 * @param {import('./documents.js').DocumentAddress} address
 * @param {string} root Folder of the configuration file.
 * @param {import('./kinds.js').KindConfig} [config]
 * @returns {import('./publish-document.js').PublishDocument}
 * @throws {import('../plugins/api.js').NotFoundError | import('./safe-path.js').UnsafePathError | import('../plugins/api.js').PluginError}
 */
function openPublishDocument(site, targets, address, root, config) {
  const [plugin, , kind, id] = address;
  const noun = kindWords(site, config, plugin, kind).noun ?? 'document';
  const open = openDocument(site, targets, address, config);
  return publishDocument({ ...open, id, noun, former: formerPaths(root, open.document.file) });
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
    document: openPublishDocument(site, targets, address, root, config),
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
  const document = openPublishDocument(site, targets, address, root, config);
  const answer = await runPublish({
    document,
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
  // Status 200 means that the commit is made, also when the push failed.
  if (answer.status === 200) forgetRenames(root, document.file);
  return answer;
}
