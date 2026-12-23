import { fileURLToPath } from 'node:url';
import { join } from 'node:path';
import nunjucks from 'nunjucks';
import { basePathOf } from '../base-path.js';
import { SLOT_PROBLEM, isSlotName } from '../core/ids.js';
import { Translator, formatDate } from './i18n.js';

/** Directory holding the templates of the default theme. */
export const ENGINE_TEMPLATES_DIR = fileURLToPath(new URL('../../theme/templates/', import.meta.url));

/** A template name with this prefix skips the theme: it resolves to the copy of the plugin or of the engine. */
export const ENGINE_PREFIX = 'coffer:';

/**
 * @typedef {object} TemplateOptions
 * @property {string} lang Language of the site (`en`, `ru`, ...); selects the UI strings and the date format.
 * @property {boolean} [rootPublished] Whether a page is at "/" (default true). Without one, the default theme links to no such address.
 * @property {string | null} [theme] Absolute path of the theme directory; its `templates/` folder is searched first.
 * @property {string} [baseUrl] Absolute URL of the site; its path (if any) prefixes every URL made by the `url` filter.
 * @property {string} [timezone] IANA time zone in which the `date` filter shows moments (default `UTC`).
 * @property {string} [engineTemplatesDir] Directory of the engine's templates (defaults to the one shipped with coffer).
 * @property {string} [engineI18nDir] Directory of the engine's UI strings (defaults to the one shipped with coffer).
 * @property {import('../config.js').AnalyticsConfig | null} [analytics] The analytics snippet to render in the `analytics` block of `base.njk`; leave it out (or pass `null` or `{ provider: 'none' }`) for a page without one, as in a preview build.
 * @property {boolean} [noCache] Re-read templates from disk on every render (for live preview).
 * @property {(message: string) => void} [onMissing] Receives each missing UI string once, when it is first needed.
 * @property {readonly import('../core/plugin-folders.js').PluginFolders[]} [pluginFolders] The folders of the plugins of the site.
 * @property {import('./i18n.js').PluginStrings} [pluginStrings] The UI strings of those plugins.
 * @property {(name: string, data: unknown) => string} [slot] The HTML of a slot, for `{% slot %}`; without it, every slot is empty.
 */

/**
 * Finds templates in the theme first, in the folder of a plugin second and in
 * the engine last (specs/plugins.md, section 9.1). A name with the `coffer:`
 * prefix skips the theme, which is what lets a theme template extend the
 * template of the same name.
 */
export class ThemeLoader {
  /**
   * @param {{ themeDir?: string | null, engineDir: string, noCache?: boolean,
   *   external?: ReadonlyMap<string, string>, ownDir?: string | null }} options `external` has the templates folder of
   *   each external plugin, whose templates are `{name}/{file}`; `ownDir` is that of the built-in plugin that renders.
   */
  constructor({ themeDir, engineDir, noCache = false, external = new Map(), ownDir = null }) {
    /** @param {string} dir */
    const folder = (dir) => new nunjucks.FileSystemLoader(dir, { noCache });
    this.engine = folder(engineDir);
    this.theme = themeDir ? folder(join(themeDir, 'templates')) : null;
    this.external = new Map([...external].map(([name, dir]) => [name, folder(dir)]));
    this.own = ownDir ? folder(ownDir) : null;
    /** The loader is synchronous. */
    this.async = /** @type {const} */ (false);
  }

  /**
   * @param {string} name
   * @returns {nunjucks.LoaderSource}
   */
  getSource(name) {
    const skipsTheme = name.startsWith(ENGINE_PREFIX);
    const wanted = skipsTheme ? name.slice(ENGINE_PREFIX.length) : name;
    const slash = wanted.indexOf('/');
    const external = slash > 0 ? this.external.get(wanted.slice(0, slash)) : undefined;
    const source =
      (skipsTheme ? null : this.theme?.getSource(wanted)) ??
      external?.getSource(wanted.slice(slash + 1)) ??
      this.own?.getSource(wanted) ??
      this.engine.getSource(wanted);
    return /** @type {nunjucks.LoaderSource} */ (source);
  }
}

/** The tag `{% slot "name", data %}` (specs/plugins.md, section 9.2). */
class SlotExtension {
  /** @param {(name: string, data: unknown) => string} fill */
  constructor(fill) {
    this.tags = ['slot'];
    this.fill = fill;
  }

  /** @param {any} parser @param {any} nodes */
  parse(parser, nodes) {
    const tag = parser.nextToken();
    const args = parser.parseSignature(null, true);
    parser.advanceAfterBlockEnd(tag.value);
    return new nodes.CallExtension(this, 'run', args);
  }

  /** @param {unknown} _context @param {unknown[]} args */
  run(_context, ...args) {
    const [name, data] = args;
    if (typeof name !== 'string' || !isSlotName(name)) throw new Error(`slot: "${String(name)}" ${SLOT_PROBLEM}`);
    // Keyword arguments arrive as one object with `__keywords`; an unknown variable arrives as `undefined`.
    if (args.length > 2 || /** @type {any} */ (data)?.__keywords) throw new Error(`slot "${name}": takes a name and one value of data`);
    if (args.length === 2 && data === undefined) throw new Error(`slot "${name}": its data is undefined`);
    return new nunjucks.runtime.SafeString(this.fill(name, data));
  }
}

/**
 * Turns the path of a site URL into the form that is served: prefixed with the
 * site's base path and ending in a slash.
 *
 * Absolute URLs (`https:`, `mailto:`, `//host`), fragments (`#x`) and paths not
 * starting with `/` are returned unchanged. A query and a fragment are kept.
 * The last segment is a file, and gets no slash, when it ends in a dot and a
 * short extension that starts with a letter (`/feed.xml`, `/style.css`).
 *
 * @param {string} value
 * @param {string} [basePath] Path prefix such as `/docs`, without a trailing slash.
 * @returns {string}
 */
export function siteUrl(value, basePath = '') {
  if (/^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('//') || value.startsWith('#')) {
    return value;
  }
  if (!value.startsWith('/')) return value;
  const split = /^([^?#]*)(.*)$/s.exec(value);
  let path = (split?.[1] ?? value).replace(/\/{2,}/g, '/');
  const rest = split?.[2] ?? '';
  const last = path.slice(path.lastIndexOf('/') + 1);
  if (!path.endsWith('/') && !/\.[a-z][a-z0-9]{0,7}$/i.test(last)) path += '/';
  return `${basePath}${path}${rest}`;
}

/**
 * A Nunjucks environment wired to a theme, the UI strings of a language and
 * the filters `t`, `date` and `url`.
 */
export class TemplateEngine {
  /**
   * @param {TemplateOptions} options
   */
  constructor(options) {
    const engineDir = options.engineTemplatesDir ?? ENGINE_TEMPLATES_DIR;
    const basePath = basePathOf(options.baseUrl);
    const timezone = options.timezone ?? 'UTC';
    this.lang = options.lang;
    this.basePath = basePath;
    /** Whether a page is at "/". */
    this.rootPublished = options.rootPublished ?? true;
    this.translator = new Translator({
      lang: options.lang,
      themeDir: options.theme ?? null,
      engineDir: options.engineI18nDir,
      pluginStrings: options.pluginStrings,
      onMissing: options.onMissing,
    });
    const folders = (options.pluginFolders ?? []).flatMap(({ name, external, templates }) =>
      templates === undefined ? [] : [{ name, external, dir: templates }],
    );
    const loaderOptions = {
      themeDir: options.theme ?? null,
      engineDir,
      noCache: options.noCache,
      external: new Map(folders.filter((folder) => folder.external).map(({ name, dir }) => [name, dir])),
    };
    const translator = this.translator;
    const analytics = options.analytics;
    const fill = options.slot ?? (() => '');
    /** @param {ThemeLoader} loader */
    const environment = (loader) => {
      const env = new nunjucks.Environment(loader, {
        autoescape: true,
        trimBlocks: true,
        lstripBlocks: true,
      });
      env.addGlobal('lang', options.lang);
      env.addGlobal('basePath', basePath);
      env.addGlobal('rootPublished', this.rootPublished);
      env.addGlobal('analytics', analytics && analytics.provider !== 'none' ? analytics : null);
      env.addFilter('t', (/** @type {unknown} */ key, /** @type {Record<string, unknown> | undefined} */ params) => {
        if (typeof key !== 'string') {
          throw new TypeError(`the "t" filter needs a string key, got ${String(key)}`);
        }
        return translator.t(key, params ?? {});
      });
      env.addFilter('date', (/** @type {Date | string | number} */ value, /** @type {string | Intl.DateTimeFormatOptions | undefined} */ format) =>
        formatDate(options.lang, value, format, timezone),
      );
      env.addFilter('url', (/** @type {unknown} */ value) => siteUrl(String(value ?? ''), basePath));
      env.addExtension('slot', new SlotExtension(fill));
      return env;
    };
    this.loader = new ThemeLoader(loaderOptions);
    this.env = environment(this.loader);
    // An environment caches by name, so a built-in plugin with its own folder has its own.
    this.ownEnvs = new Map(
      folders
        .filter((folder) => !folder.external)
        .map(({ name, dir }) => [name, environment(new ThemeLoader({ ...loaderOptions, ownDir: dir }))]),
    );
  }

  /**
   * Says whether a page is at "/", once the build knows it. Templates read it as `rootPublished`.
   *
   * @param {boolean} published
   */
  setRootPublished(published) {
    this.rootPublished = published;
    for (const env of [this.env, ...this.ownEnvs.values()]) env.addGlobal('rootPublished', published);
  }

  /**
   * What renders for one plugin: the folder of a built-in one is searched
   * between the theme and the engine.
   *
   * @param {string} plugin Name of the plugin.
   */
  forPlugin(plugin) {
    const env = this.ownEnvs.get(plugin) ?? this.env;
    return Object.freeze({
      render: (/** @type {string} */ name, /** @type {Record<string, unknown>} */ context = {}) => env.render(name, context),
    });
  }

  /**
   * Renders a template found by name in the theme or the engine.
   *
   * @param {string} name Template name such as `page.njk`.
   * @param {Record<string, unknown>} [context] Variables for the template.
   * @returns {string}
   */
  render(name, context = {}) {
    return this.env.render(name, context);
  }

  /**
   * Renders template source text; `{% extends %}` and `{% include %}` resolve like in a theme.
   *
   * @param {string} source
   * @param {Record<string, unknown>} [context]
   * @returns {string}
   */
  renderString(source, context = {}) {
    return this.env.renderString(source, context);
  }

  /**
   * Missing-string messages found so far (English fallbacks and unknown keys).
   *
   * @returns {string[]}
   */
  missingStrings() {
    return this.translator.missing();
  }
}

/**
 * Creates the template engine for a site. Pass `theme`, `lang`, `baseUrl` and
 * `timezone` of the site's configuration.
 *
 * @param {TemplateOptions} options
 * @returns {TemplateEngine}
 */
export function createTemplates(options) {
  return new TemplateEngine(options);
}
