import { readFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { isAlias, isMap, isScalar } from 'yaml';

import { publishedPosition, readOriginalMetadata } from '../images/metadata.js';
import {
  CAMERA_POLICIES,
  LOCATION_POLICIES,
  PolicyError,
  createPolicyResolver,
  describeSource,
  normalizeImageKey,
} from '../images/policy.js';
import { editFrontMatter } from './front-matter.js';
import { ImageActionError, imageFile } from './image-actions.js';
import { settingProblem } from './media-references.js';
import { loadText, saveText } from './save.js';

/**
 * Location and camera policy of one image: what the original holds, which
 * policy applies and where it comes from, what the published image carries,
 * and the `images:` entry of the front matter that overrides the policy.
 */

/** The settings a card can set, with the values each accepts. */
const SETTINGS = Object.freeze({ location: LOCATION_POLICIES, camera: CAMERA_POLICIES });

/**
 * @typedef {object} LocationAnswer
 * @property {{ latitude: number, longitude: number } | null} position The position the original holds.
 * @property {boolean} camera Whether the original holds camera metadata.
 * @property {{ value: string, level: string, origin: string | null, source: string }} location The policy in force for the position.
 * @property {{ value: string, level: string, origin: string | null, source: string }} cameraPolicy The policy in force for camera metadata.
 * @property {{ location: 'nothing' | 'coarse' | 'exact', position: { latitude: number, longitude: number } | null, camera: boolean }} published What the published viewer image carries.
 * @property {{ location: string | null, camera: string | null }} override The values of the `images:` entry of this image.
 * @property {boolean} settable Whether the build reads an `images:` entry of this document, so one can be written.
 */

/**
 * @param {import('../images/policy.js').PolicyDecision<string>} decision
 */
function decisionOf(decision) {
  return {
    value: decision.value,
    level: decision.source.level,
    origin: decision.source.origin,
    source: describeSource(decision.source),
  };
}

/** @typedef {import('yaml').Pair<any, any>} Entry */

/**
 * The entries of `images:` that the build may apply to an image.
 *
 * @param {import('yaml').Document} document
 * @param {string} name
 * @returns {{ exact: Entry | null, bare: Entry | null }} `exact` has the path of the image; `bare` has the file
 *   name only, of an image in a folder.
 */
function entriesOf(document, name) {
  const images = document.get('images', true);
  const path = normalizeImageKey(name);
  const base = path.slice(path.lastIndexOf('/') + 1);
  const find = (/** @type {string} */ wanted) =>
    (isMap(images) ? images.items.find((pair) => isScalar(pair.key) && normalizeImageKey(String(pair.key.value)) === wanted) : undefined) ?? null;
  return { exact: find(path), bare: base === path ? null : find(base) };
}

/**
 * The settings an entry holds.
 *
 * @param {import('yaml').Document} document
 * @param {Entry} pair
 * @returns {{ location?: string, camera?: string }}
 */
function settingsOf(document, pair) {
  const node = isAlias(pair.value) ? pair.value.resolve(document) : pair.value;
  /** @type {{ location?: string, camera?: string }} */
  const found = {};
  if (!isMap(node)) return found;
  for (const setting of /** @type {('location' | 'camera')[]} */ (['location', 'camera'])) {
    const value = node.get(setting);
    if (typeof value === 'string') found[setting] = value;
  }
  return found;
}

/**
 * What the `images:` entry of a text says for one image.
 *
 * @param {string} text
 * @param {string} name
 * @returns {{ location: string | null, camera: string | null }}
 */
function overrideOf(text, name) {
  /** @type {{ location: string | null, camera: string | null }} */
  const result = { location: null, camera: null };
  editFrontMatter(text, (document) => {
    const { exact, bare } = entriesOf(document, name);
    const found = exact ?? bare;
    if (found !== null) Object.assign(result, settingsOf(document, found));
  });
  return result;
}

/**
 * Describes the location and camera policy of an image of a document.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document
 * @param {string} options.name Name of the image.
 * @param {{ location?: { default: string, camera: string } }} [options.site]
 * @param {string} [options.root] Folder that the file name in policy messages is shown relative to.
 * @returns {Promise<LocationAnswer>}
 * @throws {ImageActionError} For a video, a missing file, or a text or policy the engine cannot read.
 */
export async function describeLocation({ document, name, site = {}, root = document.mediaDir }) {
  const file = imageFile(document, name, 'described');
  const loaded = loadText(document.file, document.check);
  const context = document.policy(loaded.text);
  if (context === null) throw new ImageActionError(409, 'The front matter has errors. Fix them first.');
  /** @type {import('../images/policy.js').ImagePolicy} */
  let decided;
  try {
    const resolve = createPolicyResolver({ site: site.location ?? { default: 'strip', camera: 'strip' }, tags: context.tagPolicies });
    const shownFile = relative(root, document.file).split(sep).join('/');
    decided = resolve({ file: shownFile, tags: context.tags, location: context.location, camera: context.camera, images: context.images }, name);
  } catch (error) {
    if (error instanceof PolicyError) throw new ImageActionError(409, error.errors.join(' '));
    throw error;
  }

  const bytes = readFileSync(file);
  const original = await readOriginalMetadata(bytes);
  const position = original.gps === null ? null : { latitude: original.gps.latitude, longitude: original.gps.longitude };
  const out = publishedPosition(original.gps, decided.location.value);
  return {
    position,
    camera: original.camera !== null,
    location: decisionOf(decided.location),
    cameraPolicy: decisionOf(decided.camera),
    published: {
      location: out === null ? 'nothing' : out.precision,
      position: out === null ? null : { latitude: out.latitude, longitude: out.longitude },
      camera: original.camera !== null && decided.camera.value === 'keep',
    },
    override: document.imageSettings ? overrideOf(loaded.text, name) : { location: null, camera: null },
    settable: document.imageSettings,
  };
}

/**
 * Writes or removes one setting of the `images:` entry of an image. Comments
 * and the order of the YAML stay. An image in a folder gets an entry of its own
 * path: a bare entry is for every file of that name, so it is never edited. The
 * build does not merge entries, so the new one starts with the settings of the
 * bare one, and stays, empty, while a bare one would apply without it. Any other
 * entry left with no setting is removed, and so is an empty `images:` map.
 *
 * @param {string} text The post text.
 * @param {string} name Path of the image below the post folder.
 * @param {'location' | 'camera'} setting
 * @param {string | null} value The policy; null removes the setting (use the post's policy).
 * @returns {string | null} The new text; null when the YAML cannot be edited.
 */
export function withImagePolicy(text, name, setting, value) {
  return editFrontMatter(text, (document) => {
    const { exact, bare } = entriesOf(document, name);
    if (value === null && exact === null && bare === null) return;
    const key = exact === null ? normalizeImageKey(name) : String(/** @type {any} */ (exact.key).value);
    if (exact === null) {
      if (!isMap(document.get('images', true))) document.set('images', document.createNode({}));
      document.setIn(['images', key], document.createNode(bare === null ? {} : settingsOf(document, bare)));
    } else if (!isMap(exact.value)) {
      // No value, or an alias: a map of its own, so that no other entry changes with it.
      exact.value = document.createNode(settingsOf(document, exact));
    }
    const images = /** @type {import('yaml').YAMLMap<any, any>} */ (document.get('images', true));
    const entry = /** @type {import('yaml').YAMLMap<any, any>} */ (exact === null ? images.get(key, true) : exact.value);
    if (value !== null) {
      entry.set(setting, value);
      return;
    }
    entry.delete(setting);
    if (entry.items.some((pair) => /** @type {any} */ (pair.value)?.value !== null)) return;
    if (bare !== null) {
      entry.items = [];
      return;
    }
    images.items = images.items.filter((pair) => pair.value !== entry);
    if (images.items.length === 0) document.delete('images');
  });
}

/**
 * Sets or removes the policy of one setting for one image and saves the
 * document. It is refused when the build does not read the `images:` map of the
 * document: the setting would seem to apply and would not.
 *
 * @param {object} options
 * @param {import('./media-document.js').MediaDocument} options.document
 * @param {string} options.name
 * @param {unknown} options.setting `location` or `camera`.
 * @param {unknown} options.value `strip`, `coarse` or `keep` (`strip` or `keep` for camera); null uses the policy of the document.
 * @param {unknown} options.baseVersion
 * @returns {{ ok: true, text: string, version: string, problems: string[] } | { ok: false, version: string }}
 * @throws {ImageActionError}
 */
export function setImagePolicy({ document, name, setting, value, baseVersion }) {
  if (!document.imageSettings) {
    throw new ImageActionError(409, `This ${document.noun} has no settings for one image. The policy of the site applies.`);
  }
  if (typeof baseVersion !== 'string') throw new ImageActionError(400, 'The body needs "baseVersion" as a string.');
  if (setting !== 'location' && setting !== 'camera') throw new ImageActionError(400, 'The body needs "setting" as "location" or "camera".');
  const accepted = SETTINGS[setting];
  if (value !== null && (typeof value !== 'string' || !accepted.includes(value))) {
    throw new ImageActionError(400, `"value" for ${setting} must be null or one of: ${accepted.join(', ')}.`);
  }
  imageFile(document, name, 'given a policy');
  const loaded = loadText(document.file, document.check);
  if (loaded.version !== baseVersion) return { ok: false, version: loaded.version };
  const apply = (/** @type {string} */ base) => withImagePolicy(base, name, setting, value);
  const text = apply(loaded.text);
  if (text === null) throw new ImageActionError(409, 'The front matter cannot be read. Fix its YAML first.');
  const problem = settingProblem({
    file: document.file,
    text: loaded.text,
    apply,
    media: document.mediaDir,
    target: join(dirname(document.file), name),
    setting,
    value: /** @type {string | null} */ (value),
    policy: document.policy,
  });
  if (problem !== null) throw new ImageActionError(409, problem);
  if (text === loaded.text) return { ok: true, text, version: loaded.version, problems: [] };
  const saved = saveText(document.file, text, baseVersion, document.check);
  if (!saved.ok) return saved;
  return { ok: true, text, version: saved.version, problems: saved.problems };
}
