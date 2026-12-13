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
