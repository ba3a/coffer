/**
 * The press kit of a game in the phase `prepare` (specs/plugins.md, section 14.2): its descriptions are rendered, every
 * logo and screenshot gets a thumbnail, and the files to download are published.
 */

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';

import { DOWNLOAD_FORMATS, ImageError, assertMediaFileSize, inspectSvg, posix, withoutMapPlaceholders } from '../api.js';
import { createPictures } from './pictures.js';

/** @typedef {import('./pictures.js').ProjectsEnv} ProjectsEnv */
/** @typedef {import('./pictures.js').PageImages} PageImages */
/** @typedef {import('./projects.js').Project} Project */
/** @typedef {import('../../core/text-media.js').ResolvedVideo} ResolvedVideo */
/** @typedef {import('../../markdown/render.js').RenderResult} RenderedPost */

/** Folder, below a game's page, in which the files of its press kit are published. */
const PRESS_KIT_DIR = 'press-kit';
/** Pseudo-addresses of the descriptions of a press kit for the link check; nothing links to them. */
const PRESS_KIT_DESCRIPTION_URL = '~press-kit-';

/**
 * One logo or screenshot of a press kit as the template shows it: a
 * thumbnail and the facts about the file to download.
 *
 * @typedef {object} PressKitAssetView
 * @property {number} number Place in its list, from 1.
 * @property {string} alt
 * @property {{ src: string, width: number | null, height: number | null, srcset: { url: string, width: number }[], alt: string }} thumbnail For an SVG the thumbnail is the file itself and has no `srcset`.
 * @property {string} url Address of the file to download.
 * @property {string} fileName
 * @property {string} format `PNG`, `JPEG`, `WebP` or `SVG`.
 * @property {number | null} width
 * @property {number | null} height
 * @property {{ value: string, unit: 'kb' | 'mb' }} size
 */

/**
 * A description of a press kit, rendered. The link check sees it as a page
 * of its own, so a broken link in it is reported with the line of `project.yaml`.
 *
 * @typedef {object} PressKitDescription
 * @property {RenderedPost} rendered
 * @property {import('../../check/source-links.js').SourceFile} source
 * @property {string} url Pseudo-address for the link check.
 * @property {string} html The HTML to show; link rewrites are applied to it once the links are checked, then its videos are filled in.
 * @property {ResolvedVideo[]} videos The videos of the description, by index.
 */

/**
 * @typedef {object} PreparedPressKit
 * @property {import('./project-kinds.js').PressKit} kit
 * @property {PressKitDescription | null} shortDescription
 * @property {PressKitDescription | null} longDescription
 * @property {PressKitAssetView[]} logos
 * @property {PressKitAssetView[]} screenshots
 * @property {Record<string, unknown>[]} downloads The files to download, as the manifest lists them.
 */

/**
 * @param {ProjectsEnv} env
 */
export function createPressKits(env) {
  const { core, site, configDir, outDir } = env;
  const { makeProjectPicture } = createPictures(env);

  /**
   * The size of a file in words a person can compare: whole kilobytes, or
   * megabytes with one decimal.
   *
   * @param {number} bytes
   * @returns {{ value: string, unit: 'kb' | 'mb' }}
   */
  const fileSizeOf = (bytes) => {
    /** @type {Intl.NumberFormat} */
    let format;
    try {
      format = new Intl.NumberFormat(site.lang, { maximumFractionDigits: 1 });
    } catch {
      format = new Intl.NumberFormat('en', { maximumFractionDigits: 1 });
    }
    return bytes < 1024 * 1024
      ? { value: format.format(Math.max(1, Math.round(bytes / 1024))), unit: 'kb' }
      : { value: format.format(Math.round((bytes / (1024 * 1024)) * 10) / 10), unit: 'mb' };
  };

  /**
   * Prepares the press kit of a game: renders its descriptions, makes a
   * thumbnail of every logo and screenshot, and publishes the files to
   * download under `{page}/press-kit/{slug}-{logo|screenshot}-{nn}.{ext}`.
   * A picture is re-encoded at the size of the original under the policy of
   * the project's page; an SVG logo, which the schema already checked, is
   * copied as it is.
   *
   * @param {Project} project
   * @param {string} url Site-relative URL of the project's page.
   * @param {import('./project-kinds.js').PressKit} kit
   * @param {PageImages} page
   * @returns {Promise<PreparedPressKit>}
   */
  const preparePressKit = async (project, url, kit, page) => {
    const shown = posix(relative(configDir, project.file));

    /**
     * @param {'shortDescription' | 'longDescription'} name
     * @returns {Promise<PressKitDescription | null>}
     */
    const describe = async (name) => {
      const description = kit[name];
      if (description === null) return null;
      const surface = name === 'shortDescription' ? 'press-kit-short' : 'press-kit-long';
      // A poster is found beside project.yaml, like a picture of the project's page.
      const media = core.textMedia.mediaFor(surface, { lookup: core.textMedia.contentLookup(project.file), pageUrl: url, page });
      const rendered = await core.textMedia.renderText(surface, description.text, media, {
        file: project.file,
        startLine: description.line,
        carousel: core.carouselLabels,
        typography: site.resolvedTypography,
        // The descriptions are on the project's page with its own text, so each gives its videos ids of their own.
        videoIdPrefix: name === 'shortDescription' ? 'press-kit-short-' : 'press-kit-long-',
      });
      core.reportVideoWarnings(shown, rendered);
      core.reportTypographyWarnings(shown, rendered);
      for (const directive of rendered.maps) {
        core.warnings.push(`${shown}:${directive.line ?? description.line}: pressKit.${name}: the ::map directive is only for posts and is left out`);
      }
      return {
        rendered,
        source: {
          slug: `${PRESS_KIT_DESCRIPTION_URL}${name}`,
          kind: 'file',
          file: project.file,
          dir: project.dir,
          draft: false,
        },
        url: `${url}${PRESS_KIT_DESCRIPTION_URL}${name}/`,
        html: withoutMapPlaceholders(rendered.html),
        videos: await media.resolveVideos(rendered.videos),
      };
    };

    /** @type {Record<string, unknown>[]} */
    const downloads = [];
    /**
     * @param {'logos' | 'screenshots'} group
     * @param {'logo' | 'screenshot'} label Part of the published file names.
     * @returns {Promise<PressKitAssetView[]>}
     */
    const assetsOf = async (group, label) => {
      /** @type {PressKitAssetView[]} */
      const views = [];
      for (const [index, asset] of kit[group].entries()) {
        const number = index + 1;
        const stem = `${project.slug}-${label}-${String(number).padStart(2, '0')}`;
        const absolute = join(project.dir, ...asset.file.split('/'));
        const source = posix(relative(configDir, absolute));
        const field = `pressKit.${group}: item ${number}`;

        if (asset.kind === 'svg') {
          const bytes = readFileSync(absolute);
          const svg = inspectSvg(bytes);
          const fileName = `${stem}.svg`;
          const address = `${url}${PRESS_KIT_DIR}/${fileName}`;
          const target = join(outDir, ...address.split('/').filter(Boolean));
          assertMediaFileSize({ file: absolute, limit: site.maxMediaFileBytes, name: `${source}: the SVG logo (published as ${address})`, size: bytes.length });
          mkdirSync(dirname(target), { recursive: true });
          writeFileSync(target, bytes);
          downloads.push({
            field: group,
            source,
            sha256: createHash('sha256').update(bytes).digest('hex'),
            url: address,
            file: address.slice(1),
            fileName,
            type: 'image/svg+xml',
            width: svg.width,
            height: svg.height,
            frames: 1,
            durationMs: 0,
            bytes: bytes.length,
            policy: null,
            gps: null,
            camera: null,
          });
          views.push({
            number,
            alt: asset.alt,
            thumbnail: { src: address, width: svg.width, height: svg.height, srcset: [], alt: asset.alt },
            url: address,
            fileName,
            format: 'SVG',
            width: svg.width,
            height: svg.height,
            size: fileSizeOf(bytes.length),
          });
          continue;
        }

        const thumbnail = await makeProjectPicture(project, field, absolute, asset.alt, url, page, 'press-kit');
        if (thumbnail === null) continue;
        try {
          const policy = page.policyFor(asset.file);
          const download = await core.images.download(absolute, {
            location: policy.location.value,
            camera: policy.camera.value,
          });
          const fileName = `${stem}${download.extension}`;
          const address = `${url}${PRESS_KIT_DIR}/${fileName}`;
          core.pageImages.publishDownload(download, address, page);
          downloads.push({
            field: group,
            source,
            sha256: download.sha256,
            url: address,
            file: address.slice(1),
            fileName,
            type: download.mime,
            width: download.width,
            height: download.height,
            frames: download.frames,
            durationMs: download.durationMs,
            bytes: download.bytes,
            policy: { location: policy.location, camera: policy.camera },
            gps: download.gps,
            camera: download.camera,
          });
          views.push({
            number,
            alt: asset.alt,
            thumbnail,
            url: address,
            fileName,
            format: DOWNLOAD_FORMATS[/** @type {keyof typeof DOWNLOAD_FORMATS} */ (download.format)].label,
            width: download.width,
            height: download.height,
            size: fileSizeOf(download.bytes),
          });
        } catch (error) {
          if (!(error instanceof ImageError)) throw error;
          core.report.addError({ site: site.id, file: shown, message: `${field}: image '${asset.file}': ${error.message}` });
        }
      }
      return views;
    };

    const shortDescription = await describe('shortDescription');
    const longDescription = await describe('longDescription');
    const logos = await assetsOf('logos', 'logo');
    const screenshots = await assetsOf('screenshots', 'screenshot');
    return { kit, shortDescription, longDescription, logos, screenshots, downloads };
  };

  return { preparePressKit };
}
