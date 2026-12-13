/**
 * The links between the sources of a site (specs/plugins.md, section 6.4):
 * the sources that have a page and the named targets of `project:slug` are
 * registered, checked once, and the links of the rendered texts are rewritten.
 */

import { applyLinkRewrites, checkSourceLinks } from '../check/source-links.js';

/**
 * @typedef {import('../check/source-links.js').SourceFile} SourceFile
 * @typedef {import('../check/source-links.js').SourcePost['rendered']} CheckedText
 */

/**
 * The source links of one site.
 *
 * @param {object} options
 * @param {string} options.rootDir Directory that file names in the findings are relative to.
 * @param {string} options.contentDir Absolute path of the content directory.
 */
export function createSourceLinks({ rootDir, contentDir }) {
  /** @type {import('../check/source-links.js').SourcePost[]} */
  const sources = [];
  /** @type {Map<string, string>} */
  const projects = new Map();
  /** @type {import('../check/source-links.js').SourceLinkResult | null} */
  let result = null;

  const open = () => {
    if (result) throw new Error('a link source or target is registered after the source links are checked');
  };
  const checked = () => {
    if (!result) throw new Error('the links are used before the source links are checked');
    return result;
  };

  return {
    /**
     * Registers a source that has a page. Findings come in the order of registration.
     *
     * @param {SourceFile} source
     * @param {string} url Site-relative URL of its page.
     * @param {CheckedText} rendered The links and ids of its text; null when the page is not built.
     */
    add(source, url, rendered) {
      open();
      sources.push({ post: source, url, rendered });
    },
    /** Registers the target of `project:{slug}`. @param {string} slug @param {string} url */
    project(slug, url) {
      open();
      projects.set(slug, url);
    },
    /**
     * Checks the links of every registered source. Call it once.
     *
     * @returns {import('../report.js').ReportIssue[]}
     */
    check() {
      if (result) throw new Error('the source links are checked twice');
      result = checkSourceLinks({ posts: sources, rootDir, contentDir, projects });
      return result.issues;
    },
    /**
     * The HTML of a source's text with its links resolved.
     *
     * @param {SourceFile | undefined} source Undefined for a text that was not registered.
     * @param {string} html
     * @returns {string}
     */
    rewrite(source, html) {
      const { rewrites } = checked();
      return applyLinkRewrites(html, source && rewrites.get(source));
    },
    /**
     * Checks the links that start with `/`, once every page is written.
     *
     * @param {(path: string) => boolean} urlExists
     */
    verifyOutput: (urlExists) => checked().verifyOutput(urlExists),
  };
}
