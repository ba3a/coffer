/**
 * The phase `discover` of the CV (specs/plugins.md, section 14.3): reads
 * `cv.yaml`, so that an invalid file fails the build before anything is
 * written, and makes the file the source of the CV page that links lead to.
 */

import { relative, sep } from 'node:path';

import { RESERVED_OUTPUT_NAMES, absoluteUrl } from '../api.js';
import { loadCv } from './cv.js';
import { cvFileStem } from './format.js';
import { keepState } from './state.js';

/**
 * The claim of the index of the projects, as the build makes it for the plugin "coffer-build". The index of a blog
 * at the root is not here: it is `/`, and its other pages (`/page/2/`) share a file like any other page.
 */
const PROJECTS_INDEX = 'coffer-build:project-index';

/**
 * What the build reports when another page is written to the file of the CV page.
 *
 * @param {import('../../core/urls.js').FileCollision} collision
 */
const inFile = ({ url, file, others }) =>
  `the CV page ${url} is written to ${file}, which ${others.join(' and ')} also use${others.length > 1 ? '' : 's'}; set "urls.cv" or rename the other page`;

/** @param {any} ctx */
export function discover(ctx) {
  const cv = loadCv(ctx.paths.contentDir);
  // The trigger saw the file; it is gone only when something removed it since.
  if (cv === null) return;
  const url = `/${ctx.site.urls.cv}/`;
  const stem = cvFileStem(cv.basics.name);
  const shown = relative(ctx.paths.configDir, cv.file).split(sep).join('/');
  const downloads = cv.downloads.map((format) => ({ format, url: `${url}${stem}.${format}`, file: `${ctx.site.urls.cv}/${stem}.${format}` }));
  keepState(ctx, { cv, url, shown, canonical: absoluteUrl(ctx.site.baseUrl, url), downloads });

  // A reserved name, or the address of a blog or of the projects, is wrong for the CV page alone. Any other page
  // that holds the address is written to the file of the CV page, as the build has always said.
  const reserved = RESERVED_OUTPUT_NAMES.includes(ctx.site.urls.cv.split('/')[0]);
  const file = `${ctx.site.urls.cv}/index.html`;
  /** @param {import('../../core/urls.js').OtherClaim} other @param {string} address */
  const inClaim = (other, address) => {
    const where = reserved ? 'a name the build writes itself' : other.prefix || other.type === PROJECTS_INDEX ? 'the address of a blog or of the projects' : undefined;
    if (where !== undefined) return `{source}: the CV page {url} is at ${where}; set "urls.cv" of the site "${ctx.site.id}"`;
    return other.type === undefined ? undefined : inFile({ url: address, file, others: [`${other.type} ${address}`] });
  };
  ctx.urls.claim(url, { source: shown, type: 'cv', inClaim, inFile });
  for (const download of downloads) ctx.urls.claim(download.url, { source: shown, type: 'cv-download' });
  // Every text of the page is rendered in "prepare", so its anchors are judged with the link check.
  ctx.links.target(cv.file, url, { complete: true });
}
