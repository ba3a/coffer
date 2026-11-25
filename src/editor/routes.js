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
 * @param {string} body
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

/**
 * The placeholder page of the editor.
 *
 * @param {string} siteId
 * @returns {string}
 */
function placeholderPage(siteId) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Editor - coffer dev</title>
</head>
<body>
<h1>coffer editor</h1>
<p>Site: ${escapeHtml(siteId)}</p>
</body>
</html>
`;
}

/**
 * @typedef {object} EditorOptions
 * @property {string} token The token of this run.
 * @property {import('../config.js').CofferConfig['sites'][number] | { id: string, blogs?: unknown[] }} site The site this server serves; the routes only reach its blogs.
 */

/**
 * Makes the request handler of one site's editor. It has the shape of the
 * `intercept` option of `startServer`: it returns true when it has answered.
 *
 * @param {EditorOptions} options
 * @returns {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, url: URL) => boolean}
 */
export function createEditorHandler(options) {
  const { token, site } = options;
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

    if ((method === 'GET' || method === 'HEAD') && url.pathname === `${EDIT_PATH}/`) {
      reply(response, 200, 'text/html; charset=utf-8', method === 'HEAD' ? '' : placeholderPage(site.id));
      return true;
    }
    reply(response, 404, 'text/plain; charset=utf-8', 'Not Found\n');
    return true;
  };
}
