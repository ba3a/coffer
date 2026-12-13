/**
 * The form of an id in the configuration, such as the id of a site, of a blog
 * or of another instance of a plugin.
 */
export const ID_RE = /^[a-z0-9][a-z0-9._-]*$/i;

/** The problem of a value that does not match `ID_RE`. */
export const ID_PROBLEM = 'must be made of letters, digits, ".", "_" and "-"';
