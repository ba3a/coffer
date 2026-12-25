/** The built-in plugins, in the order of those with no relation between them. */
export const BUILT_INS = Object.freeze(['blogs', 'collections', 'catalogs', 'projects', 'cv', 'home']);

/** The slots that the core owns (specs/plugins.md, section 9.2). */
const CORE_SLOTS = Object.freeze(['head', 'nav', 'body-end', 'footer']);

/** What is wrong with a name that {@link isSlotName} refuses. */
export const SLOT_PROBLEM = `is not a slot name; use ${CORE_SLOTS.join(', ')} or {owner}.{place}`;

/** @param {string} name */
export const isSlotName = (name) => CORE_SLOTS.includes(name) || /^[a-z][a-z0-9-]*\.[a-z][a-z0-9-]*$/.test(name);

/**
 * The form of an id in the configuration, such as the id of a site, of a blog
 * or of another instance of a plugin.
 */
export const ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

/** The problem of a value that does not match `ID_RE`. */
export const ID_PROBLEM = 'must be made of letters, digits, ".", "_" and "-"';
