import { createServer } from 'node:http';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { extname, join, resolve, sep } from 'node:path';

import { basePathOf, stripBasePath } from './base-path.js';
import { MANIFEST_FILE_NAME } from './output-files.js';

/**
 * A static file server for one site directory that behaves like Cloudflare
 * Pages, so that URLs can be checked locally the way a visitor meets them:
 *
 * - `/a` redirects with 308 to `/a/` when `a/index.html` exists;
 * - `/a/index.html` redirects with 308 to `/a/`;
 * - the rules of `_redirects` apply, with their own status, before any file is
 *   looked up;
 * - an unknown path answers 404 with the content of `404.html`.
 *
 * A build whose manifest has a `baseUrl` with a path is served below that path,
 * as the host serves it (see `base-path.js`); `/` redirects there.
 *
 * It has no dependencies and is meant for local use and tests, not production.
 */

/** Default port of `coffer serve`. */
export const DEFAULT_PORT = 8080;

/** Status of the redirects that normalise a path. */
const NORMALISE_STATUS = 308;

/** Statuses a `_redirects` rule may use for a redirect. */
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

/** @type {Record<string, string>} */
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.htm': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.map': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.xml': 'application/xml; charset=utf-8',
  '.atom': 'application/atom+xml; charset=utf-8',
  '.rss': 'application/rss+xml; charset=utf-8',
  '.gpx': 'application/gpx+xml; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.csv': 'text/csv; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.apng': 'image/apng',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.otf': 'font/otf',
  '.pdf': 'application/pdf',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.zip': 'application/zip',
  '.wasm': 'application/wasm',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
};

/** Content type of a file that has no known extension. */
const DEFAULT_CONTENT_TYPE = 'application/octet-stream';

/**
 * Content type for a file name.
 *
 * @param {string} file
 * @returns {string}
 */
export function contentTypeFor(file) {
  return CONTENT_TYPES[extname(file).toLowerCase()] ?? DEFAULT_CONTENT_TYPE;
}

/**
 * One rule of a `_redirects` file.
 *
 * @typedef {object} RedirectRule
 * @property {string} from Path to match; a trailing `*` matches any rest, which `:splat` in `to` repeats.
 * @property {string} to Destination path or absolute URL.
 * @property {number} status
 */

/**
 * Reads the text of a `_redirects` file. Blank lines and lines starting with
 * `#` are skipped, as are rules that are not redirects (status 200 rewrites)
 * and lines that are not `from to [status]`. The status defaults to 301.
 *
 * @param {string} text
 * @returns {RedirectRule[]}
 */
export function parseRedirects(text) {
  /** @type {RedirectRule[]} */
  const rules = [];
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (line === '' || line.startsWith('#')) continue;
    const parts = line.split(/\s+/);
    if (parts.length < 2 || parts.length > 3) continue;
    const [from, to, code] = parts;
    const status = code === undefined ? 301 : Number.parseInt(code, 10);
    if (!from.startsWith('/') || !REDIRECT_STATUSES.has(status)) continue;
    rules.push({ from, to, status });
  }
  return rules;
}

/**
 * Finds the first rule that matches a path and returns where it sends the
 * visitor.
 *
 * @param {RedirectRule[]} rules
 * @param {string} pathname Decoded request path starting with a slash.
 * @returns {{ location: string, status: number } | null}
 */
export function matchRedirect(rules, pathname) {
  for (const rule of rules) {
    if (rule.from.endsWith('*')) {
      const prefix = rule.from.slice(0, -1);
      if (pathname.startsWith(prefix)) {
        return {
          location: rule.to.replaceAll(':splat', pathname.slice(prefix.length)),
          status: rule.status,
        };
      }
    } else if (rule.from === pathname) {
      return { location: rule.to, status: rule.status };
    }
  }
  return null;
}

/**
 * @param {string} file
 * @returns {boolean}
 */
function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Path of a file inside `root` for a decoded URL path, or null when the path
 * leaves the directory.
 *
 * @param {string} root Absolute directory.
 * @param {string} pathname Decoded request path starting with a slash.
 * @returns {string | null}
 */
function insideRoot(root, pathname) {
  const target = resolve(root, `.${pathname}`);
  return target === root || target.startsWith(root + sep) ? target : null;
}

/**
 * What the server does for a request.
 *
 * @typedef {{ kind: 'redirect', status: number, location: string }
 *   | { kind: 'file', status: number, file: string }
 *   | { kind: 'missing' }} Resolution
 */

/**
 * Decides what to answer for a request path, without sending anything.
 *
 * @param {string} root Absolute site directory.
 * @param {RedirectRule[]} rules
 * @param {string} rawPath Request path as received, without the query.
 * @param {string} search The query string with its `?`, or the empty string.
 * @param {string} [basePath] The path of the site, below which the directory is served. The sources of the rules are site paths; their destinations are host paths.
 * @returns {Resolution}
 */
export function resolveRequest(root, rules, rawPath, search, basePath = '') {
  let hostPath;
  let prefix;
  try {
    hostPath = decodeURIComponent(rawPath);
    prefix = decodeURIComponent(basePath);
  } catch {
    return { kind: 'missing' };
  }
  if (!hostPath.startsWith('/') || hostPath.includes('\0')) return { kind: 'missing' };
  if (prefix !== '' && hostPath === prefix) {
    return { kind: 'redirect', status: NORMALISE_STATUS, location: `${basePath}/${search}` };
  }
  const pathname = stripBasePath(hostPath, prefix);
  if (pathname === null) return { kind: 'missing' };

  const rule = matchRedirect(rules, pathname);
  if (rule) return { kind: 'redirect', status: rule.status, location: rule.location };

  if (pathname.endsWith('/index.html')) {
    const base = pathname.slice(0, -'index.html'.length);
    if (isFile(join(root, ...base.split('/'), 'index.html'))) {
      return { kind: 'redirect', status: NORMALISE_STATUS, location: `${basePath}${base}${search}` };
    }
  }

  const target = insideRoot(root, pathname);
  if (target === null) return { kind: 'missing' };

  if (pathname.endsWith('/')) {
    const index = join(target, 'index.html');
    return isFile(index) ? { kind: 'file', status: 200, file: index } : { kind: 'missing' };
  }
  if (isFile(target)) return { kind: 'file', status: 200, file: target };
  if (isFile(join(target, 'index.html'))) {
    return { kind: 'redirect', status: NORMALISE_STATUS, location: `${basePath}${pathname}/${search}` };
  }
  return { kind: 'missing' };
}

/**
 * Reads the `_redirects` file of a site directory; no file means no rules.
 *
 * @param {string} root
 * @returns {RedirectRule[]}
 */
function readRules(root) {
  const file = join(root, '_redirects');
  return existsSync(file) ? parseRedirects(readFileSync(file, 'utf8')) : [];
}

/**
 * The path below which a site directory is served: that of the `baseUrl` in its
 * build manifest. A directory without a manifest is served at the root.
 *
 * @param {string} root
 * @returns {string}
 */
export function servedBasePath(root) {
  try {
    const manifest = JSON.parse(readFileSync(join(root, MANIFEST_FILE_NAME), 'utf8'));
    return basePathOf(String(manifest.site.baseUrl));
  } catch {
    return '';
  }
}

/**
 * @typedef {object} ServeOptions
 * @property {string} dir The site directory to serve.
 * @property {number} [port] Port to listen on; 0 picks a free one (default 8080).
 * @property {string} [host] Address to listen on (default `localhost`).
 * @property {(request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, url: URL) => boolean | Promise<boolean>} [intercept] Called before a request is routed, for every method; returns true when it has answered the request itself (`coffer dev` serves its events and its error page this way).
 * @property {(body: Buffer, contentType: string) => Buffer} [transform] Changes the content of every file the server sends (`coffer dev` injects the reload script into HTML this way).
 * @property {Record<string, string>} [headers] Headers added to every answer.
 */

/**
 * @typedef {object} RunningServer
 * @property {import('node:http').Server} server
 * @property {number} port The port actually listening.
 * @property {string} url Base URL, such as `http://localhost:8080`.
 * @property {() => Promise<void>} close Stops the server and drops open connections.
 */

/**
 * Starts the server. Files and `_redirects` are read on every request, so a
 * rebuild of the directory shows at once.
 *
 * @param {ServeOptions} options
 * @returns {Promise<RunningServer>}
 */
export function startServer(options) {
  const root = resolve(options.dir);
  const host = options.host ?? 'localhost';

  const server = createServer((request, response) => {
    const method = request.method ?? 'GET';
    const readOnly = method === 'GET' || method === 'HEAD';

    /**
     * @param {number} status
     * @param {string} type
     * @param {Buffer | string} body
     * @param {Record<string, string>} [headers]
     */
    const send = (status, type, body, headers = {}) => {
      const buffer = typeof body === 'string' ? Buffer.from(body) : body;
      response.writeHead(status, {
        'Content-Type': type,
        'Content-Length': String(buffer.length),
        ...options.headers,
        ...headers,
      });
      response.end(method === 'HEAD' ? undefined : buffer);
    };

    /**
     * @param {string} file
     * @returns {Buffer}
     */
    const read = (file) => {
      const content = readFileSync(file);
      return options.transform ? options.transform(content, contentTypeFor(file)) : content;
    };

    const answer = async () => {
      const url = new URL(request.url ?? '/', 'http://localhost');
      if (options.intercept && (await options.intercept(request, response, url))) return;
      if (!readOnly) {
        send(405, 'text/plain; charset=utf-8', 'Method Not Allowed\n', { Allow: 'GET, HEAD' });
        return;
      }
      const basePath = servedBasePath(root);
      const resolution =
        basePath !== '' && url.pathname === '/'
          ? /** @type {Resolution} */ ({ kind: 'redirect', status: 302, location: `${basePath}/${url.search}` })
          : resolveRequest(root, readRules(root), url.pathname, url.search, basePath);
      if (resolution.kind === 'redirect') {
        send(resolution.status, 'text/plain; charset=utf-8', `${resolution.location}\n`, {
          Location: resolution.location,
        });
      } else if (resolution.kind === 'file') {
        send(resolution.status, contentTypeFor(resolution.file), read(resolution.file));
      } else {
        const notFound = join(root, '404.html');
        if (isFile(notFound)) {
          send(404, contentTypeFor(notFound), read(notFound));
        } else {
          send(404, 'text/plain; charset=utf-8', 'Not Found\n');
        }
      }
    };

    answer().catch((error) => {
      if (response.headersSent) {
        response.destroy();
        return;
      }
      send(500, 'text/plain; charset=utf-8', `${error instanceof Error ? error.message : error}\n`);
    });
  });

  return new Promise((resolvePromise, reject) => {
    server.once('error', reject);
    server.listen(options.port ?? DEFAULT_PORT, host, () => {
      server.off('error', reject);
      const address = server.address();
      const port = typeof address === 'object' && address !== null ? address.port : 0;
      resolvePromise({
        server,
        port,
        url: `http://${host}:${port}`,
        close: () =>
          new Promise((done) => {
            server.close(() => done());
            server.closeAllConnections();
          }),
      });
    });
  });
}
