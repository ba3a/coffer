/**
 * The links between the sources of a site (specs/plugins.md, section 6.4):
 * the sources that have a page and the named targets of `project:slug` are
 * registered, checked once, and the links of the rendered texts are rewritten.
 */

import { resolve } from 'node:path';

import { applyLinkRewrites, checkSourceLinks, splitSection } from '../check/source-links.js';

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
  /** The sources by file and address of the page, for `rewriteFile`. @type {Map<string, SourceFile> | null} */
  let byPage = null;
  /** The findings returned so far, so that each is returned once. @type {Set<string>} */
  const found = new Set();

  /** @param {import('../report.js').ReportIssue[]} issues */
  const fresh = (issues) =>
    issues.filter((issue) => {
      const key = JSON.stringify(issue);
      if (found.has(key)) return false;
      found.add(key);
      return true;
    });
  const run = () => checkSourceLinks({ posts: sources, rootDir, contentDir, projects });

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
     * An unlisted one may also join after the check, for `recheck`: no link leads to it.
     *
     * @param {SourceFile} source
     * @param {string} url Site-relative URL of its page; with a fragment when the text is a section of it.
     * @param {CheckedText} rendered The links and ids of its text; null when the page is not built.
     * @param {{ unlisted?: boolean }} [options] `unlisted`: the text is checked, but no link to its file leads to the page.
     */
    add(source, url, rendered, { unlisted = false } = {}) {
      if (!unlisted) open();
      sources.push({ post: source, url, rendered, unlisted });
    },
    /** How many pages each file is a source of. @returns {Map<string, number>} By absolute path. */
    pagesOfFiles() {
      /** @type {Map<string, number>} */
      const counts = new Map();
      for (const { post, unlisted } of sources) {
        if (!unlisted) counts.set(resolve(post.file), (counts.get(resolve(post.file)) ?? 0) + 1);
      }
      return counts;
    },
    /**
     * The links of one text that lead to a registered source or project, as
     * the check will resolve them, for a text that needs its HTML before the
     * check. It reports nothing and registers nothing.
     *
     * @param {SourceFile} source
     * @param {NonNullable<CheckedText>} rendered
     * @returns {ReadonlyMap<string, string> | undefined}
     */
    resolve(source, rendered) {
      const others = sources.map((entry) => ({ ...entry, rendered: entry.rendered && { links: [], ids: [] } }));
      const posts = [...others, { post: source, url: '', rendered, unlisted: true }];
      return checkSourceLinks({ posts, rootDir, contentDir, projects, anchors: false }).rewrites.get(source);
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
      result = run();
      return fresh(result.issues);
    },
    /**
     * Checks again, after texts have joined or changed since `check`.
     *
     * @returns {import('../report.js').ReportIssue[]} The findings that `check` did not return.
     */
    recheck() {
      checked();
      result = run();
      return fresh(result.issues);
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
     * `rewrite` for a source that is known by its file and the address of its page.
     *
     * @param {string} file Absolute path.
     * @param {string} url
     * @param {string} html
     * @returns {string}
     */
    rewriteFile(file, url, html) {
      const { rewrites } = checked();
      byPage ??= new Map(sources.filter((entry) => !entry.unlisted).map((entry) => [`${resolve(entry.post.file)}\n${splitSection(entry.url).page}`, entry.post]));
      const source = byPage.get(`${resolve(file)}\n${url}`);
      if (!source) throw new Error(`no source of ${url} is registered for ${file}`);
      return applyLinkRewrites(html, rewrites.get(source));
    },
    /**
     * Checks the links that start with `/`, once every page is written.
     *
     * @param {(path: string) => boolean} urlExists
     */
    verifyOutput: (urlExists) => fresh(checked().verifyOutput(urlExists)),
  };
}
