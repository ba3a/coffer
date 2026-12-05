import sharp from 'sharp';

import { heicWithExif } from './make-heic-fixture.js';

/**
 * A plain picture of the given size and format.
 *
 * @param {number} width
 * @param {number} height
 * @param {'jpeg' | 'png' | 'webp'} [format]
 * @param {string} [background]
 * @returns {Promise<Buffer>}
 */
export function solidImage(width, height, format = 'jpeg', background = '#6a8caf') {
  return sharp({ create: { width, height, channels: 3, background } })
    [format]()
    .toBuffer();
}

/**
 * A photograph that is stored sideways, as a phone does it: `width` by `height`
 * pixels, a red top-left corner, and the EXIF orientation 6, which means "turn a
 * quarter clockwise to show it". Shown upright it is `height` by `width`.
 *
 * @param {number} width
 * @param {number} height
 * @returns {Promise<Buffer>}
 */
export function sidewaysPhoto(width, height) {
  return sharp({ create: { width, height, channels: 3, background: '#3355aa' } })
    .composite([
      {
        input: { create: { width: Math.round(width / 4), height: Math.round(height / 4), channels: 3, background: '#ff0000' } },
        left: 0,
        top: 0,
      },
    ])
    .jpeg()
    .withMetadata({ orientation: 6 })
    .withExif({
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '47/1 0/1 443/10',
        GPSLongitudeRef: 'E',
        GPSLongitude: '11/1 2/1 442/10',
      },
    })
    .toBuffer();
}

/**
 * Noise that does not compress, so that making variants takes noticeable time.
 *
 * @param {number} width
 * @param {number} height
 * @returns {Promise<Buffer>}
 */
export function noisyImage(width, height) {
  const raw = Buffer.alloc(width * height * 3);
  let state = 12345;
  for (let index = 0; index < raw.length; index += 1) {
    state = (state * 1103515245 + 12345) & 0x7fffffff;
    raw[index] = state >> 16;
  }
  return sharp(raw, { raw: { width, height, channels: 3 } }).jpeg({ quality: 90 }).toBuffer();
}

/** A small valid JPEG for tests that only need an image to exist. */
export const TINY_JPEG = await solidImage(8, 6, 'jpeg');

/** A small valid PNG for tests that only need an image to exist. */
export const TINY_PNG = await solidImage(8, 6, 'png');

/** The position of {@link geotaggedPhoto}: 47 deg 0' 44.444" N, 11 deg 2' 44.199" E. */
export const PHOTO_POSITION = Object.freeze({
  latitude: 47 + 0 / 60 + 44.444 / 3600,
  longitude: 11 + 2 / 60 + 44.199 / 3600,
});

/** The camera of {@link geotaggedPhoto}, as `readOriginalMetadata` reports it. */
export const PHOTO_CAMERA = Object.freeze({
  make: 'Examplecam',
  model: 'Made-up 1',
  lensModel: '35mm f/1.8',
  exposureTime: 1 / 250,
  fNumber: 5.6,
  iso: 200,
  focalLength: 35,
});

/**
 * A photograph with a made-up position and camera, and also things that must
 * never be published: a serial number and the time it was taken.
 *
 * @param {object} [options]
 * @param {number} [options.width]
 * @param {number} [options.height]
 * @param {number} [options.orientation] EXIF orientation to store (default 1).
 * @param {boolean} [options.southWest] Put the position in the southern and western hemisphere (same numbers).
 * @returns {Promise<Buffer>}
 */
export function geotaggedPhoto({ width = 1200, height = 800, orientation = 1, southWest = false } = {}) {
  return sharp({ create: { width, height, channels: 3, background: '#3355aa' } })
    .jpeg()
    .withMetadata({ orientation })
    .withExif({
      IFD0: { Make: 'Examplecam', Model: 'Made-up 1' },
      IFD2: {
        LensModel: '35mm f/1.8',
        ExposureTime: '1/250',
        FNumber: '56/10',
        ISOSpeedRatings: '200',
        FocalLength: '35/1',
        BodySerialNumber: 'SN-0042',
        DateTimeOriginal: '2025:05:01 10:20:30',
      },
      IFD3: {
        GPSLatitudeRef: southWest ? 'S' : 'N',
        GPSLatitude: '47/1 0/1 44444/1000',
        GPSLongitudeRef: southWest ? 'W' : 'E',
        GPSLongitude: '11/1 2/1 44199/1000',
        GPSAltitude: '1234/1',
      },
    })
    .toBuffer();
}

/**
 * The Exif data of {@link geotaggedPhoto} from its TIFF header on.
 *
 * @param {number} [orientation] EXIF orientation to store (default 1).
 * @returns {Promise<Buffer>}
 */
export async function geotaggedTiff(orientation) {
  const { exif } = await sharp(await geotaggedPhoto({ width: 64, height: 48, orientation })).metadata();
  if (exif === undefined) throw new Error('the photo has no Exif data');
  return exif.subarray(0, 6).toString('latin1') === 'Exif\0\0' ? exif.subarray(6) : exif;
}

/**
 * {@link geotaggedPhoto} in another format that sharp writes, with the same Exif data.
 *
 * @param {'png' | 'webp'} format
 * @param {import('sharp').WebpOptions} [options]
 * @returns {Promise<Buffer>}
 */
export async function geotaggedCopy(format, options) {
  const photo = sharp(await geotaggedPhoto({ width: 64, height: 48 })).keepExif();
  return (format === 'png' ? photo.png() : photo.webp(options)).toBuffer();
}

/**
 * A geotagged WebP whose `EXIF` chunk starts at the TIFF header, as the WebP
 * specification says. libvips puts `Exif\0\0` in front of it; other writers do not.
 *
 * @returns {Promise<Buffer>}
 */
export async function geotaggedBareWebp() {
  const webp = await geotaggedCopy('webp');
  /** @type {Buffer[]} */
  const chunks = [];
  for (let at = 12; at + 8 <= webp.length; ) {
    const type = webp.toString('latin1', at, at + 4);
    const size = webp.readUInt32LE(at + 4);
    let data = webp.subarray(at + 8, at + 8 + size);
    if (type === 'EXIF') data = await geotaggedTiff();
    const head = Buffer.from(webp.subarray(at, at + 8));
    head.writeUInt32LE(data.length, 4);
    chunks.push(head, data, Buffer.alloc(data.length % 2));
    at += 8 + size + (size % 2);
  }
  const body = Buffer.concat([Buffer.from('WEBP'), ...chunks]);
  const head = Buffer.from('RIFF\0\0\0\0', 'latin1');
  head.writeUInt32LE(body.length, 4);
  return Buffer.concat([head, body]);
}

/**
 * A geotagged HEIC picture with the Exif data of {@link geotaggedPhoto}.
 *
 * @param {string[]} [brands] Major brand and compatible brands of the file.
 * @param {number} [orientation] EXIF orientation to store (default 1).
 * @returns {Promise<Buffer>}
 */
export async function geotaggedHeic(brands, orientation) {
  return heicWithExif(await geotaggedTiff(orientation), brands);
}

/** Brands of HEIC files that exifr does not recognise as they are. */
export const UNUSUAL_HEIC_BRANDS = Object.freeze({
  'without the heic brand': ['heix', 'mif1', 'heix'],
  'with a long list of brands': ['heix', 'mif1', ...Array.from({ length: 11 }, () => 'heix')],
});
