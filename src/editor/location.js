import { readFileSync } from 'node:fs';
import { posix, relative, sep } from 'node:path';
import { isMap, isScalar } from 'yaml';

import { PostError, parsePostSource } from '../content/posts.js';
import { loadTagMeta } from '../content/tags.js';
import { isHeic } from '../images/decode.js';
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
import { loadPost, savePost } from './save.js';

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

/**
 * The raw entry of `images:` for an image, found like the build finds it.
 *
 * @param {import('yaml').Document} document
 * @param {string} name
 * @returns {{ key: string, node: import('yaml').YAMLMap } | null}
 */
function findEntry(document, name) {
  const images = document.get('images', true);
  if (!isMap(images)) return null;
  const path = normalizeImageKey(name);
  const bare = path.slice(path.lastIndexOf('/') + 1);
  /** @type {{ key: string, node: import('yaml').YAMLMap } | null} */
  let byName = null;
  for (const pair of images.items) {
    if (!isScalar(pair.key) || !isMap(pair.value)) continue;
    const key = String(pair.key.value);
    const normal = normalizeImageKey(key);
    if (normal === path) return { key, node: pair.value };
    if (normal === bare && byName === null) byName = { key, node: pair.value };
  }
  return byName;
}

/**
 * What the post's `images:` entry says for one image.
 *
 * @param {string} text
 * @param {string} name
 * @returns {{ location: string | null, camera: string | null }}
 */
function overrideOf(text, name) {
  /** @type {{ location: string | null, camera: string | null }} */
  const result = { location: null, camera: null };
  editFrontMatter(text, (document) => {
    const found = findEntry(document, name);
    if (found === null) return;
    for (const setting of /** @type {('location' | 'camera')[]} */ (['location', 'camera'])) {
      const value = found.node.get(setting);
      if (typeof value === 'string') result[setting] = value;
    }
  });
  return result;
}

/**
 * Describes the location and camera policy of an image of a post.
 *
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source
 * @param {string} options.name Path of the image below the post folder.
 * @param {{ timezone?: string, location?: { default: string, camera: string } }} [options.site]
 * @param {string} [options.blogDir] Folder of the blog, where `tags.yaml` lives.
 * @param {string} [options.root] Folder that the file name in policy messages is shown relative to.
 * @returns {Promise<LocationAnswer>}
 * @throws {ImageActionError} For a video, a missing file, or a post or policy the engine cannot read.
 */
export async function describeLocation({ source, name, site = {}, blogDir, root = source.dir }) {
  const file = imageFile(source, name, 'described');
  const loaded = loadPost(source, site.timezone);
  /** @type {import('../content/posts.js').Post} */
  let post;
  try {
    post = parsePostSource({ ...source, text: loaded.text }, { timezone: site.timezone });
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    throw new ImageActionError(409, 'The front matter has errors. Fix them first.');
  }
  let tags = new Map();
  try {
    tags = loadTagMeta(blogDir ?? posix.dirname(source.dir.split(sep).join('/'))).meta;
  } catch {
    // A broken tags.yaml is the build's to report.
  }
  /** @type {import('../images/policy.js').ImagePolicy} */
  let decided;
  try {
    const resolve = createPolicyResolver({ site: site.location ?? { default: 'strip', camera: 'strip' }, tags });
    const shownFile = relative(root, source.file).split(sep).join('/');
    decided = resolve({ file: shownFile, tags: post.tags, location: post.location, camera: post.camera, images: post.images }, name);
  } catch (error) {
    if (error instanceof PolicyError) throw new ImageActionError(409, error.errors.join(' '));
    throw error;
  }

  const bytes = readFileSync(file);
  const original = isHeic(bytes) ? { gps: null, camera: null } : await readOriginalMetadata(bytes);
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
    override: overrideOf(loaded.text, name),
  };
}

/**
 * Writes or removes one setting of the `images:` entry of an image. Comments
 * and the order of the YAML stay. An entry left with no setting is removed,
 * and so is an `images:` map left with no entry.
 *
 * @param {string} text The post text.
 * @param {string} name Path of the image below the post folder.
 * @param {'location' | 'camera'} setting
 * @param {string | null} value The policy; null removes the setting (use the post's policy).
 * @returns {string | null} The new text; null when the YAML cannot be edited.
 */
export function withImagePolicy(text, name, setting, value) {
  return editFrontMatter(text, (document) => {
    const found = findEntry(document, name);
    if (value !== null) {
      if (found !== null) found.node.set(setting, value);
      else document.setIn(['images', normalizeImageKey(name), setting], value);
      return;
    }
    if (found === null) return;
    found.node.delete(setting);
    const hasSetting = found.node.items.some((pair) => isScalar(pair.key) && (pair.key.value === 'location' || pair.key.value === 'camera') && pair.value !== null);
    if (found.node.items.length > 0 && hasSetting) return;
    const images = /** @type {import('yaml').YAMLMap} */ (document.get('images', true));
    images.delete(found.key);
    if (images.items.length === 0) document.delete('images');
  });
}

/**
 * Sets or removes the policy of one setting for one image and saves the post.
 *
 * @param {object} options
 * @param {import('./save.js').PostSource} options.source
 * @param {string} options.name
 * @param {unknown} options.setting `location` or `camera`.
 * @param {unknown} options.value `strip`, `coarse` or `keep` (`strip` or `keep` for camera); null uses the post's policy.
 * @param {unknown} options.baseVersion
 * @param {string} [options.timezone]
 * @returns {{ ok: true, text: string, version: string, problems: string[] } | { ok: false, version: string }}
 * @throws {ImageActionError}
 */
export function setImagePolicy({ source, name, setting, value, baseVersion, timezone }) {
  if (typeof baseVersion !== 'string') throw new ImageActionError(400, 'The body needs "baseVersion" as a string.');
  if (setting !== 'location' && setting !== 'camera') throw new ImageActionError(400, 'The body needs "setting" as "location" or "camera".');
  const accepted = SETTINGS[setting];
  if (value !== null && (typeof value !== 'string' || !accepted.includes(value))) {
    throw new ImageActionError(400, `"value" for ${setting} must be null or one of: ${accepted.join(', ')}.`);
  }
  imageFile(source, name, 'given a policy');
  const loaded = loadPost(source, timezone);
  if (loaded.version !== baseVersion) return { ok: false, version: loaded.version };
  const text = withImagePolicy(loaded.text, name, setting, value);
  if (text === null) throw new ImageActionError(409, 'The front matter cannot be read. Fix its YAML first.');
  if (text === loaded.text) return { ok: true, text, version: loaded.version, problems: [] };
  const saved = savePost(source, text, baseVersion, { timezone });
  if (!saved.ok) return saved;
  return { ok: true, text, version: saved.version, problems: saved.problems };
}
