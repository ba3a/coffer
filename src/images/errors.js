/** Raised for an image that cannot be processed. */
export class ImageError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'ImageError';
  }
}
