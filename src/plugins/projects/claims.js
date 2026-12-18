/**
 * The words of the collisions of the pages of the projects (specs/plugins.md, section 6.3). A page that another page
 * is written over is reported as the build has always done: it names the page, the file and `project.yaml`.
 */

/** The pages of the projects, by page type, as the report names them. */
const WHAT = /** @type {const} */ ({ project: 'the project page', docs: 'the documentation page', 'project-index': 'the projects index' });

/**
 * What the build reports when another page is written to the file of a page of the projects.
 *
 * @param {keyof typeof WHAT} type
 * @param {string | undefined} section The `id` of a section of the list form, whose prefix is its own `prefix`;
 * undefined for the short form, whose prefix is `urls.projects`.
 * @returns {(collision: import('../../core/urls.js').FileCollision) => string}
 */
export const inFileOf = (type, section) => ({ url, file, others }) => {
  const prefix = section === undefined ? '"urls.projects"' : `the "prefix" of the projects section "${section}"`;
  return   `${WHAT[type]} ${url} is written to ${file}, which ${others.join(' and ')} also use${others.length > 1 ? '' : 's'}; rename the project folder or change ${prefix} or the blog prefix`;
};

/**
 * Says what the build reports when another page is written to the file of a page of a project. The address of the
 * page is not claimed: a collision is reported when the pages are written, naming the `project.yaml` of the
 * project, as it has always been, and does not stop the build at the first one.
 *
 * @param {any} ctx
 * @param {string} url
 * @param {string} source Path of the `project.yaml` of the project, relative to the configuration file.
 * @param {'project' | 'docs'} type
 */
export function describePage(ctx, url, source, type) {
  const { id } = /** @type {import('./config.js').ProjectsConfig} */ (ctx.instance.options);
  ctx.engine.describePage(url, { type, source, inFile: inFileOf(type, id) });
}
