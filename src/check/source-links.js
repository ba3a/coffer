import { statSync } from 'node:fs';
import { dirname, isAbsolute, join, posix, relative, resolve, sep } from 'node:path';

import { mapHtmlUrls } from '../html-urls.js';

/**
 * @typedef {import('../plugins/blogs/posts.js').Post} Post
 * @typedef {import('../markdown/render.js').FoundLink} FoundLink
 * @typedef {import('../report.js').ReportIssue} ReportIssue
 */

/**
 * The parts of a page source that the link check uses. A blog post is one;
 * so is the page of a project (`index.md` in the project's folder).
 *
 * @typedef {Pick<Post, 'slug' | 'kind' | 'file' | 'dir' | 'draft'>} SourceFile
 */

/**
 * A page source as the link check sees it: a post, or the page of a project.
 *
 * @typedef {object} SourcePost
 * @property {SourceFile} post
 * @property {string} url Site-relative canonical URL of the post, ending in a slash. A post whose text is a section of a page has the id of the section after a `#`.
 * @property {{ links: FoundLink[], ids: string[], pending?: boolean } | null} rendered What the Markdown renderer found in the text, or null when the post is not part of this build (a draft, or a post dated in the future, in a normal build). `pending`: more ids may join, so no anchor of the page is judged yet.
 * @property {boolean} [unlisted] The links of the text are checked, but no link to its file or address leads to it.
 */

/**
 * @typedef {object} SourceLinkOptions
 * @property {SourcePost[]} posts Every post of the site, built or not; the unbuilt ones let a link to them be explained.
 * @property {string} rootDir Directory that file names in the findings are relative to (the one holding the configuration file).
 * @property {string} contentDir Absolute path of the content directory; relative links and images must stay inside it.
 * @property {boolean} [anchors] False to resolve links before every anchor is known (default true).
 * @property {ReadonlySet<string> | ReadonlyMap<string, string>} projects The registered projects: their slugs, or a map from slug to the site-relative URL of the project's page. With the URLs, a `project:slug` link is rewritten to the page.
 */

/**
 * Outcome of {@link checkSourceLinks}.
 *
 * @typedef {object} SourceLinkResult
 * @property {ReportIssue[]} issues Findings so far: every broken relative link, anchor, image and project reference.
 * @property {Map<SourceFile, Map<string, string>>} rewrites For each source, the links to other posts as written, mapped to the canonical URL of the target (anchor and query kept). Apply them with {@link applyLinkRewrites}.
 * @property {(urlExists: (path: string) => boolean) => ReportIssue[]} verifyOutput Checks the links that start with `/` once the site's pages exist. `urlExists` receives a decoded site path such as `/journal/x/` or `/assets/site.css` and tells whether the output serves it. Returns the findings.
 */

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;

/** The slug of a `project:slug` reference is the text after the scheme, up to a query or an anchor. */
export const PROJECT_SCHEME = 'project';

/** Anchor that browsers accept for the top of any page. */
const TOP_ANCHOR = 'top';

/**
 * @param {string} text
 * @returns {string} The text with percent escapes decoded; unchanged when it holds a broken escape.
 */
function decode(text) {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * @param {string} file
 * @returns {boolean}
 */
function isFile(file) {
  try {
    return statSync(file).isFile();
  } catch {
    return false;
  }
}

/**
 * Whether `target` is `root` or lies below it.
 *
 * @param {string} root
 * @param {string} target
 * @returns {boolean}
 */
function isInside(root, target) {
  const path = relative(root, target);
  return path === '' || (path !== '..' && !path.startsWith(`..${sep}`) && !isAbsolute(path));
}

/**
 * The address of a source, whose text can be a section of a page.
 *
 * @param {string} url
 * @returns {{ page: string, section: string }} `section` is an id, empty for a source that has the page.
 */
export function splitSection(url) {
  const at = url.indexOf('#');
  return at < 0 ? { page: url, section: '' } : { page: url.slice(0, at), section: url.slice(at + 1) };
}

/**
 * Where a link to a source leads: to its section, unless the link names another
 * id of the page.
 *
 * @param {string} url The address of the source.
 * @param {string} suffix The query and the anchor of the link, as written.
 * @param {string} fragment The anchor alone.
 */
function addressOf(url, suffix, fragment) {
  const { page, section } = splitSection(url);
  return section === '' || fragment !== '' ? `${page}${suffix}` : `${page}${suffix.replace('#', '')}#${section}`;
}

/**
 * Resolves a `project:slug` reference, which every text of the site may use.
 *
 * @param {string} raw The address as written, with the `project:` scheme.
 * @param {ReadonlySet<string> | ReadonlyMap<string, string>} projects The registered projects, as in {@link SourceLinkOptions}.
 * @returns {{ url: string | null } | { error: string }} The page the reference leads to, with the query and anchor kept (null when `projects` has no addresses); or the finding.
 */
export function resolveProjectReference(raw, projects) {
  const reference = raw.slice(raw.indexOf(':') + 1);
  const slug = decode(reference.split(/[?#]/, 1)[0]);
  if (!projects.has(slug)) {
    const known = [...(projects instanceof Map ? projects.keys() : projects)].sort();
    const hint = known.length === 0 ? 'the site has no projects' : `registered: ${known.join(', ')}`;
    return { error: `unknown project '${slug}' in '${decode(raw)}' (${hint})` };
  }
  const url = projects instanceof Map ? projects.get(slug) : undefined;
  return { url: url === undefined ? null : `${url}${reference.slice(reference.search(/[?#]|$/))}` };
}

/**
 * Why a post that exists is not part of the build.
 *
 * @param {SourceFile} post
 * @returns {string}
 */
function unbuiltReason(post) {
  return post.draft ? 'the post is a draft' : 'the post is not published yet';
}

/**
 * Resolves every Markdown link and image of the posts of a site, for what can
 * be decided from the sources alone:
 *
 * - a relative link to another post's folder or file (`../other/`,
 *   `../other/index.md`, `../other.md`) must name a post that is part of the
 *   build, and is rewritten to the post's canonical URL;
 * - `#anchor` and `../other/#anchor` must name an id in the post it points at;
 * - a relative image must be a file inside the content directory;
 * - a `project:slug` reference must name a registered project;
 * - a link that starts with `/` is collected, to be checked by `verifyOutput`
 *   once the site's pages exist;
 * - other links (`https:`, `mailto:` and so on) are not checked here.
 *
 * Nothing is thrown: findings are returned, each located in its file by line
 * and column.
 *
 * @param {SourceLinkOptions} options
 * @returns {SourceLinkResult}
 */
export function checkSourceLinks({ posts, rootDir, contentDir, projects, anchors = true }) {
  /** @type {Map<string, SourcePost>} */
  const byPath = new Map();
  /** @type {Map<string, SourcePost>} */
  const byUrl = new Map();
  for (const entry of posts) {
    const { post } = entry;
    if (entry.unlisted) continue;
    byPath.set(resolve(post.file), entry);
    // A folder post is addressed by its folder; a single-file post by the name it would have as a folder.
    byPath.set(post.kind === 'folder' ? resolve(post.dir) : resolve(post.dir, post.slug), entry);
    const { page, section } = splitSection(entry.url);
    // A section speaks for its page only when it is built and no source has the page itself.
    if (section === '' || (entry.rendered !== null && !byUrl.has(page))) byUrl.set(page, entry);
  }

  /** @param {string} file */
  const shown = (file) => relative(rootDir, file).split(sep).join('/');

  /** @type {ReportIssue[]} */
  const issues = [];
  /** @type {Map<SourceFile, Map<string, string>>} */
  const rewrites = new Map();
  /** @type {{ entry: SourcePost, link: FoundLink, path: string, fragment: string, display: string }[]} */
  const deferred = [];

  /**
   * @param {SourcePost} entry
   * @param {FoundLink} link
   * @param {string} message
   * @returns {ReportIssue}
   */
  const issue = (entry, link, message) => ({
    file: shown(entry.post.file),
    line: link.line,
    column: link.column,
    message,
  });

  /**
   * Checks the anchor of a link to a post that is part of the build.
   *
   * @param {SourcePost} target
   * @param {string} fragment
   * @returns {boolean}
   */
  const hasAnchor = (target, fragment) =>
    !anchors || fragment === '' || fragment === TOP_ANCHOR || target.rendered?.pending === true || (target.rendered?.ids.includes(fragment) ?? false);

  /**
   * @param {SourcePost} entry
   * @param {FoundLink} link
   */
  const check = (entry, link) => {
    const raw = link.url;
    if (raw === '') return;
    const display = decode(raw);
    const isImage = link.kind === 'image';
    const scheme = SCHEME_RE.exec(raw);

    if (scheme) {
      if (scheme[1].toLowerCase() !== PROJECT_SCHEME) return;
      const found = resolveProjectReference(raw, projects);
      if ('error' in found) issues.push(issue(entry, link, found.error));
      else if (found.url !== null && link.kind === 'link') {
        let map = rewrites.get(entry.post);
        if (!map) rewrites.set(entry.post, (map = new Map()));
        map.set(raw, found.url);
      }
      return;
    }
    if (raw.startsWith('//')) return;

    const cut = raw.search(/[?#]/);
    const rawPath = cut < 0 ? raw : raw.slice(0, cut);
    const suffix = cut < 0 ? '' : raw.slice(cut);
    const hashAt = suffix.indexOf('#');
    const fragment = hashAt < 0 ? '' : decode(suffix.slice(hashAt + 1));
    const path = decode(rawPath);

    if (path.startsWith('/')) {
      deferred.push({ entry, link, path, fragment, display });
      return;
    }

    if (path === '') {
      if (isImage) {
        issues.push(issue(entry, link, `missing image '${display}'`));
      } else if (!hasAnchor(entry, fragment)) {
        issues.push(issue(entry, link, `broken link '${display}' (this post has no heading or id '${fragment}')`));
      }
      return;
    }

    const target = resolve(dirname(entry.post.file), path);
    if (isImage) {
      if (!isInside(contentDir, target)) {
        issues.push(issue(entry, link, `missing image '${display}' (outside the content directory)`));
      } else if (!isFile(target)) {
        issues.push(issue(entry, link, `missing image '${display}'`));
      }
      return;
    }

    const hit = byPath.get(target);
    if (hit) {
      if (hit.rendered === null) {
        issues.push(issue(entry, link, `broken link '${display}' (${unbuiltReason(hit.post)})`));
      } else if (!hasAnchor(hit, fragment)) {
        issues.push(
          issue(entry, link, `broken link '${display}' (the target post has no heading or id '${fragment}')`),
        );
      } else {
        let map = rewrites.get(entry.post);
        if (!map) rewrites.set(entry.post, (map = new Map()));
        map.set(raw, addressOf(hit.url, suffix, fragment));
      }
      return;
    }
    if (!isInside(contentDir, target)) {
      issues.push(issue(entry, link, `broken link '${display}' (outside the content directory)`));
    } else if (isFile(target)) {
      // A file beside the post, such as a download, is not checked further. A Markdown file is
      // text meant to become a page, so a link to one that is not a post cannot work.
      if (/\.(md|markdown)$/i.test(target)) {
        issues.push(issue(entry, link, `broken link '${display}' (this Markdown file is not a post)`));
      }
    } else {
      issues.push(issue(entry, link, `broken link '${display}'`));
    }
  };

  for (const entry of posts) {
    if (entry.rendered === null) continue;
    for (const link of entry.rendered.links) check(entry, link);
  }

  return {
    issues,
    rewrites,
    verifyOutput(urlExists) {
      /** @type {ReportIssue[]} */
      const found = [];
      for (const { entry, link, path, fragment, display } of deferred) {
        const isImage = link.kind === 'image';
        const normalized = posix.normalize(path);
        const hit = byUrl.get(normalized.endsWith('/') ? normalized : `${normalized}/`);
        if (hit && !isImage) {
          if (hit.rendered === null) {
            found.push(issue(entry, link, `broken link '${display}' (${unbuiltReason(hit.post)})`));
          } else if (!hasAnchor(hit, fragment)) {
            found.push(
              issue(entry, link, `broken link '${display}' (the target post has no heading or id '${fragment}')`),
            );
          }
        } else if (!urlExists(normalized)) {
          found.push(issue(entry, link, isImage ? `missing image '${display}'` : `broken link '${display}'`));
        }
      }
      return found;
    },
  };
}

/**
 * Replaces the `href` of every link in rendered HTML whose value, as written,
 * is a key of `rewrites`.
 *
 * @param {string} html
 * @param {ReadonlyMap<string, string> | undefined} rewrites As returned for a post by {@link checkSourceLinks}.
 * @returns {string}
 */
export function applyLinkRewrites(html, rewrites) {
  if (rewrites === undefined || rewrites.size === 0) return html;
  return mapHtmlUrls(html, (url, site) =>
    site.tag === 'a' && site.attribute === 'href' ? (rewrites.get(url) ?? url) : url,
  );
}
