/**
 * The projects sections of a site (specs/plugins.md, section 14.2): each instance of the plugin is one section. A
 * section of the list form has an `id`, a prefix and perhaps a title of its own; the one section of the short form
 * takes `urls.projects` and the UI string.
 */

import { ProjectError, loadProjects } from './projects.js';

/** @typedef {import('./config.js').ProjectsConfig} ProjectsConfig */
/** @typedef {import('./projects.js').Project} Project */

/**
 * The sections of a loaded site, in config order; none without the key or with the plugin disabled.
 *
 * @param {Pick<import('../../config.js').SiteConfig, 'instances'>} site
 * @returns {ProjectsConfig[]}
 */
export function projectSectionsOf(site) {
  return (site.instances ?? [])
    .filter((instance) => instance.plugin === 'projects')
    .map((instance) => /** @type {ProjectsConfig} */ (instance.options));
}

/**
 * The URL prefix of a section.
 *
 * @param {{ urls: { projects: string } }} site
 * @param {ProjectsConfig} section
 */
export const prefixOf = (site, section) => section.prefix ?? site.urls.projects;

/**
 * The title of the index page of a section.
 *
 * @param {ProjectsConfig} section
 * @param {(key: string) => string} t
 */
export const titleOf = (section, t) => section.title ?? t(section.id === undefined ? 'projects.title' : 'nav.projects');

/**
 * Reads the projects of every section. A slug names one project of the site: posts and `project:slug` links name
 * projects by it, and `build-info.json` and the cache of the documentation sources are keyed by it.
 *
 * @param {readonly ProjectsConfig[]} sections
 * @returns {Project[][]} One list for each section.
 * @throws {ProjectError} For projects that cannot be read, and for a slug in two sections.
 */
export function loadSections(sections) {
  /** The first project of each slug. @type {Map<string, { section: string | undefined, file: string }>} */
  const seen = new Map();
  /** @type {string[]} */
  const errors = [];
  const loaded = sections.map((section) => {
    /** @type {Project[]} */
    let projects = [];
    try {
      projects = loadProjects(section.dir);
    } catch (error) {
      // The other sections are read too, so that one run names every problem.
      if (!(error instanceof ProjectError)) throw error;
      errors.push(...error.errors);
    }
    for (const { slug, file } of projects) {
      const other = seen.get(slug);
      if (other === undefined) seen.set(slug, { section: section.id, file });
      else errors.push(`${file}: the project "${slug}" is also in the section "${other.section}" (${other.file}); rename one of the folders`);
    }
    return projects;
  });
  if (errors.length > 0) throw new ProjectError(errors);
  return loaded;
}
