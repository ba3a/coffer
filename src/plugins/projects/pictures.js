/**
 * The pictures and files of a project in the phase `prepare` (specs/plugins.md, section 14.2): the card, the pictures of
 * the kind's fields and the files that are published beside the page as they are.
 */

import { copyFileSync, mkdirSync } from 'node:fs';
import { dirname, extname, join, relative } from 'node:path';

import { ANIMATED_POSTER, BuildError, ImageError, assertMediaFileSize, imageFileUrl, posix, stillStandIn } from '../api.js';

/**
 * What the projects need of the build while the documentation code is still there: the core services of the site,
 * given by the service `projects-build`. It goes with that service in the step that moves the documentation.
 *
 * @typedef {object} ProjectsCore
 * @property {ReturnType<typeof import('../../images/pipeline.js').createImagePipeline>} images
 * @property {ReturnType<typeof import('../../core/page-images.js').createPageImages>} pageImages
 * @property {ReturnType<typeof import('../../core/text-media.js').createTextMedia>} textMedia
 * @property {import('../../report.js').Report} report
 * @property {string[]} warnings
 * @property {ReturnType<typeof import('../../core/links.js').createSourceLinks>} links
 * @property {ReturnType<typeof import('../../core/page-helpers.js').createPageHelpers>['carouselLabels']} carouselLabels
 * @property {ReturnType<typeof import('../../core/findings.js').createFindings>['reportVideoWarnings']} reportVideoWarnings
 * @property {ReturnType<typeof import('../../core/findings.js').createFindings>['reportTypographyWarnings']} reportTypographyWarnings
 * @property {ReturnType<typeof import('../../core/page-helpers.js').createPageHelpers>['withVideos']} withVideos
 * @property {ReturnType<typeof import('../../core/page-helpers.js').createPageHelpers>['onPage']} onPage
 * @property {ReturnType<typeof import('../../core/manifest.js').createBuildInfoCollector>} buildInfo
 */

/**
 * @typedef {object} ProjectsEnv
 * @property {ProjectsCore} core The core services (`ProjectsBuild.core`).
 * @property {any} site The core settings of the site.
 * @property {string} configDir
 * @property {string} outDir
 */

/** @typedef {import('../../core/text-media.js').PageImages} PageImages */
/** @typedef {import('./projects.js').Project} Project */

/**
 * A card picture, ready for a template's `<picture>`.
 *
 * @typedef {object} ProjectPicture
 * @property {string} src
 * @property {number} width
 * @property {number} height
 * @property {{ url: string, width: number }[]} srcset
 * @property {string} stillSrc Address that stands for the picture where it must not move: `og:image` and the poster of a trailer.
 * @property {string} [still] For an animation, the address of the still of its first frame, which the `<picture>` shows to visitors who ask for reduced motion; left out for a still image.
 * @property {string} alt
 */

/**
 * What a media field of a project publishes: a picture, a local video or an
 * embedded one for a `trailer`, or a font file.
 *
 * @typedef {(ProjectPicture & { type: 'image' }) | { type: 'video', url: string, mime: string } | { type: 'embed', provider: string, url: string } | { type: 'font', url: string, format: string }} ProjectMedium
 */

/**
 * A file of a project that is published as it is, as the manifest lists it.
 *
 * @typedef {object} ProjectFile
 * @property {string} field The field of `project.yaml` that names it.
 * @property {string} source Path relative to the configuration file.
 * @property {string} url
 * @property {string} file
 */

/**
 * @param {ProjectsEnv} env
 */
export function createPictures(env) {
  const { core, site, configDir, outDir } = env;

  /**
   * Makes one picture of a project (its card, logo or key art) through the
   * image pipeline, under the policy of the project's page.
   *
   * @param {Project} project
   * @param {string} field The field that names the picture; used in messages.
   * @param {string} file Absolute path of the picture.
   * @param {string} alt
   * @param {string} url Site-relative URL of the project's page.
   * @param {PageImages} page
   * @param {'card' | 'press-kit'} [use] What the manifest says the picture is used for (default `card`).
   * @param {string} [shown] How the picture is named in messages and in the page's image overrides when it is not in the project folder: `repo:` and its path in the docs source.
   * @returns {Promise<ProjectPicture | null>} Null when the picture cannot be made; the problem is reported.
   */
  const makeProjectPicture = async (project, field, file, alt, url, page, use = 'card', shown = posix(relative(project.dir, file))) => {
    try {
      const policy = page.policyFor(shown);
      // A picture of the page template cannot be a video with controls.
      const processed = await core.images.process(
        file,
        { location: policy.location.value, camera: policy.camera.value },
        { notConvertible: use === 'press-kit' ? 'it is a thumbnail of the press kit' : `it is the ${field} picture of the project` },
      );
      // Only a local trailer shows its poster; beside an embedded one the field is ignored.
      const trailer = /** @type {{ type?: string } | null | undefined} */ (project.fields.trailer);
      if (field === 'trailerPoster' && trailer?.type === 'file' && processed.animation) {
        core.report.addError({ site: site.id, file: posix(relative(configDir, project.file)), message: `${field}: image '${shown}' ${ANIMATED_POSTER}` });
        return null;
      }
      const standIn = core.pageImages.publishImage(processed, url, use, page, policy);
      return {
        src: imageFileUrl(processed, standIn),
        width: standIn.width,
        height: standIn.height,
        srcset: processed.variants.map((/** @type {any} */ entry) => ({ url: imageFileUrl(processed, entry), width: entry.width })),
        stillSrc: stillStandIn(processed).src,
        ...(processed.still && { still: imageFileUrl(processed, processed.still) }),
        alt,
      };
    } catch (error) {
      if (!(error instanceof ImageError)) throw error;
      core.report.addError({
        site: site.id,
        file: posix(relative(configDir, project.file)),
        message: `${field}: image '${shown}': ${error.message}`,
      });
      return null;
    }
  };

  /**
   * Publishes a file of a project (a trailer video, a font) beside the
   * project's page under a fixed name made from the field name and the
   * extension, so nothing the author typed becomes part of a path. A font is
   * copied unchanged; a trailer is published like every local video of the
   * page, under the page's location policy.
   *
   * @param {Project} project
   * @param {string} url Site-relative URL of the project's page.
   * @param {string} field
   * @param {string} file Path of the file relative to the project folder, with `/`.
   * @param {ProjectFile[]} files Receives the manifest entry.
   * @param {PageImages | null} [videoPage] For a trailer video, which gets the checks, the location policy and the name registry of every local video of the page: the page that decides its policy. Null for any other file.
   * @returns {string} Site-relative address of the published file.
   */
  const publishProjectFile = (project, url, field, file, files, videoPage = null) => {
    const name = field.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`) + extname(file).toLowerCase();
    const address = `${url}${name}`;
    const source = join(project.dir, ...file.split('/'));
    if (videoPage !== null) {
      const shownSource = posix(relative(configDir, source));
      const published = core.textMedia.publishVideo({ file: source, pageUrl: url, name, shown: `${shownSource} (${field})`, page: videoPage, reference: file });
      if ('error' in published) throw new BuildError(`${shownSource}: ${published.error}`);
      files.push({ field, source: shownSource, url: address, file: address.slice(1) });
      return address;
    }
    const target = join(outDir, ...address.split('/').filter(Boolean));
    assertMediaFileSize({ file: source, limit: site.maxMediaFileBytes, name: `${posix(relative(configDir, source))}: the project file for ${field} (published as ${address})` });
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(source, target);
    files.push({ field, source: posix(relative(configDir, source)), url: address, file: address.slice(1) });
    return address;
  };

  return { makeProjectPicture, publishProjectFile };
}
