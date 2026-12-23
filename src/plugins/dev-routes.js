/**
 * The dev-only routes of the plugins (specs/plugins.md, section 12): those of one site, below
 * `/__coffer/{plugin}/`.
 */

import { isSameOriginWrite } from '../editor/guard.js';
import { isLoopbackHost } from '../editor/token.js';
import { PluginError } from './api.js';
import { coreSettings, instancesOf } from './builtin.js';

/** @typedef {import('node:http').IncomingMessage} Request */
/** @typedef {import('node:http').ServerResponse} Response */

/**
 * What `dev.routes` gets.
 *
 * @typedef {object} DevContext
 * @property {Readonly<Record<string, any>>} site The core settings of the site, as `ctx.site`.
 * @property {readonly Readonly<{ plugin: string, id: string, options: any }>[]} instances Those of the plugin.
 * @property {Readonly<{ configDir: string, contentDir: string, outDir: string }>} paths As `ctx.paths`, of the dev build.
 */

const METHODS = /** @type {const} */ (['get', 'post', 'put', 'delete']);

/**
 * @param {import('../config.js').CofferConfig} config
 * @param {import('../config.js').SiteConfig} site
 * @param {string} outDir Output folder of the site in the dev build.
 * @param {(message: string) => void} problem Gets what a handler throws.
 * @param {string} [host] The address the dev server listens on (default: `localhost`).
 * @returns {Promise<(request: Request, response: Response, url: URL) => false | Promise<true>>} Answers a request of
 *   a route, and returns false for any other.
 * @throws {PluginError} For a route that is not valid or is added twice.
 */
export async function mountDevRoutes(config, site, outDir, problem, host) {
  const plugins = config.plugins ?? [];
  const instances = instancesOf(site);
  /** @type {{ method: string, path: string, handler: (request: Request, response: Response, url: URL) => unknown }[]} */
  const routes = [];
  for (const plugin of plugins) {
    const own = instances.filter((instance) => instance.plugin === plugin.name);
    if (plugin.dev.routes === undefined || own.length === 0) continue;
    const router = /** @type {import('./api.js').DevRouter} */ (Object.freeze(Object.fromEntries(
      METHODS.map((method) => [method, (/** @type {unknown} */ path, /** @type {any} */ handler) => {
        /** @type {(what: string) => never} */
        const fail = (what) => {
          throw new PluginError(`plugin "${plugin.name}": dev.routes: ${what}`);
        };
        if (typeof path !== 'string' || !path.startsWith('/')) fail(`the path of a route must start with "/"`);
        if (typeof handler !== 'function') fail(`the route "${path}" has no handler`);
        const route = { method: method.toUpperCase(), path: `/__coffer/${plugin.name}${path}`, handler };
        if (routes.some((other) => other.method === route.method && other.path === route.path)) {
          fail(`the route "${method} ${path}" is added twice`);
        }
        routes.push(route);
      }]),
    )));
    await plugin.dev.routes(router, Object.freeze({
      site: coreSettings(site, plugins),
      instances: Object.freeze(own.map((instance) => Object.freeze({ ...instance }))),
      paths: Object.freeze({ configDir: config.dir, contentDir: site.contentDir, outDir }),
    }));
  }

  return (request, response, url) => {
    const method = request.method === 'HEAD' ? 'GET' : request.method;
    const matches = (/** @type {string} */ path) =>
      path.endsWith('/*') ? url.pathname.startsWith(path.slice(0, -1)) : url.pathname === path;
    // An exact path wins over a "/*" one.
    const found = routes.filter((route) => route.method === method && matches(route.path));
    const route = found.find(({ path }) => !path.endsWith('/*')) ?? found[0];
    if (route === undefined) return false;
    return (async () => {
      if (!mayAnswer(request, method === 'GET', host)) {
        response.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end('Forbidden\n');
        return /** @type {const} */ (true);
      }
      try {
        await route.handler(request, response, url);
      } catch (error) {
        problem(`${url.pathname}: ${error instanceof Error ? error.message : String(error)}`);
        if (!response.headersSent) response.writeHead(500, { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store' });
        response.end();
      }
      return /** @type {const} */ (true);
    })();
  };
}

/**
 * Whether a route answers a request (section 12). A route has no token, so:
 * a write comes from a page of this server, opened on this computer; and a
 * server that listens on a loopback address answers its own names only, so that
 * another name that resolves to this computer (DNS rebinding) reads nothing.
 *
 * @param {Request} request
 * @param {boolean} read
 * @param {string | undefined} listening
 */
function mayAnswer(request, read, listening) {
  const named = loopbackName(request.headers.host);
  if (read) return named || !isLoopbackHost(listening);
  const from = request.socket.remoteAddress?.replace(/^::ffff:/, '');
  return named && from !== undefined && isLoopbackHost(from) && isSameOriginWrite(request);
}

/** @param {string | undefined} header The `Host` of a request. */
function loopbackName(header) {
  if (header === undefined) return false;
  try {
    return isLoopbackHost(new URL(`http://${header}`).hostname);
  } catch {
    return false;
  }
}
