/**
 * The images of the pages of a site: the metadata policy of each page source,
 * publishing, the manifest records and what the build reports about them.
 */

import { relative } from 'node:path';

import { imageFileUrl, pickVariant } from '../images/pipeline.js';
import { PolicyError, createPolicyResolver, findImageOverride } from '../images/policy.js';
import { describeSize } from '../media-limit.js';
import { posix } from './output.js';

/** @typedef {import('../build.js').ManifestImage} ManifestImage */
/** @typedef {import('../build.js').ManifestImageOutput} ManifestImageOutput */
/** @typedef {import('./text-media.js').PageImages} PageImages */
/** @typedef {import('../plugins/blogs/posts.js').Post} Post */

/**
 * The image service of one site.
 *
 * @param {object} options
 * @param {import('../config.js').SiteConfig} options.site
 * @param {string} options.configDir Messages and the manifest name files relative to it.
 * @param {string} options.outDir
 * @param {Pick<ReturnType<typeof import('../images/pipeline.js').createImagePipeline>, 'publish' | 'publishDownload'>} options.images
 * @param {{ addError: (issue: string | import('../report.js').ReportIssue) => void }} options.report
 * @param {string[]} options.warnings The build warnings, which the service adds to.
 */
export function createPageImages({ site, configDir, outDir, images, report, warnings }) {
  /** @type {ManifestImage[]} */
  const records = [];
  /** @type {Set<string>} */
  const recorded = new Set();
  /** Originals already warned about for damaged Exif data: one warning for each, however often it is used. */
  const warnedDamagedExif = new Set();
  /** Each use of an animation over `images.animationToVideoBytes`, for the report. @type {import('../report.js').LargeAnimation[]} */
  const animations = [];
  /**
   * The page sources of the site: by absolute path of the Markdown file, or by
   * a key of their own for the texts of a repository.
   *
   * @type {Map<string, PageImages>}
   */
  const pages = new Map();

  /**
   * The stand-in for a policy that cannot be resolved because of a mistake that
   * has been reported: nothing is published.
   *
   * @type {import('../images/policy.js').ImagePolicy}
   */
  const strictestPolicy = {
    location: { value: 'strip', source: { level: 'site', origin: null } },
    camera: { value: 'strip', source: { level: 'site', origin: null } },
  };

  /**
   * Adds the errors of a policy problem to the report. Each message starts with
   * the file and names the setting.
   *
   * @param {PolicyError} error
   */
  const reportPolicyError = (error) => {
    for (const message of error.errors) report.addError({ site: site.id, message });
  };

  /**
   * Creates the function that resolves the metadata policy of the images of a
   * blog, from the site settings and the blog's `tags.yaml`. A wrong value is
   * reported once; the images of the blog are then published without any
   * metadata so that the other problems of the build are still found.
   *
   * @param {ReadonlyMap<string, import('../plugins/blogs/tags.js').TagMeta>} tags
   * @param {string | null} tagsFile Absolute path of `tags.yaml`, or null when the blog has none.
   * @returns {((post: import('../images/policy.js').PolicyPost, image?: string) => import('../images/policy.js').ImagePolicy) | null} Null when the settings are wrong.
   */
  const createResolver = (tags, tagsFile) => {
    try {
      return createPolicyResolver({
        site: site.location,
        tags,
        tagsFile: tagsFile === null ? 'tags.yaml' : posix(relative(configDir, tagsFile)),
      });
    } catch (error) {
      if (!(error instanceof PolicyError)) throw error;
      reportPolicyError(error);
      return null;
    }
  };

  /**
   * Prepares the policy of the images of one page source.
   *
   * @param {string} sourceFile Absolute path of the Markdown file.
   * @param {Post | null} post The post, or null for a page that has no front matter for the policy (the home page).
   * @param {ReturnType<typeof createResolver>} resolver
   * @returns {PageImages}
   */
  const pageImagesOf = (sourceFile, post, resolver) => {
    const shown = posix(relative(configDir, sourceFile));
    /** @type {import('../images/policy.js').PolicyPost} */
    const policyPost = {
      file: shown,
      tags: post?.tags ?? [],
      location: post?.location ?? null,
      camera: post?.camera ?? null,
      images: post?.images ?? new Map(),
    };
    let usable = resolver !== null;
    if (resolver !== null) {
      // Everything the post says about the policy is checked now, whether or
      // not an image uses it, so that a typo in the front matter fails the build.
      try {
        resolver(policyPost);
      } catch (error) {
        if (!(error instanceof PolicyError)) throw error;
        reportPolicyError(error);
        usable = false;
      }
    }
    /** @type {Set<string>} */
    const used = new Set();
    return {
      shown,
      overrides: policyPost.images,
      used,
      exact: new Set(),
      exactVideos: new Set(),
      tracks: 0,
      policyFor: (reference) => {
        const found = findImageOverride(policyPost.images, reference);
        if (found !== null) used.add(found.key);
        return usable && resolver !== null ? resolver(policyPost, reference) : strictestPolicy;
      },
    };
  };

  /**
   * Lists a page source, so that the exact-location summary covers it.
   *
   * @param {string} key
   * @param {PageImages} page
   */
  const register = (key, page) => {
    pages.set(key, page);
  };

  /** @param {string} key */
  const get = (key) => pages.get(key);

  /**
   * Warns about entries of a page's `images:` map that no image of the page uses.
   *
   * @param {PageImages} page
   */
  const warnUnusedImageEntries = (page) => {
    for (const key of page.overrides.keys()) {
      if (!page.used.has(key)) {
        warnings.push(`${page.shown}: images: "${key}" matches no image of the post`);
      }
    }
  };

  /**
   * Publishes a processed image and lists it in the manifest.
   *
   * @param {import('../images/pipeline.js').ProcessedImage} processed
   * @param {string} pageUrl Site-relative URL of the page that uses the image.
   * @param {'body' | 'cover' | 'card' | 'press-kit'} use
   * @param {PageImages} page The page source that uses the image.
   * @param {import('../images/policy.js').ImagePolicy} policy The decision the image was processed under.
   * @returns {import('../images/pipeline.js').ImageFile} The variant that stands in for the picture where no `srcset` is understood.
   */
  const publishImage = (processed, pageUrl, use, page, policy) => {
    images.publish(processed, outDir);
    if (processed.gps?.precision === 'exact') page.exact.add(processed.source);
    const id = `${processed.source}\n${pageUrl}\n${use}\n${processed.key}`;
    if (!recorded.has(id)) {
      recorded.add(id);
      /**
       * @param {import('../images/pipeline.js').ImageFile} entry
       * @param {ManifestImageOutput['role']} role
       * @param {string} type
       * @returns {ManifestImageOutput}
       */
      const output = (entry, role, type) => {
        const url = imageFileUrl(processed, entry);
        return { role, url, file: url.slice(1), type: entry.file.endsWith('.webm') ? 'video/webm' : type, width: entry.width, height: entry.height };
      };
      const source = posix(relative(configDir, processed.source));
      if (processed.damagedExif && !warnedDamagedExif.has(processed.source)) {
        warnedDamagedExif.add(processed.source);
        warnings.push(
          `${page.shown}: the picture "${source}" has damaged Exif data that cannot be read, so no position or camera field is published for it`,
        );
      }
      const conversion = processed.conversion;
      if (conversion) {
        const video = conversion.reason === null;
        animations.push({ site: site.id, file: page.shown, source, bytes: conversion.bytes, threshold: conversion.threshold, video, reason: conversion.reason });
        if (!video) {
          warnings.push(
            `${page.shown}: the animation "${source}" stays an animated WebP of ${describeSize(conversion.bytes)}, over images.animationToVideoBytes (${describeSize(conversion.threshold)}), because ${conversion.reason}`,
          );
        }
      }
      records.push({
        source,
        post: pageUrl,
        use,
        sha256: processed.sha256,
        width: processed.width,
        height: processed.height,
        frames: processed.animation?.frames ?? 1,
        durationMs: processed.animation?.durationMs ?? 0,
        policy: { location: policy.location, camera: policy.camera },
        gps: processed.gps,
        camera: processed.camera,
        outputs: [
          ...processed.variants.map((entry) => output(entry, 'variant', 'image/webp')),
          output(processed.viewer, 'viewer', processed.viewer.file.endsWith('.webp') ? 'image/webp' : 'image/jpeg'),
          ...(processed.still ? [output(processed.still, 'still', 'image/webp')] : []),
        ],
        ...(conversion && { conversion: { video: conversion.reason === null, bytes: conversion.bytes, threshold: conversion.threshold, reason: conversion.reason } }),
      });
    }
    return pickVariant(processed.variants);
  };

  /**
   * Publishes a picture that a page offers for download.
   *
   * @param {import('../images/pipeline.js').DownloadImage} download
   * @param {string} address Site-relative address of the file.
   * @param {PageImages} page The page source that offers it.
   */
  const publishDownload = (download, address, page) => {
    images.publishDownload(download, outDir, address);
    if (download.gps?.precision === 'exact') page.exact.add(download.source);
  };

  /** The images of the manifest, by page, source and use. */
  const manifestImages = () =>
    [...records].sort(
      (a, b) =>
        (a.post < b.post ? -1 : a.post > b.post ? 1 : 0) ||
        (a.source < b.source ? -1 : a.source > b.source ? 1 : 0) ||
        (a.use < b.use ? -1 : a.use > b.use ? 1 : 0),
    );

  /**
   * The page sources whose published images, videos or GPX tracks carry exact
   * positions, by file.
   *
   * @returns {import('../report.js').ExactLocation[]}
   */
  const exactLocations = () =>
    [...pages.values()]
      .filter((page) => page.exact.size > 0 || page.exactVideos.size > 0 || page.tracks > 0)
      .map((page) => ({
        site: site.id,
        file: page.shown,
        images: page.exact.size,
        ...(page.exactVideos.size > 0 ? { videos: page.exactVideos.size } : {}),
        ...(page.tracks > 0 ? { tracks: page.tracks } : {}),
      }))
      .sort((a, b) => (a.file < b.file ? -1 : a.file > b.file ? 1 : 0));

  const largeAnimations = () => [...animations];

  return {
    createResolver,
    pageImagesOf,
    register,
    get,
    warnUnusedImageEntries,
    publishImage,
    publishDownload,
    manifestImages,
    exactLocations,
    largeAnimations,
  };
}
