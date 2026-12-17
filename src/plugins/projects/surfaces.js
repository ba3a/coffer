/**
 * The media surfaces of the projects (specs/plugins.md, section 8). The module
 * imports nothing, so that the registry of the core can read it too.
 */

/** A description of a press kit is on the project's page, after its picture, and has no viewer, like a README section. */
const PRESS_KIT_DESCRIPTION = Object.freeze({ viewer: false, followsPageImage: true });

export const PROJECT_SURFACES = Object.freeze({
  'project-page': Object.freeze({}),
  'landing-file': Object.freeze({}),
  guide: Object.freeze({}),
  // The viewer of the project's page lists the images of the page's own text, and the page's first picture is not among those of a section.
  'readme-section': Object.freeze({ viewer: false, followsPageImage: true }),
  'press-kit-short': PRESS_KIT_DESCRIPTION,
  'press-kit-long': PRESS_KIT_DESCRIPTION,
});
