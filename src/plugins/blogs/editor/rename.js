/** Giving a post another slug, which changes its address. */

import { existsSync, readFileSync } from 'node:fs';
import { dirname, relative } from 'node:path';

import { EditorInputError, SLUG_RE, moveDocument, posix } from '../../api.js';
import { PostError, isPublished, listPostFiles, parsePostSource } from '../posts.js';
import { postUrl } from '../urls.js';

/**
 * The other posts of the blog whose text names the old address or the old file.
 *
 * @param {string} blogDir
 * @param {string} own The file of the renamed post.
 * @param {string} slug The old slug.
 * @param {string} url The old address.
 * @returns {string[]} Their files.
 */
function linksTo(blogDir, own, slug, url) {
  const plain = (/** @type {string} */ text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const ends = '(?=[/)#?"\'\\s>]|$)';
  const names = `(?:${plain(slug)}|${plain(encodeURI(slug))})`;
  const address = `(?:https?://[^/\\s]+)?${plain(url.slice(0, -(slug.length + 1)))}${names}${ends}`;
  // `../slug/`, `../slug` and `../slug.md`, from a flat post without the `../`; or the address on the site. After what
  // starts an address: `](`, `]: ` or a quote.
  const link = new RegExp(`(?:\\]\\(<?|\\]:\\s*<?|["'])(?:(?:\\.\\.?/)*${names}(?:\\.md)?${ends}|${address})`, 'u');
  return listPostFiles(blogDir, []).flatMap(({ file }) => {
    if (file === own || !existsSync(file)) return [];
    return link.test(readFileSync(file, 'utf8')) ? [file] : [];
  });
}

/**
 * @param {import('../../api.js').EditorContext} ectx
 * @param {{ file: string, slug: string, kind: 'folder' | 'file', dir: string }} post
 * @param {string} given The new slug, as typed.
 * @returns {{ id: string, notes: string[] }}
 * @throws {EditorInputError}
 */
export function renamePost(ectx, post, given) {
  const { file, slug: old, kind, dir } = post;
  const to = given.trim().toLowerCase();
  if (to === old) return { id: old, notes: [] };
  if (!SLUG_RE.test(to) || to.includes('..')) {
    throw new EditorInputError([`the slug "${given.trim()}" must be made of letters, digits, ".", "_" and "-", start with a letter or a digit, and not have ".."`]);
  }
  let live;
  try {
    live = isPublished(parsePostSource({ file, text: readFileSync(file, 'utf8'), slug: old, kind, dir }, { timezone: ectx.site.timezone }), { now: ectx.mode.now });
  } catch (error) {
    if (!(error instanceof PostError)) throw error;
    throw new EditorInputError(['Correct the problems of the front matter first, then change the slug.']);
  }
  const blog = { prefix: ectx.instance.options.prefix ?? '' };
  // Readers may have the address of a published post; that of a draft leads nowhere yet.
  const moved = moveDocument({ file, to, noun: 'post', alias: live });
  const links = linksTo(kind === 'folder' ? dirname(dir) : dir, moved, old, postUrl(blog, old));
  const notes =
    links.length === 0
      ? []
      : [`These posts link to the old slug "${old}". Change the links to "${to}", or the build may fail:\n${links.map((path) => posix(relative(ectx.paths.configDir, path))).join('\n')}`];
  return { id: to, notes };
}
