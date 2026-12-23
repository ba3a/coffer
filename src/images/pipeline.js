import { createHash } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { basename, dirname, extname, join } from 'node:path';
import sharp from 'sharp';

import { encodeAnimatedWebp, readAnimation, readFrameFacts, readWebpInfo } from './animation.js';
import { encodeApng, isApng, readApng, readApngInfo } from './apng.js';
import { gifBlocks, pngExif, rewriteGif, rewritePng, rewriteWebp } from './containers.js';
import { HEIC_DECODER_VERSION, HEIC_EXTENSIONS, decodeHeic, isHeic } from './decode.js';
import {
  DEFAULT_DOWNLOAD_JPEG_QUALITY,
  DEFAULT_IMAGE_WIDTH,
  DEFAULT_JPEG_QUALITY,
  DEFAULT_MAX_ANIMATION_PIXELS,
  DEFAULT_SIZES,
  DEFAULT_VIEWER_MAX_EDGE,
  DEFAULT_WEBP_QUALITY,
  DEFAULT_WIDTHS,
  IMAGE_EXTENSIONS,
  IMAGE_FORMAT_NAMES,
  SHARP_IMAGE_FORMATS,
} from './defaults.js';
import { assertMediaFileSize } from '../media-limit.js';
import { ImageError } from './errors.js';
import { exifFor, publishedPosition, readOriginalMetadata } from './metadata.js';
import { CAMERA_POLICIES, LOCATION_POLICIES } from './policy.js';
import { isWebp, webpExif } from './webp.js';
import { encode as encodeVideo, notConvertible, probe as probeFfmpeg, runFfmpeg } from '../video/ffmpeg.js';

export {
  DEFAULT_DOWNLOAD_JPEG_QUALITY,
  DEFAULT_IMAGE_WIDTH,
  DEFAULT_JPEG_QUALITY,
  DEFAULT_MAX_ANIMATION_PIXELS,
  DEFAULT_SIZES,
  DEFAULT_VIEWER_MAX_EDGE,
  DEFAULT_WEBP_QUALITY,
  DEFAULT_WIDTHS,
  IMAGE_EXTENSIONS,
  ImageError,
};

/** Image formats (as sharp names them) the pipeline accepts, whatever the file is called. */
const ACCEPTED_FORMATS = new Set(SHARP_IMAGE_FORMATS);

/** What to tell a person whose HEIC picture cannot be decoded. */
const CONVERT_HINT = 'convert the file to JPEG or PNG (for example by exporting it from your photo app) and use that instead';

/** Folder of the output (and address prefix) in which processed images are published. */
export const IMAGES_OUT_DIR = 'img';

/** Folder of the cache, below the cache root, that keeps processed images. */
export const IMAGES_CACHE_DIR = 'images';

/** Name of the file in a cache folder that lists what was produced. */
const INFO_FILE_NAME = 'info.json';

/**
 * Changes whenever the processing code changes in a way that alters the
 * files, so that images cached by an older engine are not reused.
 */
const PIPELINE_VERSION = 6;

/** Like {@link PIPELINE_VERSION}, for the full-resolution downloads. */
const DOWNLOAD_VERSION = 5;

/** Name of the file, without its extension, that a download is kept under in the cache. */
const DOWNLOAD_FILE_STEM = 'download';

/**
 * The formats a download can have, with what its file and a person call them.
 *
 * @type {Readonly<Record<DownloadFormat, { mime: string, extension: string, label: string }>>}
 */
export const DOWNLOAD_FORMATS = Object.freeze({
  jpeg: { mime: 'image/jpeg', extension: '.jpg', label: 'JPEG' },
  png: { mime: 'image/png', extension: '.png', label: 'PNG' },
  webp: { mime: 'image/webp', extension: '.webp', label: 'WebP' },
  gif: { mime: 'image/gif', extension: '.gif', label: 'GIF' },
});

/** The metadata policy of an image that is given none: nothing is published. */
const STRICT_POLICY = Object.freeze({ location: 'strip', camera: 'strip' });

// Do not keep files open between operations. The pipeline reads each original a
// few times and the originals change while a preview runs; on Windows an open
// file can neither be replaced nor deleted.
sharp.cache({ files: 0 });

/**
 * One file the pipeline produced.
 *
 * @typedef {object} ImageFile
 * @property {string} file File name inside the image's folder, such as `dovetail-800.webp`.
 * @property {number} width
 * @property {number} height
 * @property {number} bytes
 */

/**
 * An original image with everything made from it. All sizes are of the picture
 * as it is shown, with the EXIF orientation applied.
 *
 * @typedef {object} ProcessedImage
 * @property {string} source Absolute path of the original.
 * @property {string} sha256 Hash of the original.
 * @property {string} key Hash of the original and of the options; names the folder the files are published in.
 * @property {string} name Base name of the files: the name given to `process`, else made from the name of the original.
 * @property {number} width Upright width of the original.
 * @property {number} height Upright height of the original.
 * @property {ImageFile[]} variants The WebP variants, narrowest first. Never wider than the original. An animation has one, at its own width; for an animation converted to video it is the video.
 * @property {ImageFile} viewer The full-size file for the viewer, downloads and press kits: a JPEG, or an animated WebP for an animation; for an animation converted to video it is the video.
 * @property {AnimationFacts} [animation] Absent for a still image.
 * @property {ImageFile} [still] A still WebP of the first frame, `{name}-still.webp`, without metadata. Every animation has one; a still image has none.
 * @property {ImageFile} [video] The VP9 WebM video, `{name}.webm`, that replaces the variant and the viewer file of a large animation. Absent when the image was not converted.
 * @property {VideoConversion} [conversion] Present when the animated WebP variant is larger than `animationToVideoBytes`.
 * @property {MetadataPolicy} policy The metadata policy the files were made under.
 * @property {import('./metadata.js').PublishedPosition | null} gps The position written into the viewer file (exact, or rounded for `coarse`), or null when it carries none. No other file carries a position. Null for an animation converted to video: the video carries no metadata. Its download (see `download`) is not converted and keeps what the policy allows.
 * @property {import('./metadata.js').CameraFields | null} camera The camera fields written into the viewer file, or null when it carries none. Null for an animation converted to video, as for `gps`.
 * @property {boolean} damagedExif True when the original has Exif data that could not be read, so that no position or camera field of it is published. False under `strip` for location and camera: the Exif data is not read then.
 * @property {string} dir Absolute path of the folder in the cache that holds the files.
 * @property {string} url Site-relative address of the folder the files are published in, ending in a slash.
 * @property {boolean} cached True when the files were found in the cache.
 */

/**
 * How an animation plays.
 *
 * @typedef {object} AnimationFacts
 * @property {number} frames Number of frames.
 * @property {number} durationMs Sum of the delays of the frames, in milliseconds.
 * @property {number} loop How many times the animation plays; 0 for ever.
 */

/**
 * What became of an animation whose animated WebP variant is larger than the
 * threshold `animationToVideoBytes`.
 *
 * @typedef {object} VideoConversion
 * @property {number} bytes Size of the animated WebP variant.
 * @property {number} threshold The threshold it is larger than.
 * @property {string | null} reason Why the animation stays an animated WebP; null when it became a video.
 */

/**
 * What a published image keeps of the metadata of its original.
 *
 * @typedef {object} MetadataPolicy
 * @property {'strip' | 'coarse' | 'keep'} location Whether the viewer JPEG has no position, a position rounded to about a kilometre, or the exact position.
 * @property {'strip' | 'keep'} camera Whether the viewer JPEG has the camera's make, model, lens and exposure fields.
 */

/**
 * What a folder of the cache lists in its `info.json`.
 *
 * @typedef {object} CachedInfo
 * @property {number} width
 * @property {number} height
 * @property {ImageFile[]} variants
 * @property {ImageFile} viewer
 * @property {AnimationFacts} [animation]
 * @property {ImageFile} [still]
 * @property {ImageFile} [video]
 * @property {VideoConversion} [conversion]
 * @property {import('./metadata.js').PublishedPosition | null} gps
 * @property {import('./metadata.js').CameraFields | null} camera
 * @property {boolean} [damagedExif] True when the original has Exif data that could not be read.
 */

/** @typedef {'jpeg' | 'png' | 'webp' | 'gif'} DownloadFormat */

/**
 * A full-resolution file made from an original for people to download, such
 * as a screenshot in a press kit: the picture at the pixel size of the
 * original, upright, in the original's own kind of format (see
 * `download` of the pipeline), with the metadata its policy allows and
 * nothing else.
 *
 * @typedef {object} DownloadImage
 * @property {string} source Absolute path of the original.
 * @property {string} sha256 Hash of the original.
 * @property {string} key Hash of the original and of the options.
 * @property {DownloadFormat} format
 * @property {string} mime Media type of the file.
 * @property {string} extension File extension with the dot, lower case: `.jpg`, `.png`, `.webp` or `.gif`.
 * @property {number} width Upright width, the same as the original's.
 * @property {number} height Upright height, the same as the original's.
 * @property {number} frames Number of frames of the file; 1 for a still.
 * @property {number} durationMs Sum of the frame delays of the file in milliseconds; 0 for a still.
 * @property {number} bytes Size of the file.
 * @property {MetadataPolicy} policy The metadata policy the file was made under.
 * @property {import('./metadata.js').PublishedPosition | null} gps The position the file carries, or null when it carries none.
 * @property {import('./metadata.js').CameraFields | null} camera The camera fields the file carries, or null.
 * @property {string} path Absolute path of the file in the cache.
 * @property {boolean} cached True when the file was found in the cache.
 */

/**
 * What a folder of the cache lists about a download.
 *
 * @typedef {object} CachedDownload
 * @property {DownloadFormat} format
 * @property {number} width
 * @property {number} height
 * @property {number} frames
 * @property {number} durationMs
 * @property {number} bytes
 * @property {import('./metadata.js').PublishedPosition | null} gps
 * @property {import('./metadata.js').CameraFields | null} camera
 */

/**
 * How `process` names the files it makes.
 *
 * @typedef {object} ProcessOptions
 * @property {string} [name] Base name of the files, used instead of the one made from the name of the original, such as `youtube-preview`. Lower-case letters and digits separated by single hyphens, at most 60 characters. It is part of the cache key.
 * @property {string} [notConvertible] Why this use of the image cannot show a video, such as `it is inside a link`. A large animation then stays an animated WebP, with this reason.
 */

/** What a name given to `process` must look like: what {@link baseNameOf} makes. */
const NAME_PATTERN = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

/** Longest base name of the files of an image. */
const NAME_MAX_LENGTH = 60;

/**
 * @typedef {object} ImagePipelineOptions
 * @property {string} cacheDir Directory in which processed images are kept by hash (created when needed).
 * @property {readonly number[]} [widths] Widths of the WebP variants (default 480, 800, 1200, 1600, 2400).
 * @property {number} [viewerMaxEdge] Longest edge of the viewer JPEG (default 3200).
 * @property {number} [webpQuality] WebP quality, 1 to 100 (default 80).
 * @property {number} [jpegQuality] JPEG quality, 1 to 100 (default 85).
 * @property {number} [downloadJpegQuality] JPEG quality of the downloads of JPEG and HEIC originals, 1 to 100 (default 95).
 * @property {number} [maxAnimationPixels] Most pixels (width x height x frames) of an animation (default 200000000).
 * @property {number | null} [maxFileBytes] Most bytes of a file that `publish` and `publishDownload` copy; a larger one throws a MediaSizeError (default no limit).
 * @property {number | null} [animationToVideoBytes] An animation whose animated WebP variant is larger than this many bytes becomes a VP9 WebM video when ffmpeg is usable (default null: never).
 * @property {import('../video/ffmpeg.js').FfmpegRunner} [ffmpeg] Runs ffmpeg (default the ffmpeg of the `PATH`).
 * @property {number} [concurrency] Images processed at the same time (default the number of CPU cores, at most 4).
 */

/**
 * @param {unknown} value
 * @param {string} name
 * @param {number} min
 * @param {number} max
 * @param {number} fallback
 * @returns {number}
 */
function integerOption(value, name, min, max, fallback) {
  if (value === undefined) return fallback;
  if (typeof value !== 'number' || !Number.isInteger(value) || value < min || value > max) {
    throw new TypeError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

/**
 * Runs at most `limit` jobs at the same time; the rest wait their turn.
 *
 * @param {number} limit
 * @returns {<T>(job: () => Promise<T>) => Promise<T>}
 */
export function createLimiter(limit) {
  let running = 0;
  /** @type {(() => void)[]} */
  const waiting = [];
  return async (job) => {
    // A finishing job hands its place straight to the next one in line.
    if (running >= limit) await new Promise((resolve) => waiting.push(() => resolve(undefined)));
    else running += 1;
    try {
      return await job();
    } finally {
      const next = waiting.shift();
      if (next) next();
      else running -= 1;
    }
  };
}

/**
 * How to read the pixels of an original, and how big the picture is.
 *
 * @typedef {object} OpenedOriginal
 * @property {() => import('sharp').Sharp} open Starts a new sharp pipeline on the original; the picture is not yet turned upright.
 * @property {number} width Upright width.
 * @property {number} height Upright height.
 * @property {string} format The format of the file as sharp names it (`heic` for a HEIC picture).
 * @property {boolean} hasAlpha Whether the file has a transparency channel.
 * @property {boolean} animated Whether the file is an animated WebP, GIF or APNG.
 * @property {boolean} lossless Whether the pictures of an animation are stored without loss; false for a still.
 * @property {number} orientation The Exif orientation still to be applied, 1 for none.
 * @property {number} maxAnimationPixels Most pixels of all frames of an animation together.
 */

/**
 * Reads the format and the size of an original, decoding a HEIC picture,
 * which sharp cannot read, to pixels first.
 *
 * @param {string} source
 * @param {Buffer} bytes The content of the original.
 * @param {boolean} heic Whether the original is a HEIC picture.
 * @param {number} maxAnimationPixels Most pixels of all frames of an animation together.
 * @returns {Promise<OpenedOriginal>}
 * @throws {ImageError} When the file is not an image of an accepted format, cannot be decoded or is an animation over the limit.
 */
async function openOriginal(source, bytes, heic, maxAnimationPixels) {
  /** @type {() => import('sharp').Sharp} */
  let open;
  let width;
  let height;
  let format;
  let hasAlpha;
  let animated = false;
  let lossless = false;
  let orientation = 1;
  if (heic) {
    /** @type {import('./decode.js').DecodedImage} */
    let decoded;
    try {
      decoded = await decodeHeic(bytes);
    } catch (error) {
      throw new ImageError(`cannot decode the HEIC image "${basename(source)}": ${error instanceof Error ? error.message : String(error)}; ${CONVERT_HINT}`);
    }
    // The pixels are already upright, so there is no orientation left to apply.
    const { data, channels } = decoded;
    open = () => sharp(data, { raw: { width: decoded.width, height: decoded.height, channels } });
    ({ width, height } = decoded);
    format = 'heic';
    hasAlpha = channels === 4;
  } else if (isApng(bytes)) {
    // A PNG with an acTL chunk never goes to the still path: libvips would read its default image, which
    // need not be a frame, and drop the others without a word.
    const info = readApngInfo(bytes);
    ({ width, height, orientation } = info);
    format = 'png';
    lossless = true;
    animated = info.frames > 1;
    const pixels = width * height * info.frames;
    if (animated && pixels > maxAnimationPixels) {
      throw new ImageError(
        `the animation has ${pixels} pixels (${width}x${height}, ${info.frames} frames), over the limit of ${maxAnimationPixels} (images.maxAnimationPixels)`,
      );
    }
    if (animated) {
      hasAlpha = true;
      open = () => {
        throw new ImageError('an animation has no still picture to open');
      };
    } else {
      // The frame, not the default image, is the picture. The pixels are upright already.
      const model = await readApng(bytes, { maxPixels: maxAnimationPixels });
      const [frame] = model.frames;
      open = () => sharp(frame, { raw: { width: model.width, height: model.height, channels: 4 }, limitInputPixels: false });
      hasAlpha = model.alpha;
      orientation = 1;
    }
  } else {
    let metadata;
    try {
      metadata = await sharp(source).metadata();
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      if (HEIC_EXTENSIONS.includes(extname(source).toLowerCase())) {
        throw new ImageError(`cannot decode the HEIC image "${basename(source)}": the file is not a valid HEIC picture (${reason}); ${CONVERT_HINT}`);
      }
      throw new ImageError(`cannot read the image: ${reason}`);
    }
    if (!metadata.format || !ACCEPTED_FORMATS.has(metadata.format)) {
      throw new ImageError(`unsupported image format "${metadata.format ?? 'unknown'}" (use ${IMAGE_FORMAT_NAMES})`);
    }
    if (!metadata.width || !metadata.height) throw new ImageError('the image has no size');
    // Orientations 5 to 8 turn the picture by a quarter.
    const turned = (metadata.orientation ?? 1) >= 5;
    width = turned ? metadata.height : metadata.width;
    height = turned ? metadata.width : metadata.height;
    open = () => sharp(source);
    format = metadata.format;
    hasAlpha = metadata.hasAlpha === true;
    // The container is asked, because the decoder shows the first frame only.
    let frames = 1;
    if (isWebp(bytes)) {
      const container = readWebpInfo(bytes);
      frames = container.frames;
      lossless = frames > 1 && container.lossless;
    } else if (format === 'gif') {
      frames = gifBlocks(bytes).blocks.filter((block) => block.kind === 'image').length;
      // Refuses a GIF with a block that no published file can keep.
      rewriteGif(bytes);
      lossless = frames > 1;
    }
    animated = frames > 1;
    const pixels = width * height * frames;
    if (animated && pixels > maxAnimationPixels) {
      throw new ImageError(
        `the animation has ${pixels} pixels (${width}x${height}, ${frames} frames), over the limit of ${maxAnimationPixels} (images.maxAnimationPixels)`,
      );
    }
    orientation = metadata.orientation ?? 1;
  }
  return { open, width, height, format, hasAlpha, animated, lossless, orientation, maxAnimationPixels };
}

/**
 * The download of an animated WebP: the file with its metadata replaced. Only
 * a file that has to be turned upright is encoded again, without loss, with
 * its stored pixel values and colour profile.
 *
 * @param {Buffer} bytes The content of the original.
 * @param {OpenedOriginal} original
 * @param {Record<string, Record<string, string>> | null} exif What the policy allows, as `exifFor` gives it.
 * @returns {Promise<Buffer>}
 */
async function animatedDownload(bytes, { width, height, orientation }, exif) {
  let upright = bytes;
  if (orientation > 1) {
    const model = /** @type {import('./animation.js').AnimationModel} */ (await readAnimation(bytes, { keepProfile: true }));
    upright = await encodeAnimatedWebp(model, { lossless: true });
  }
  return withWebpExif(upright, width, height, exif);
}

/**
 * The download of an animated PNG: the file with its metadata replaced and every
 * frame and chunk of the picture copied. Only a file that has to be turned
 * upright is written again, with whole-canvas frames.
 *
 * @param {Buffer} bytes The content of the original.
 * @param {OpenedOriginal} original
 * @param {Record<string, Record<string, string>> | null} exif What the policy allows, as `exifFor` gives it.
 * @returns {Promise<Buffer>}
 */
async function apngDownload(bytes, { orientation, maxAnimationPixels }, exif) {
  const upright = orientation > 1 ? await encodeApng(await readApng(bytes, { maxPixels: maxAnimationPixels })) : bytes;
  if (exif === null) return rewritePng(upright);
  // sharp writes Exif data only into a picture, so it is taken from an empty one.
  const carrier = await sharp({ create: { width: 1, height: 1, channels: 3, background: '#000000' } })
    .png()
    .withExif(exif)
    .toBuffer();
  return rewritePng(upright, pngExif(carrier));
}

/**
 * A copy of a WebP file with only the metadata the policy allows.
 *
 * @param {Buffer} bytes A WebP file with a header chunk.
 * @param {number} width
 * @param {number} height
 * @param {Record<string, Record<string, string>> | null} exif What the policy allows, as `exifFor` gives it.
 * @returns {Promise<Buffer>}
 */
async function withWebpExif(bytes, width, height, exif) {
  if (exif === null) return rewriteWebp(bytes);
  // sharp writes Exif data only into a picture, so it is taken from an empty one
  // of the same size: the data states the size.
  const carrier = await sharp({ create: { width, height, channels: 3, background: '#000000' }, limitInputPixels: false })
    .webp({ lossless: true })
    .withExif(exif)
    .toBuffer();
  return rewriteWebp(bytes, webpExif(carrier));
}

/**
 * Makes the files of an animation: one WebP variant at its own size, which is
 * never reduced, the viewer file (the same animation with the metadata the
 * policy allows) and a still of the first frame without metadata.
 *
 * @param {Buffer} bytes The content of the original.
 * @param {OpenedOriginal} original
 * @param {object} options
 * @param {string} options.name Base name of the files.
 * @param {string} options.folder Where the files are written.
 * @param {number} options.quality WebP quality of the files of a lossy original.
 * @param {Record<string, Record<string, string>> | null} options.exif What the policy allows, as `exifFor` gives it.
 * @param {VideoOptions | null} options.video How a large animation becomes a video; null when none does.
 * @returns {Promise<Pick<CachedInfo, 'variants' | 'viewer' | 'animation' | 'still' | 'video' | 'conversion'>>}
 * @throws {import('../video/ffmpeg.js').FfmpegError} When ffmpeg fails or writes a video that differs from the animation.
 */
async function animationFiles(bytes, { lossless, maxAnimationPixels: maxPixels }, { name, folder, quality, exif, video }) {
  // The pixels are converted to sRGB, so a colour profile never keeps an animation from becoming a video.
  const model = /** @type {import('./animation.js').AnimationModel} */ (await readAnimation(bytes, { maxPixels }));
  const { width, height, frames, delays, loop } = model;
  const animation = await encodeAnimatedWebp(model, { lossless, quality });
  const still = await sharp(frames[0], { raw: { width, height, channels: 4 }, limitInputPixels: false })
    .webp(lossless ? { lossless: true } : { quality })
    .toBuffer();
  /**
   * @param {string} file
   * @param {Buffer} content
   * @returns {ImageFile}
   */
  const write = (file, content) => {
    writeFileSync(join(folder, file), content);
    return { file, width, height, bytes: content.length };
  };
  const facts = { frames: frames.length, durationMs: delays.reduce((sum, delay) => sum + delay, 0), loop };
  /** @type {VideoConversion | undefined} */
  let conversion;
  if (video !== null && animation.length > video.threshold) {
    const reason = video.refused ?? notConvertible(model) ?? video.ffmpeg.reason;
    conversion = { bytes: animation.length, threshold: video.threshold, reason };
    if (reason === null) {
      // The video replaces the variant and the viewer file, which would carry the same animation.
      const file = write(`${name}.webm`, (await encodeVideo(model, { runner: video.runner })).bytes);
      return { variants: [file], viewer: file, animation: facts, still: write(`${name}-still.webp`, still), video: file, conversion };
    }
  }
  return {
    variants: [write(`${name}-${width}.webp`, animation)],
    viewer: write(`${name}-full.webp`, await withWebpExif(animation, width, height, exif)),
    animation: facts,
    still: write(`${name}-still.webp`, still),
    ...(conversion && { conversion }),
  };
}

/**
 * How an animation over the threshold becomes a video.
 *
 * @typedef {object} VideoOptions
 * @property {number} threshold Most bytes of an animated WebP variant.
 * @property {import('../video/ffmpeg.js').FfmpegProbe} ffmpeg Whether ffmpeg is usable.
 * @property {import('../video/ffmpeg.js').FfmpegRunner} runner
 * @property {string | null} refused Why the caller cannot show a video; null when it can.
 */

/**
 * Whether an original is an animation, read from its container only. A file
 * that cannot be read is said to be still: processing it gives the reason.
 *
 * @param {Buffer} bytes
 * @returns {boolean}
 */
function isAnimatedOriginal(bytes) {
  try {
    if (isApng(bytes)) return readApngInfo(bytes).frames > 1;
    if (isWebp(bytes)) return readWebpInfo(bytes).frames > 1;
    if (/^GIF8[79]a/.test(bytes.toString('latin1', 0, 6))) {
      return gifBlocks(bytes).blocks.filter((block) => block.kind === 'image').length > 1;
    }
  } catch {
    // The file is damaged; openOriginal says how.
  }
  return false;
}

/**
 * The part of a file name that is safe in a URL: lower-case letters and digits
 * separated by hyphens.
 *
 * @param {string} file
 * @returns {string}
 */
function baseNameOf(file) {
  const stem = basename(file, extname(file))
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return stem === '' ? 'image' : stem.slice(0, NAME_MAX_LENGTH).replace(/-+$/, '');
}

/**
 * The widths of the variants of an image: the requested widths that are
 * narrower than the image, and the image's own width when it is not wider than
 * the widest request, so that nothing is ever enlarged and the full picture is
 * always available at its best.
 *
 * @param {readonly number[]} widths Requested widths, ascending.
 * @param {number} imageWidth
 * @returns {number[]}
 */
export function variantWidths(widths, imageWidth) {
  const chosen = widths.filter((width) => width < imageWidth);
  if (imageWidth <= /** @type {number} */ (widths[widths.length - 1])) chosen.push(imageWidth);
  return chosen;
}

/**
 * Picks the variant to show where no `srcset` is understood: the widest one
 * not wider than `width`, else the narrowest.
 *
 * @template {{ width: number }} T
 * @param {readonly T[]} variants Narrowest first.
 * @param {number} [width]
 * @returns {T}
 */
export function pickVariant(variants, width = DEFAULT_IMAGE_WIDTH) {
  let picked = /** @type {T} */ (variants[0]);
  for (const variant of variants) {
    if (variant.width <= width) picked = variant;
  }
  return picked;
}

/**
 * @param {Pick<CachedInfo, 'variants' | 'viewer' | 'still' | 'video'>} image
 * @returns {ImageFile[]} Every file made from an image, once each: the variants, the viewer file, the still and the video.
 */
function publishedFiles({ variants, viewer, still, video }) {
  const files = new Map();
  for (const entry of [...variants, viewer, ...(still ? [still] : []), ...(video ? [video] : [])]) files.set(entry.file, entry);
  return [...files.values()];
}

/**
 * Creates the image pipeline of one site. For each still original it makes WebP
 * variants at the configured widths, which never carry metadata, and one
 * full-size JPEG for the viewer, whose position and camera fields follow the
 * metadata policy given to `process`. An animated original (GIF or WebP) gets
 * one animated WebP variant at its own width, an animated WebP for the viewer
 * and a still of its first frame. All are rotated upright by their EXIF
 * orientation. They are kept in a cache keyed by the hash of the original, the
 * policy and the options, so an unchanged photo is processed once. Originals
 * are never published.
 *
 * @param {ImagePipelineOptions} options
 */
export function createImagePipeline(options) {
  const widths = [...new Set(options.widths ?? DEFAULT_WIDTHS)].sort((a, b) => a - b);
  if (widths.length === 0) throw new TypeError('widths must not be empty');
  for (const width of widths) integerOption(width, 'every width', 16, 20000, 0);
  const viewerMaxEdge = integerOption(options.viewerMaxEdge, 'viewerMaxEdge', 64, 30000, DEFAULT_VIEWER_MAX_EDGE);
  const webpQuality = integerOption(options.webpQuality, 'webpQuality', 1, 100, DEFAULT_WEBP_QUALITY);
  const jpegQuality = integerOption(options.jpegQuality, 'jpegQuality', 1, 100, DEFAULT_JPEG_QUALITY);
  const downloadJpegQuality = integerOption(
    options.downloadJpegQuality,
    'downloadJpegQuality',
    1,
    100,
    DEFAULT_DOWNLOAD_JPEG_QUALITY,
  );
  const maxAnimationPixels = integerOption(
    options.maxAnimationPixels,
    'maxAnimationPixels',
    1,
    Number.MAX_SAFE_INTEGER,
    DEFAULT_MAX_ANIMATION_PIXELS,
  );
  const videoThreshold =
    options.animationToVideoBytes === undefined || options.animationToVideoBytes === null
      ? null
      : integerOption(options.animationToVideoBytes, 'animationToVideoBytes', 0, Number.MAX_SAFE_INTEGER, 0);
  const ffmpegRunner = options.ffmpeg ?? runFfmpeg;
  /** @type {Promise<import('../video/ffmpeg.js').FfmpegProbe> | null} */
  let ffmpegProbe = null;
  /** @returns {Promise<import('../video/ffmpeg.js').FfmpegProbe>} Whether ffmpeg is usable, asked once per pipeline. */
  const ffmpegState = () => (ffmpegProbe ??= probeFfmpeg(ffmpegRunner));
  const concurrency = integerOption(
    options.concurrency,
    'concurrency',
    1,
    64,
    Math.max(1, Math.min(4, availableParallelism())),
  );
  const cacheDir = options.cacheDir;
  const limit = createLimiter(concurrency);
  const stats = { generated: 0, reused: 0 };
  /** @type {Map<string, Promise<ProcessedImage>>} */
  const processing = new Map();
  /**
   * The files being made or made, by cache key. Two uses that differ only in a
   * reason that cannot change the files (a still image, or an animation that is
   * not converted) share one result.
   * @type {Map<string, Promise<ProcessedImage>>}
   */
  const producing = new Map();
  /** @type {Set<string>} */
  const published = new Set();
  /** Every file the two `publish` methods wrote: it follows the location policy. @type {Set<string>} */
  const written = new Set();
  /** @type {Map<string, Promise<DownloadImage>>} */
  const downloading = new Map();

  /**
   * @param {string} folder
   * @returns {CachedInfo | null} What a folder of the cache holds, or null when it is missing or incomplete.
   */
  function readCached(folder) {
    try {
      const info = JSON.parse(readFileSync(join(folder, INFO_FILE_NAME), 'utf8'));
      // An animation without its still cannot be shown where nothing may move.
      if (info.animation && !info.still) return null;
      // A converted animation has the video as its only variant and as its viewer file.
      if (info.conversion && (info.conversion.reason === null) !== Boolean(info.video)) return null;
      if (info.video && (info.variants.length !== 1 || info.variants[0].file !== info.video.file || info.viewer.file !== info.video.file)) return null;
      for (const entry of publishedFiles(info)) {
        if (statSync(join(folder, entry.file)).size !== entry.bytes) return null;
      }
      return info;
    } catch {
      return null;
    }
  }

  /**
   * @param {string} source
   * @param {Buffer} bytes The content of the original.
   * @param {string} sha256
   * @param {string} name
   * @param {string} key
   * @param {boolean} heic Whether the original is a HEIC picture, which sharp cannot read.
   * @param {MetadataPolicy} policy
   * @param {VideoOptions | null} video How a large animation becomes a video; null when none does.
   * @returns {Promise<ProcessedImage>}
   */
  async function produce(source, bytes, sha256, name, key, heic, policy, video) {
    const folder = join(cacheDir, key);
    const found = readCached(folder);
    if (found) {
      stats.reused += 1;
      return describe(source, sha256, name, key, folder, found, policy, true);
    }

    // Only what the policy lets through is ever taken from the original.
    const original =
      policy.location === 'strip' && policy.camera === 'strip'
        ? { gps: null, camera: null, damagedExif: false }
        : await readOriginalMetadata(bytes);
    const gps = publishedPosition(original.gps, policy.location);
    const camera = policy.camera === 'keep' ? original.camera : null;
    const exif = exifFor(gps, camera);

    const opened = await openOriginal(source, bytes, heic, maxAnimationPixels);
    const { open, width, height } = opened;

    const work = join(cacheDir, `${key}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    try {
      const files = opened.animated
        ? await animationFiles(bytes, opened, { name, folder: work, quality: webpQuality, exif, video })
        : await stillFiles(opened, name, work, exif);
      // A video carries no metadata: a converted animation claims no position or camera fields.
      const converted = Boolean(/** @type {Pick<CachedInfo, 'video'>} */ (files).video);
      /** @type {CachedInfo} */
      const info = { width, height, ...files, gps: converted ? null : gps, camera: converted ? null : camera, damagedExif: original.damagedExif };
      writeFileSync(join(work, INFO_FILE_NAME), `${JSON.stringify(info)}\n`);
      rmSync(folder, { recursive: true, force: true });
      renameSync(work, folder);
      stats.generated += 1;
      return describe(source, sha256, name, key, folder, info, policy, false);
    } catch (error) {
      rmSync(work, { recursive: true, force: true });
      if (error instanceof ImageError) throw error;
      throw new ImageError(`cannot process the image: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * Makes the files of a still image: the WebP variants and the viewer JPEG.
   *
   * @param {OpenedOriginal} original
   * @param {string} name Base name of the files.
   * @param {string} folder Where the files are written.
   * @param {Record<string, Record<string, string>> | null} exif What the policy allows, as `exifFor` gives it.
   * @returns {Promise<Pick<CachedInfo, 'variants' | 'viewer'>>}
   */
  async function stillFiles({ open, width }, name, folder, exif) {
    /** @type {ImageFile[]} */
    const variants = [];
    for (const target of variantWidths(widths, width)) {
      const file = `${name}-${target}.webp`;
      const info = await open()
        .autoOrient()
        .resize({ width: target, withoutEnlargement: true })
        .webp({ quality: webpQuality })
        .toFile(join(folder, file));
      variants.push({ file, width: info.width, height: info.height, bytes: info.size });
    }
    const viewerFile = `${name}-full.jpg`;
    // The variants never carry metadata. The viewer JPEG gets only the EXIF
    // data the policy allows (sharp writes none unless it is told to), and it
    // is upright, so it needs no orientation tag.
    const viewerImage = open()
      .autoOrient()
      .flatten({ background: '#ffffff' })
      .resize({ width: viewerMaxEdge, height: viewerMaxEdge, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: jpegQuality, mozjpeg: true });
    if (exif !== null) viewerImage.withExif(exif);
    const viewerInfo = await viewerImage.toFile(join(folder, viewerFile));
    const viewer = { file: viewerFile, width: viewerInfo.width, height: viewerInfo.height, bytes: viewerInfo.size };
    return { variants, viewer };
  }

  /**
   * @param {string} folder
   * @returns {CachedDownload | null} What a folder of the cache holds for a download, or null when it is missing or incomplete.
   */
  function readCachedDownload(folder) {
    try {
      /** @type {CachedDownload} */
      const info = JSON.parse(readFileSync(join(folder, INFO_FILE_NAME), 'utf8'));
      const file = join(folder, `${DOWNLOAD_FILE_STEM}${DOWNLOAD_FORMATS[info.format].extension}`);
      return statSync(file).size === info.bytes ? info : null;
    } catch {
      return null;
    }
  }

  /**
   * @param {string} source
   * @param {Buffer} bytes The content of the original.
   * @param {string} sha256
   * @param {string} key
   * @param {boolean} heic
   * @param {MetadataPolicy} policy
   * @returns {Promise<DownloadImage>}
   */
  async function produceDownload(source, bytes, sha256, key, heic, policy) {
    const folder = join(cacheDir, `dl-${key}`);
    const found = readCachedDownload(folder);
    if (found) {
      stats.reused += 1;
      return describeDownload(source, sha256, key, folder, found, policy, true);
    }

    const opened = await openOriginal(source, bytes, heic, maxAnimationPixels);
    const { open, width, height, format: sourceFormat, hasAlpha, animated } = opened;
    // An animation stays what it is. A PNG stays a PNG, a still GIF becomes one,
    // and so does a still WebP picture that has transparency; anything else
    // becomes a JPEG, which every viewer opens.
    /** @type {DownloadFormat} */
    const format = animated
      ? sourceFormat === 'gif' ? 'gif' : sourceFormat === 'png' ? 'png' : 'webp'
      : sourceFormat === 'png' || sourceFormat === 'gif' || (sourceFormat === 'webp' && hasAlpha) ? 'png' : 'jpeg';

    // Only what the policy lets through is ever taken from the original.
    const original =
      policy.location === 'strip' && policy.camera === 'strip'
        ? { gps: null, camera: null, damagedExif: false }
        : await readOriginalMetadata(bytes);
    // An animated GIF has no place for Exif data, so its download publishes none.
    const gps = format === 'gif' ? null : publishedPosition(original.gps, policy.location);
    const camera = format !== 'gif' && policy.camera === 'keep' ? original.camera : null;
    const exif = exifFor(gps, camera);
    const file = `${DOWNLOAD_FILE_STEM}${DOWNLOAD_FORMATS[format].extension}`;

    const work = join(cacheDir, `dl-${key}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`);
    rmSync(work, { recursive: true, force: true });
    mkdirSync(work, { recursive: true });
    try {
      /** @type {{ width: number, height: number, size: number }} */
      let info;
      let frames = 1;
      let durationMs = 0;
      if (animated) {
        const written =
          format === 'gif' ? rewriteGif(bytes) : format === 'png' ? await apngDownload(bytes, opened, exif) : await animatedDownload(bytes, opened, exif);
        writeFileSync(join(work, file), written);
        ({ frames, durationMs } = /** @type {import('./animation.js').FrameFacts} */ (readFrameFacts(written)));
        // The copy of a GIF or APNG keeps the screen and every frame of the original.
        info = { ...(format === 'webp' ? readWebpInfo(written) : { width, height }), size: written.length };
      } else {
        // The picture is turned upright and never resized. Sharp writes no
        // metadata unless it is told to, so only what the policy allows is added.
        const image = open().autoOrient();
        if (format === 'png') {
          image.png({ compressionLevel: 9 });
        } else {
          image
            .flatten({ background: '#ffffff' })
            .jpeg({ quality: downloadJpegQuality, mozjpeg: true, chromaSubsampling: '4:4:4' });
        }
        if (exif !== null) image.withExif(exif);
        info = await image.toFile(join(work, file));
      }
      if (info.width !== width || info.height !== height) {
        throw new Error(`the file is ${info.width} by ${info.height} pixels, not ${width} by ${height}`);
      }
      /** @type {CachedDownload} */
      const cachedInfo = { format, width, height, frames, durationMs, bytes: info.size, gps, camera };
      writeFileSync(join(work, INFO_FILE_NAME), `${JSON.stringify(cachedInfo)}\n`);
      rmSync(folder, { recursive: true, force: true });
      renameSync(work, folder);
      stats.generated += 1;
      return describeDownload(source, sha256, key, folder, cachedInfo, policy, false);
    } catch (error) {
      rmSync(work, { recursive: true, force: true });
      if (error instanceof ImageError) throw error;
      throw new ImageError(`cannot process the image: ${error instanceof Error ? error.message : String(error)}`);
    }
  }

  /**
   * @param {string} source
   * @param {string} sha256
   * @param {string} key
   * @param {string} folder
   * @param {CachedDownload} info
   * @param {MetadataPolicy} policy
   * @param {boolean} cached
   * @returns {DownloadImage}
   */
  function describeDownload(source, sha256, key, folder, info, policy, cached) {
    const { mime, extension } = DOWNLOAD_FORMATS[info.format];
    return {
      source,
      sha256,
      key,
      format: info.format,
      mime,
      extension,
      width: info.width,
      height: info.height,
      frames: info.frames ?? 1,
      durationMs: info.durationMs ?? 0,
      bytes: info.bytes,
      policy: { ...policy },
      gps: info.gps ?? null,
      camera: info.camera ?? null,
      path: join(folder, `${DOWNLOAD_FILE_STEM}${extension}`),
      cached,
    };
  }

  /**
   * @param {Partial<MetadataPolicy>} policy
   * @returns {MetadataPolicy}
   */
  function effectivePolicy(policy) {
    const effective = {
      location: /** @type {MetadataPolicy['location']} */ (policy.location ?? STRICT_POLICY.location),
      camera: /** @type {MetadataPolicy['camera']} */ (policy.camera ?? STRICT_POLICY.camera),
    };
    if (!LOCATION_POLICIES.includes(effective.location)) {
      throw new TypeError(`location must be one of: ${LOCATION_POLICIES.join(', ')}`);
    }
    if (!CAMERA_POLICIES.includes(effective.camera)) {
      throw new TypeError(`camera must be one of: ${CAMERA_POLICIES.join(', ')}`);
    }
    return effective;
  }

  /**
   * @param {string} source
   * @param {string} sha256
   * @param {string} name
   * @param {string} key
   * @param {string} folder
   * @param {CachedInfo} info
   * @param {MetadataPolicy} policy
   * @param {boolean} cached
   * @returns {ProcessedImage}
   */
  function describe(source, sha256, name, key, folder, info, policy, cached) {
    return {
      source,
      sha256,
      key,
      name,
      width: info.width,
      height: info.height,
      variants: info.variants,
      viewer: info.viewer,
      ...(info.animation && { animation: info.animation }),
      ...(info.still && { still: info.still }),
      ...(info.video && { video: info.video }),
      ...(info.conversion && { conversion: info.conversion }),
      policy: { ...policy },
      gps: info.gps ?? null,
      camera: info.camera ?? null,
      damagedExif: info.damagedExif === true,
      dir: folder,
      url: `/${IMAGES_OUT_DIR}/${key}/`,
      cached,
    };
  }

  return {
    /** The options in effect. */
    options: Object.freeze({
      widths: Object.freeze(widths),
      viewerMaxEdge,
      webpQuality,
      jpegQuality,
      downloadJpegQuality,
      maxAnimationPixels,
      animationToVideoBytes: videoThreshold,
      concurrency,
    }),
    /** Images processed and images found in the cache since the pipeline was created. */
    stats,

    /**
     * Processes an original, or finds its files in the cache. An original is
     * processed once per pipeline, however often it is asked for.
     *
     * @param {string} source Absolute path of a JPEG, PNG, WebP, GIF or HEIC file.
     * @param {Partial<MetadataPolicy>} [policy] What the viewer file keeps of the original's location and camera fields (default `strip` for both).
     * @param {ProcessOptions} [processOptions] The base name of the files (default one made from the name of the original), and why this use cannot show a video.
     * @returns {Promise<ProcessedImage>}
     * @throws {ImageError} When the file is not an image of an accepted format or cannot be decoded.
     * @throws {TypeError} When the policy has an unknown value or the name is not valid.
     */
    process(source, policy = {}, processOptions = {}) {
      const effective = effectivePolicy(policy);
      const given = processOptions.name;
      if (
        given !== undefined &&
        (typeof given !== 'string' || given.length > NAME_MAX_LENGTH || !NAME_PATTERN.test(given))
      ) {
        throw new TypeError(
          `name must be lower-case letters and digits separated by hyphens, at most ${NAME_MAX_LENGTH} characters`,
        );
      }
      const refused = processOptions.notConvertible ?? null;
      if (refused !== null && (typeof refused !== 'string' || refused.trim() === '')) {
        throw new TypeError('notConvertible must be a reason: a string that is not empty');
      }
      // A file processed under a name is a different result from the same file without one.
      const id = `${source}\n${effective.location}\n${effective.camera}\n${given ?? ''}\n${refused ?? ''}`;
      let pending = processing.get(id);
      if (!pending) {
        pending = limit(async () => {
          if (!IMAGE_EXTENSIONS.includes(extname(source).toLowerCase())) {
            throw new ImageError(`unsupported image format "${extname(source) || source}" (use ${IMAGE_FORMAT_NAMES})`);
          }
          let bytes;
          try {
            bytes = readFileSync(source);
          } catch (error) {
            throw new ImageError(`cannot read the image: ${error instanceof Error ? error.message : String(error)}`);
          }
          const sha256 = createHash('sha256').update(bytes).digest('hex');
          const heic = isHeic(bytes);
          const name = given ?? baseNameOf(source);
          // Only an animation can become a video, so only its key holds what decides that. The reason
          // the caller gives is a message; only whether it gave one changes the files.
          /** @type {VideoOptions | null} */
          const video =
            videoThreshold !== null && !heic && isAnimatedOriginal(bytes)
              ? { threshold: videoThreshold, ffmpeg: await ffmpegState(), runner: ffmpegRunner, refused }
              : null;
          const key = createHash('sha256')
            .update(
              JSON.stringify({
                version: PIPELINE_VERSION,
                sharp: sharp.versions.sharp,
                vips: sharp.versions.vips,
                sha256,
                ...(heic ? { heic: HEIC_DECODER_VERSION } : {}),
                name,
                location: effective.location,
                camera: effective.camera,
                widths,
                viewerMaxEdge,
                webpQuality,
                jpegQuality,
                maxAnimationPixels,
                ...(video && {
                  video: {
                    threshold: video.threshold,
                    convertible: refused === null,
                    ffmpeg: video.ffmpeg.present,
                    ffmpegVersion: video.ffmpeg.version,
                  },
                }),
              }),
            )
            .digest('hex')
            .slice(0, 16);
          let made = producing.get(key);
          if (!made) {
            made = produce(source, bytes, sha256, name, key, heic, effective, video);
            producing.set(key, made);
          }
          const image = await made;
          // A cached reason may come from another use with another wording.
          return refused !== null && image.conversion && image.conversion.reason !== null
            ? { ...image, conversion: { ...image.conversion, reason: refused } }
            : image;
        });
        processing.set(id, pending);
      }
      return pending;
    },

    /**
     * Makes the full-resolution file of an original, for people to download
     * (the images of a press kit), or finds it in the cache. Unlike the
     * viewer JPEG it is never resized: it has the pixel size of the upright
     * original. A PNG stays a PNG, with its transparency; an animated GIF stays
     * an animated GIF, and an animated WebP an animated WebP, their pictures
     * copied unless a WebP has to be turned upright; a still GIF and a still
     * WebP picture with transparency become a PNG; every other original becomes
     * a JPEG at `downloadJpegQuality`. The file carries the position and the
     * camera fields its policy allows, and no other metadata.
     *
     * @param {string} source Absolute path of a JPEG, PNG, WebP, GIF or HEIC file.
     * @param {Partial<MetadataPolicy>} [policy] What the file keeps of the original's location and camera fields (default `strip` for both).
     * @returns {Promise<DownloadImage>}
     * @throws {ImageError} When the file is not an image of an accepted format or cannot be decoded.
     * @throws {TypeError} When the policy has an unknown value.
     */
    download(source, policy = {}) {
      const effective = effectivePolicy(policy);
      const id = `${source}\n${effective.location}\n${effective.camera}`;
      let pending = downloading.get(id);
      if (!pending) {
        pending = limit(async () => {
          if (!IMAGE_EXTENSIONS.includes(extname(source).toLowerCase())) {
            throw new ImageError(`unsupported image format "${extname(source) || source}" (use ${IMAGE_FORMAT_NAMES})`);
          }
          let bytes;
          try {
            bytes = readFileSync(source);
          } catch (error) {
            throw new ImageError(`cannot read the image: ${error instanceof Error ? error.message : String(error)}`);
          }
          const sha256 = createHash('sha256').update(bytes).digest('hex');
          const heic = isHeic(bytes);
          const key = createHash('sha256')
            .update(
              JSON.stringify({
                download: DOWNLOAD_VERSION,
                sharp: sharp.versions.sharp,
                vips: sharp.versions.vips,
                sha256,
                ...(heic ? { heic: HEIC_DECODER_VERSION } : {}),
                location: effective.location,
                camera: effective.camera,
                downloadJpegQuality,
                maxAnimationPixels,
              }),
            )
            .digest('hex')
            .slice(0, 16);
          return produceDownload(source, bytes, sha256, key, heic, effective);
        });
        downloading.set(id, pending);
      }
      return pending;
    },

    /**
     * @param {string} file Absolute path of a file of an output directory.
     * @returns {boolean} Whether `publish` or `publishDownload` wrote it.
     */
    wrote: (file) => written.has(file),

    /**
     * Copies a download into the output of a site, to the given address.
     *
     * @param {DownloadImage} image
     * @param {string} outDir Output directory of the site.
     * @param {string} address Site-relative address of the published file, such as `/made/game/press-kit/game-logo-01.png`. The caller makes it from checked text.
     */
    publishDownload(image, outDir, address) {
      const target = join(outDir, ...address.split('/').filter(Boolean));
      assertMediaFileSize({ file: image.path, limit: options.maxFileBytes, name: `the download ${address} (from ${image.source})` });
      mkdirSync(dirname(target), { recursive: true });
      copyFileSync(image.path, target);
      written.add(target);
    },

    /**
     * Copies the files made from an original into the output of a site, to
     * `img/{key}/`. The original itself is never copied.
     *
     * @param {ProcessedImage} image
     * @param {string} outDir Output directory of the site.
     */
    publish(image, outDir) {
      const id = `${outDir}\n${image.key}`;
      if (published.has(id)) return;
      const target = join(outDir, IMAGES_OUT_DIR, image.key);
      mkdirSync(target, { recursive: true });
      for (const entry of publishedFiles(image)) {
        const file = join(target, entry.file);
        assertMediaFileSize({
          file: join(image.dir, entry.file),
          limit: options.maxFileBytes,
          name: `the image file /${IMAGES_OUT_DIR}/${image.key}/${entry.file} (from ${image.source})`,
        });
        if (!existsSync(file)) copyFileSync(join(image.dir, entry.file), file);
        written.add(file);
      }
      published.add(id);
    },
  };
}

/**
 * Site-relative address of a file made from an image.
 *
 * @param {ProcessedImage} image
 * @param {ImageFile} file
 * @returns {string}
 */
export function imageFileUrl(image, file) {
  return `${image.url}${file.file}`;
}

/**
 * What stands for an image where it must not move: in link previews, social
 * images and previews of videos. For an animation it is the still of its first
 * frame; for a still image it is the variant of {@link pickVariant}, with all
 * variants to choose from.
 *
 * @param {ProcessedImage} image
 * @returns {{ src: string, width: number, height: number, srcset: { url: string, width: number }[] }}
 */
export function stillStandIn(image) {
  const files = image.still ? [image.still] : image.variants;
  const file = pickVariant(files);
  return {
    src: imageFileUrl(image, file),
    width: file.width,
    height: file.height,
    srcset: files.map((entry) => ({ url: imageFileUrl(image, entry), width: entry.width })),
  };
}
