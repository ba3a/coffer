/**
 * The base of an error that lists problems of the sources of a feature. A command prints {@link ListedError#errors},
 * one per line, and exits 1.
 */
export class ListedError extends Error {
  /**
   * @param {string[]} errors One entry per problem.
   */
  constructor(errors) {
    super(errors.join('\n'));
    this.name = 'ListedError';
    /** @type {string[]} */
    this.errors = errors;
  }
}

/**
 * Raised when a build cannot continue for a reason that is not a problem in
 * the configuration, a post or a Markdown text.
 */
export class BuildError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'BuildError';
  }
}
