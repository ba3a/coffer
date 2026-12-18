import { join } from 'node:path';

import { MediaSizeError, assertMediaFileSize } from '../media-limit.js';
import { listDeck } from './deck.js';
import { resolvePostFile } from '../plugins/blogs/editor/posts.js';
import { ImageActionError, deleteImage, setCover } from './image-actions.js';
import { describeLocation, setImagePolicy } from './location.js';
import { renameImage } from './rename.js';
import { saveUpload } from './upload.js';

/**
 * Handles `POST api/posts/{blog}/{slug}/images`: one raw image or video in the
 * body, its name in `X-File-Name` (percent-encoded when it is not ASCII).
 *
 * An image answers with its card. A video answers with its deck entry and
 * `kind: "video"`; when it is larger than `maxMediaFileBytes` of the site, it
 * is saved and the entry has a `warning`, because the build will refuse it.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite & { location?: { default: string, camera: string }, images?: { maxAnimationPixels?: number }, maxMediaFileBytes?: number | null }} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {import('node:http').IncomingMessage} options.request
 * @param {string} options.root Folder of the configuration file.
 * @param {number} [options.maxBytes]
 * @returns {Promise<{ status: number, body: unknown }>} 201 with the new card or video, 200 with the existing one for the same bytes.
 */
export async function uploadImage({ site, blogId, slug, request, root, maxBytes }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  if (found.kind !== 'folder') {
    request.resume();
    return { status: 409, body: { error: 'A flat post has no folder for images. Convert it to a folder post first.' } };
  }
  const header = request.headers['x-file-name'];
  let fileName = Array.isArray(header) ? header[0] : header;
  if (fileName !== undefined) {
    try {
      fileName = decodeURIComponent(fileName);
    } catch {
      // Not encoded: use as is.
    }
  }
  const announced = Number(request.headers['content-length']);
  const result = await saveUpload({
    folder: found.dir,
    fileName,
    body: request,
    contentLength: Number.isFinite(announced) ? announced : undefined,
    maxBytes,
    ...(site.images?.maxAnimationPixels === undefined ? {} : { maxAnimationPixels: site.images.maxAnimationPixels }),
  });
  const deck = await listDeck({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    site,
    blogDir: found.blog.dir,
    root,
  });
  const status = result.existing ? 200 : 201;
  if (result.kind === 'video') {
    const video = deck.videos.find((entry) => entry.name === result.name);
    if (video === undefined) throw new Error(`"${result.name}" is not a video coffer accepts.`);
    /** @type {string | undefined} */
    let warning;
    try {
      assertMediaFileSize({ file: join(found.dir, result.name), limit: site.maxMediaFileBytes, name: result.name, size: result.bytes });
    } catch (error) {
      if (!(error instanceof MediaSizeError)) throw error;
      warning = `${error.message}. The file is saved, but the build fails while a text uses it.`;
    }
    return { status, body: { kind: 'video', ...video, existing: result.existing, ...(warning === undefined ? {} : { warning }) } };
  }
  const card = deck.images.find((image) => image.name === result.name);
  if (card === undefined) throw new Error(`"${result.name}" is not an image coffer accepts.`);
  return { status, body: { ...card, existing: result.existing } };
}

/**
 * Handles `POST api/posts/{blog}/{slug}/images/{name}/rename`: renames the file
 * and rewrites every reference to it in the post, in one save.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {string} options.name Path of the image below the post folder.
 * @param {{ to?: unknown, baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new name, text and version; 409 with the version when the post changed on disk.
 */
export function renameImageApi({ site, blogId, slug, name, data }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  if (found.kind !== 'folder') {
    return { status: 409, body: { error: 'A flat post has no folder for images. Convert it to a folder post first.' } };
  }
  const result = renameImage({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    name,
    to: data.to,
    baseVersion: data.baseVersion,
    timezone: site.timezone,
  });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return { status: 200, body: { name: result.name, text: result.text, version: result.version, problems: result.problems } };
}

/**
 * Handles `POST api/posts/{blog}/{slug}/cover`: `{ name, baseVersion }` sets the
 * cover; `name: null` removes it.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {{ name?: unknown, baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new text and version; 409 with the version when the post changed on disk.
 */
export function coverApi({ site, blogId, slug, data }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  const name = data.name ?? null;
  if (name !== null && typeof name !== 'string') throw new ImageActionError(400, 'The body needs "name" as a string or null.');
  const result = setCover({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    name,
    baseVersion: data.baseVersion,
    timezone: site.timezone,
  });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return { status: 200, body: { text: result.text, version: result.version, problems: result.problems } };
}

/**
 * Handles `DELETE api/posts/{blog}/{slug}/images/{name}`.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite & { location?: { default: string, camera: string } }} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {string} options.name Path of the image below the post folder.
 * @param {string} options.root
 * @returns {Promise<{ status: number, body: unknown }>} 200 when deleted; 409 with `used` when the image is used.
 */
export async function deleteImageApi({ site, blogId, slug, name, root }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  if (found.kind !== 'folder') {
    return { status: 409, body: { error: 'A flat post has no folder for images. Convert it to a folder post first.' } };
  }
  const result = await deleteImage({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    name,
    site,
    blogDir: found.blog.dir,
    root,
  });
  return { status: 200, body: result };
}

/**
 * Handles `GET api/posts/{blog}/{slug}/images/{name}/location`: what the
 * original holds, the policy in force with its source, and what the published
 * image carries.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite & { location?: { default: string, camera: string } }} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {string} options.name Path of the image below the post folder.
 * @param {string} options.root
 * @returns {Promise<{ status: number, body: unknown }>}
 */
export async function locationApi({ site, blogId, slug, name, root }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  if (found.kind !== 'folder') {
    return { status: 409, body: { error: 'A flat post has no folder for images. Convert it to a folder post first.' } };
  }
  const body = await describeLocation({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    name,
    site,
    blogDir: found.blog.dir,
    root,
  });
  return { status: 200, body };
}

/**
 * Handles `POST api/posts/{blog}/{slug}/images/{name}/location`:
 * `{ setting, value, baseVersion }`; `value: null` uses the post's policy.
 *
 * @param {object} options
 * @param {import('../plugins/blogs/editor/list.js').ListSite} options.site
 * @param {string} options.blogId
 * @param {string} options.slug
 * @param {string} options.name
 * @param {{ setting?: unknown, value?: unknown, baseVersion?: unknown }} options.data The parsed body.
 * @returns {{ status: number, body: unknown }} 200 with the new text and version; 409 with the version when the post changed on disk.
 */
export function setLocationApi({ site, blogId, slug, name, data }) {
  const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
  if (found.kind !== 'folder') {
    return { status: 409, body: { error: 'A flat post has no folder for images. Convert it to a folder post first.' } };
  }
  const result = setImagePolicy({
    source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
    name,
    setting: data.setting,
    value: data.value ?? null,
    baseVersion: data.baseVersion,
    timezone: site.timezone,
  });
  if (!result.ok) return { status: 409, body: { version: result.version } };
  return { status: 200, body: { text: result.text, version: result.version, problems: result.problems } };
}
