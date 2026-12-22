/**
 * The files of the `file` fields of an item, published beside its page under
 * the metadata policy of the site: a picture is written again, a video has its
 * location removed or rounded, and any other file is copied as it is. A photo or
 * video that coffer cannot write again fails the build unless the policy keeps
 * all of its data.
 */

import { readFileSync, realpathSync } from 'node:fs';
import { basename, dirname, extname, relative, resolve } from 'node:path';

import { BuildError, IMAGE_EXTENSIONS, ImageError, inspectSvg, mediaKindOf, posix } from '../api.js';

/** @typedef {import('./items.js').Item} Item */

const VIDEO_EXTENSIONS = ['.mp4', '.webm'];

/** The published stem of a file: letters a to z, digits and "-" only, as the videos of posts are named. @param {string} file */
const stemOf = (file) =>
  basename(file, extname(file))
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'file';

/**
 * Publishes the files of one item.
 *
 * @param {any} ctx
 * @param {Item} item
 * @param {any} page Decides the metadata policy.
 * @returns {(field: string, value: string) => Promise<{ url: string, name: string, source: string }>} Publishes one
 *   file, once however often it is named. `name` is the file name as written.
 */
export function createFilePublisher(ctx, item, page) {
  const shown = (/** @type {string} */ path) => posix(relative(ctx.paths.configDir, path));
  /** The original of each published address. @type {Map<string, string>} */
  const originals = new Map();

  return async (field, value) => {
    const file = resolve(dirname(item.file), value);
    const source = shown(file);
    const where = `${shown(item.file)}: ${field}`;
    const extension = extname(file).toLowerCase();
    const policy = page.policyFor(value);
    const how = { location: policy.location.value, camera: policy.camera.value };
    let download = null;
    if (IMAGE_EXTENSIONS.includes(extension)) {
      try {
        download = await ctx.images.download(file, how);
      } catch (error) {
        if (!(error instanceof ImageError)) throw error;
        throw new BuildError(`${where}: "${value}": ${error.message}`);
      }
    }
    const name = `${stemOf(file)}${download?.extension ?? extension}`;
    const url = `${item.url}${name}`;
    const result = { url, name: basename(file), source };
    const real = realpathSync.native(file);
    const earlier = originals.get(url);
    if (earlier !== undefined) {
      if (earlier !== real) throw new BuildError(`${where}: "${value}" and another file of the item would both be published as ${url}; rename one of them`);
      return result;
    }
    originals.set(url, real);
    if (name === 'index.html') throw new BuildError(`${where}: "${value}" would replace the page of the item; rename the file`);

    if (VIDEO_EXTENSIONS.includes(extension)) {
      // As every local video: checked, under the location policy, and listed for "coffer check".
      const published = ctx.engine.textMedia.publishVideo({ file, pageUrl: item.url, name, shown: where, page, reference: value });
      if ('error' in published) throw new BuildError(`${where}: ${published.error}`);
      return result;
    }
    ctx.urls.claim(url, { source: shown(item.file), type: 'collection-file' });
    if (download !== null) {
      ctx.images.publishDownload(download, url, page);
      return result;
    }
    ctx.images.assertFileSize({ file, name: `${where}: the file "${source}" (published as ${url})` });
    const bytes = readFileSync(file);
    // Only pictures and videos under their own extensions are cleaned above; here the file is copied as it is.
    const media = mediaKindOf(bytes, extension);
    if (media !== null && (how.location !== 'keep' || how.camera !== 'keep')) {
      throw new BuildError(
        `${where}: "${value}" is ${media}, and coffer cannot remove its location and camera data under this name; use a JPEG, PNG, WebP, GIF, HEIC, MP4 or WebM file with its usual extension`,
      );
    }
    if (extension === '.svg') {
      const { problems } = inspectSvg(bytes);
      if (problems.length > 0) throw new BuildError(`${where}: "${value}" ${problems.join('; ')}`);
    }
    ctx.output.file(url, bytes);
    return result;
  };
}
