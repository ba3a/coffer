/**
 * What the phases of the CV plugin make for each other. The context of an
 * instance is the same object in every phase and in the slots, so it is the key.
 */

/**
 * @typedef {object} CvState
 * @property {import('./cv.js').Cv} cv
 * @property {string} url Site-relative address of the CV page, with both slashes.
 * @property {string} shown The path of `cv.yaml` as findings name it.
 * @property {string} canonical The absolute address of the page, as `meta.url` of its template.
 * @property {{ format: 'pdf' | 'docx', url: string, file: string }[]} downloads
 * @property {(render: (source: string, field: string) => Promise<string>) => Promise<{ view: Record<string, unknown>, jsonLd: string }>} [make]
 *   Makes the view and the JSON-LD, with every text of the CV rendered by `render`. Set by `prepare`.
 * @property {(source: string, field: string) => Promise<string>} [render] Renders a text of the CV as the page holds it, with its links
 *   resolved. Set by `prepare`, for `pages`.
 * @property {{ view: Record<string, unknown>, jsonLd: string }} [profile] Set once the page is written.
 * @property {string} [basePath] The path of the site, for the print of the PDF; set by `pages`.
 */

/** @type {WeakMap<object, CvState>} */
const states = new WeakMap();

/** @param {object} ctx @param {CvState} state */
export const keepState = (ctx, state) => void states.set(ctx, state);

/** What the instance read in `discover`; undefined when it found no CV. @param {object} ctx */
export const stateOf = (ctx) => states.get(ctx);
