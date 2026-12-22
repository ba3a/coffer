/**
 * The git documentation sources of the projects of a site, for `coffer rebuild-needed`.
 */

import { loadSections } from './sections.js';

/**
 * A project counts when it has a git `docs.source`, whatever else it has: a project with a
 * landing file and no guides is compared too, because a push to its repository changes the page.
 *
 * @param {readonly { options: any }[]} instances The sections of one site.
 * @returns {{ slug: string, source: { git: string, ref: string }, landing: string | null }[]}
 */
export function docsSources(instances) {
  return loadSections(instances.map((instance) => instance.options))
    .flat()
    .flatMap((project) => {
      const docs = /** @type {{ source: { git: string, ref: string } | { path: string } } | null | undefined} */ (project.fields.docs);
      return docs && 'git' in docs.source ? [{ slug: project.slug, source: docs.source, landing: project.landing?.file ?? null }] : [];
    });
}
