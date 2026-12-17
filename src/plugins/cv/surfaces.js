/**
 * The media surface of the CV page (specs/plugins.md, section 8). The module
 * imports nothing, so that the registry of the core can read it too.
 */
export const CV_SURFACES = Object.freeze({
  /** The fields of cv.yaml. Its loader refuses images, videos and raw HTML in them; only the photo of `basics.image` is a picture, and it has no viewer. */
  'cv-page': Object.freeze({ viewer: false, plain: true, notConvertible: 'it is the photo of the CV, a picture of the page template' }),
});
