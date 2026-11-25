import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contentTypeFor } from '../serve.js';
import { listEditorPosts } from './list.js';
import { UnsafePathError, assertInside, assertSafeName } from './safe-path.js';
import {
  EDIT_PATH,
  cookieHeader,
  hasValidCookie,
  isEditorPath,
  isSameOriginWrite,
  isWriteMethod,
} from './guard.js';
import { tokensEqual } from './token.js';

/**
 * The editor routes of one site, served below `/__coffer/edit/` by
 * `coffer dev --edit`. Every route is guarded: no valid cookie, no answer but 403.
 */

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {string} type
 * @param {string | Buffer} body
 * @param {Record<string, string>} [headers]
 */
function reply(response, status, type, body, headers = {}) {
  const buffer = Buffer.from(body);
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': String(buffer.length),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(buffer);
}

/**
 * @param {import('node:http').ServerResponse} response
 */
function forbidden(response) {
  reply(response, 403, 'text/plain; charset=utf-8', 'Forbidden\n');
}

/** Folder of the editor's own script and styles. */
const ASSETS_DIR = fileURLToPath(new URL('./assets/', import.meta.url));

/**
 * The post list page. Rows are made on the server, so the list reads without
 * scripts; the script only adds the filter.
 *
 * @param {string} siteId
 * @param {import('./list.js').ListedPost[]} posts
 * @returns {string}
 */
function listPage(siteId, posts) {
  const rows = posts
    .map((post) => {
      const tags = post.tags ?? [];
      const filter = escapeHtml(`${post.title ?? ''} ${tags.join(' ')}`.toLowerCase());
      const where = post.slug === '' ? '' : `${escapeHtml(post.blog)} / ${escapeHtml(post.slug)} \u00b7 `;
      const file = `<code>${escapeHtml(post.file)}</code>`;
      if (post.error !== undefined) {
        return `<li class="post post-broken" data-filter="${escapeHtml(post.file.toLowerCase())}">
<div class="post-title">${file}</div>
<div class="post-error">${escapeHtml(post.error)}</div>
</li>`;
      }
      const title = `<a href="${EDIT_PATH}/${encodeURIComponent(post.blog)}/${encodeURIComponent(post.slug)}">${escapeHtml(post.title ?? post.slug)}</a>`;
      const badge = post.badge ? `<span class="badge">${escapeHtml(post.badge)}</span>` : '';
      const date = escapeHtml((post.date ?? '').slice(0, 10));
      const tagText = tags.length > 0 ? ` \u00b7 ${escapeHtml(tags.join(', '))}` : '';
      return `<li class="post" data-filter="${filter}">
<div class="post-title">${title}${badge}</div>
<div class="post-meta">${date} \u00b7 ${where}${file}${tagText}</div>
</li>`;
    })
    .join('\n');
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Posts - coffer editor</title>
<link rel="stylesheet" href="${EDIT_PATH}/assets/editor.css">
</head>
<body>
<h1>Posts of ${escapeHtml(siteId)}</h1>
<input id="filter" class="filter" type="search" placeholder="Filter by title or tag" aria-label="Filter by title or tag" autocomplete="off">
<ul class="posts">
${rows}
</ul>
<script type="module" src="${EDIT_PATH}/assets/list.js"></script>
</body>
</html>
`;
}

/**
 * Finds a file of the editor's own assets. Every segment must be a plain name.
 *
 * @param {string} rest The path below `assets/`.
 * @returns {string | undefined} The real path, or undefined when there is no such file.
 */
function findAsset(rest) {
  try {
    const names = rest.split('/').map((part) => assertSafeName(decodeURIComponent(part)));
    const file = join(ASSETS_DIR, ...names);
    if (!existsSync(file) || !statSync(file).isFile()) return undefined;
    return assertInside(ASSETS_DIR, file);
  } catch (error) {
    if (error instanceof UnsafePathError || error instanceof URIError) return undefined;
    throw error;
  }
}

/**
 * @typedef {object} EditorOptions
 * @property {string} token The token of this run.
 * @property {import('./list.js').ListSite & { id: string }} site The site this server serves; the routes only reach its blogs.
 * @property {string} [root] Folder that file paths in the list are shown relative to (the folder of the configuration file).
 */

/**
 * Makes the request handler of one site's editor. It has the shape of the
 * `intercept` option of `startServer`: it returns true when it has answered.
 *
 * @param {EditorOptions} options
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, url: URL) => boolean}
 */
export function createEditorHandler(options) {
  const { token, site, root = process.cwd() } = options;
  return (request, response, url) => {
    if (!isEditorPath(url.pathname)) return false;

    const given = url.searchParams.get('token');
    if (given !== null && !isWriteMethod(request.method ?? 'GET')) {
      if (!tokensEqual(given, token)) {
        forbidden(response);
        return true;
      }
      // Hand the token over as a cookie and drop it from the address.
      const rest = new URLSearchParams(url.search);
      rest.delete('token');
      const query = rest.toString();
      const location = `${url.pathname}${query === '' ? '' : `?${query}`}`;
      reply(response, 303, 'text/plain; charset=utf-8', 'See Other\n', {
        'Set-Cookie': cookieHeader(token),
        Location: location,
      });
      return true;
    }

    if (!hasValidCookie(request, token)) {
      forbidden(response);
      return true;
    }
    const method = request.method ?? 'GET';
    if (isWriteMethod(method) && !isSameOriginWrite(request)) {
      forbidden(response);
      return true;
    }

    const readOnly = method === 'GET' || method === 'HEAD';
    if (readOnly && url.pathname === `${EDIT_PATH}/`) {
      const page = listPage(site.id, listEditorPosts(site, { root }));
      reply(response, 200, 'text/html; charset=utf-8', method === 'HEAD' ? '' : page);
      return true;
    }
    if (readOnly && url.pathname === `${EDIT_PATH}/api/posts`) {
      const body = JSON.stringify({ posts: listEditorPosts(site, { root }) });
      reply(response, 200, 'application/json; charset=utf-8', method === 'HEAD' ? '' : body);
      return true;
    }
    if (readOnly && url.pathname.startsWith(`${EDIT_PATH}/assets/`)) {
      const file = findAsset(url.pathname.slice(`${EDIT_PATH}/assets/`.length));
      if (file !== undefined) {
        const content = readFileSync(file);
        reply(response, 200, contentTypeFor(file), method === 'HEAD' ? '' : content);
        return true;
      }
    }
    reply(response, 404, 'text/plain; charset=utf-8', 'Not Found\n');
    return true;
  };
}
