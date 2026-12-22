/**
 * The post field `projects` (specs/plugins.md, section 14.2): the slugs of the
 * projects a post is about, as `projects: [slug]` in its front matter.
 *
 * The field belongs to the posts, not to the plugin `projects`: a post may name
 * a project whether or not that plugin runs, and a name that no project has
 * fails the build on every site. The plugin `blogs` registers the field.
 */

import { PROJECT_SLUG_RE } from './tags.js';

/**
 * What is wrong with the value of `projects`. A message that starts with `[`
 * names an entry, and is reported as `projects[0]: ...`.
 *
 * @param {unknown} value The value in the front matter; the core does not ask for `undefined` and `null`.
 * @returns {string | string[] | undefined}
 */
export function validateProjects(value) {
  if (!Array.isArray(value)) return 'must be a list';
  const notStrings = Array.from(value, (item, index) => (typeof item === 'string' ? undefined : `[${index}]: must be a string`)).filter(
    (message) => message !== undefined);
  if (notStrings.length > 0) return /** @type {string[]} */ (notStrings);
  const wrong = value.flatMap((entry, index) =>
    PROJECT_SLUG_RE.test(entry.trim())
      ? []
      : [`[${index}]: "${entry}" must be the slug of a project (lower-case letters, digits, "-" and "_", starting with a letter or a digit)`],
  );
  return wrong.length > 0 ? wrong : undefined;
}

/** The field, as `posts.frontMatter.add` takes it. */
export const PROJECTS_POST_FIELD = Object.freeze({ key: 'projects', type: 'list', of: 'string', label: 'editor.field.projects', validate: validateProjects });

/**
 * The slugs that a post names in `projects`, trimmed and without duplicates;
 * empty when it names none.
 *
 * @param {Readonly<Record<string, unknown>>} extra The `extra` of a post: the values of the added keys.
 * @returns {string[]}
 */
export function projectsNamedBy(extra) {
  const value = extra.projects;
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter((entry) => typeof entry === 'string').map((entry) => entry.trim()))];
}

/**
 * The message for a slug in `projects:` that no project has.
 *
 * @param {string} slug
 * @param {Iterable<string>} registered The slugs of the registered projects.
 * @returns {string}
 */
export function unknownProjectMessage(slug, registered) {
  const known = [...registered].sort();
  const hint = known.length === 0 ? 'the site has no projects' : `registered: ${known.join(', ')}`;
  return `projects: unknown project '${slug}' (${hint})`;
}
