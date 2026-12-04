// Names of files in a build output that more than the build needs to know.

/**
 * Name of the build manifest, written to the root of every site's output. It
 * is for checks, not for visitors: deployments must leave it out.
 */
export const MANIFEST_FILE_NAME = '.coffer-manifest.json';

/** File names that must not be deployed. */
export const DEPLOY_EXCLUDES = Object.freeze([MANIFEST_FILE_NAME]);
