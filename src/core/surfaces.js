/**
 * The media surfaces (specs/plugins.md, section 8): each kind of text that shows
 * media. A plugin declares its own; the registry holds them all.
 */

import { PluginError } from '../plugins/api.js';
import { BLOG_SURFACES } from '../plugins/blogs/surfaces.js';
import { CATALOG_SURFACES } from '../plugins/catalogs/surfaces.js';
import { COLLECTION_SURFACES } from '../plugins/collections/surfaces.js';
import { CV_SURFACES } from '../plugins/cv/surfaces.js';
import { HOME_SURFACES } from '../plugins/home/surfaces.js';
import { PROJECT_SURFACES } from '../plugins/projects/surfaces.js';
import { BUILT_INS } from './ids.js';

/**
 * @typedef {object} TextSurface
 * @property {true} text A Markdown text.
 * @property {boolean} images Whether the images of the text are published.
 * @property {boolean} viewer Whether the images of the text open in the viewer of the page.
 * @property {boolean} followsPageImage Whether the page always shows a picture before the text, so that every image of the text is lazy.
 * @property {boolean} plain Whether the loader of the file accepts plain Markdown only, with no raw HTML, image or video in the text. Its own error then says so.
 * @property {string | null} notConvertible Why no image of the text can be shown as a video, such as a picture of the page template; null when a large animation may become one.
 */

/** @typedef {TextSurface | Readonly<{ text: false }>} Surface `text: false` is a file that is not a text, such as a cover. */

/**
 * @param {Partial<Omit<TextSurface, 'text'>>} [differences]
 * @returns {Readonly<TextSurface>}
 */
export const textSurface = (differences = {}) =>
  Object.freeze({ text: true, images: true, viewer: true, followsPageImage: false, plain: false, notConvertible: null, ...differences });

const noText = Object.freeze({ text: /** @type {const} */ (false) });

/**
 * The surfaces of the features that are not plugins yet, by the name of the
 * plugin that each becomes. A loaded plugin of that name replaces the entry.
 */
export const FEATURE_SURFACES = Object.freeze({
  /** The plugin `blogs` declares them; they are here for `SURFACES` and for a registry without it. */
  blogs: Object.freeze({
    'post-body': textSurface(BLOG_SURFACES['post-body']),
    'post-cover': noText,
  }),
  /** The plugin `home` declares it; it is here for `SURFACES` and for a registry without it. */
  home: Object.freeze({ 'home-page': textSurface(HOME_SURFACES['home-page']) }),
  /** The plugin `cv` declares it; it is here for `SURFACES` and for a registry without it. */
  cv: Object.freeze({ 'cv-page': textSurface(CV_SURFACES['cv-page']) }),
  /** The plugin `projects` declares them; they are here for `SURFACES` and for a registry without it. */
  projects: Object.freeze({
    'project-page': textSurface(PROJECT_SURFACES['project-page']),
    'landing-file': textSurface(PROJECT_SURFACES['landing-file']),
    guide: textSurface(PROJECT_SURFACES.guide),
    'readme-section': textSurface(PROJECT_SURFACES['readme-section']),
    'press-kit-short': textSurface(PROJECT_SURFACES['press-kit-short']),
    'press-kit-long': textSurface(PROJECT_SURFACES['press-kit-long']),
  }),
  /** The plugin `collections` declares it; it is here for `SURFACES` and for a registry without it. */
  collections: Object.freeze({ 'collection-item': textSurface(COLLECTION_SURFACES['collection-item']) }),
  /** The plugin `catalogs` declares it; it is here for `SURFACES` and for a registry without it. */
  catalogs: Object.freeze({ 'catalog-item': textSurface(CATALOG_SURFACES['catalog-item']) }),
});

/** Every surface of the features that are not plugins yet, by id (specs/media-parity.md, section 3). */
export const SURFACES = Object.freeze({
  ...FEATURE_SURFACES.blogs,
  ...FEATURE_SURFACES.home,
  ...FEATURE_SURFACES.cv,
  ...FEATURE_SURFACES.projects,
  ...FEATURE_SURFACES.collections,
  ...FEATURE_SURFACES.catalogs,
});

/**
 * The id in the registry of a surface that a plugin declares as `declared`: a
 * built-in plugin keeps it, an external one gets `{name}:{id}`.
 *
 * @param {string} plugin Name of the plugin.
 * @param {string} declared
 */
export const surfaceId = (plugin, declared) => (BUILT_INS.includes(plugin) ? declared : `${plugin}:${declared}`);

/**
 * Every surface of the loaded plugins and of the features, by id.
 *
 * @param {readonly import('../plugins/api.js').Plugin[]} plugins
 * @returns {Readonly<Record<string, Surface>>}
 * @throws {PluginError} For two plugins with one id.
 */
export function createSurfaceRegistry(plugins) {
  /** @type {Map<string, { owner: string, surface: Surface }>} */
  const found = new Map();
  /** @param {string} owner @param {string} id @param {Surface} surface */
  const add = (owner, id, surface) => {
    const first = found.get(id);
    if (first !== undefined) throw new PluginError(`the plugins "${first.owner}" and "${owner}" both declare the surface "${id}"`);
    found.set(id, { owner, surface });
  };
  const loaded = new Set(plugins.map((plugin) => plugin.name));
  for (const [feature, surfaces] of Object.entries(FEATURE_SURFACES)) {
    if (loaded.has(feature)) continue;
    for (const [id, surface] of Object.entries(surfaces)) add(feature, id, surface);
  }
  for (const plugin of plugins) {
    for (const [declared, options] of Object.entries(plugin.surfaces)) {
      const surface = options.text === false ? noText : textSurface(/** @type {Partial<TextSurface>} */ (options));
      add(plugin.name, surfaceId(plugin.name, declared), surface);
    }
  }
  return Object.freeze(Object.fromEntries([...found].map(([id, { surface }]) => [id, surface])));
}
