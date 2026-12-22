/**
 * Whether a file is a photo or a video. Both can hold a position and camera
 * data, so a file that coffer cannot write again must not be copied as if it
 * were something else. The content decides, not the name; the list of
 * extensions only adds the formats that have no fixed first bytes.
 */

/** Extensions of photos and videos, also of formats that the content does not tell apart. */
const MEDIA_EXTENSIONS = new Set(
  [
    '3fr 3g2 3gp 360 apng arw avi avif avifs braw cr2 cr3 crw dcr dng erf fff flv gif gpr heic heics heif heifs hif iiq insp insv',
    'jfif jp2 jpe jpeg jpg jxl kdc lrv m2t m2ts m4v mef mjpeg mkv mos mov mp4 mpeg mpg mrw mts mxf nef nrw orf ogv pef png psd',
    'qt r3d raf raw rw2 rwl sr2 srf srw tif tiff vob webm webp wmv x3f',
  ]
    .join(' ')
    .split(' ')
    .map((name) => `.${name}`),
);

/** Major brands of an `ftyp` box that mark still pictures, not a video. */
const PICTURE_BRANDS = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1', 'avif', 'avis', 'crx ', 'jp2 ', 'jpx ']);

/** Box names that start a QuickTime file without an `ftyp` box. */
const QUICKTIME_BOXES = new Set(['moov', 'mdat', 'wide', 'free', 'skip', 'pnot']);

/** The first bytes of a format, at offset 0, in latin1. */
const SIGNATURES = /** @type {const} */ ([
  ['\xff\xd8\xff', 'a JPEG picture'],
  ['\x89PNG\r\n\x1a\n', 'a PNG picture'],
  ['GIF87a', 'a GIF picture'],
  ['GIF89a', 'a GIF picture'],
  ['II*\0', 'a TIFF or camera raw picture'],
  ['MM\0*', 'a TIFF or camera raw picture'],
  ['II+\0', 'a TIFF or camera raw picture'],
  ['MM\0+', 'a TIFF or camera raw picture'],
  ['IIRO', 'a camera raw picture'],
  ['IIRS', 'a camera raw picture'],
  ['MMOR', 'a camera raw picture'],
  ['IIU\0', 'a camera raw picture'],
  ['II\x1a\0\0\0HEAPCCDR', 'a camera raw picture'],
  ['FUJIFILMCCD-RAW', 'a camera raw picture'],
  ['FOVb', 'a camera raw picture'],
  ['\0MRM', 'a camera raw picture'],
  ['8BPS', 'a Photoshop picture'],
  ['\xff\x0a', 'a JPEG XL picture'],
  ['\0\0\0\x0cJXL ', 'a JPEG XL picture'],
  ['\0\0\0\x0cjP  ', 'a JPEG 2000 picture'],
  ['\x1a\x45\xdf\xa3', 'a WebM or Matroska video'],
  ['\0\0\x01\xba', 'an MPEG video'],
  ['\0\0\x01\xb3', 'an MPEG video'],
  ['FLV\x01', 'a Flash video'],
  ['\x30\x26\xb2\x75\x8e\x66\xcf\x11', 'a Windows Media video'],
  ['\x06\x0e\x2b\x34', 'an MXF video'],
]);

/**
 * @param {Buffer} bytes A file, or its start.
 * @returns {boolean} Whether it starts with the `ftyp` box of a still picture.
 */
export function isPictureFtyp(bytes) {
  return bytes.toString('latin1', 4, 8) === 'ftyp' && PICTURE_BRANDS.has(bytes.toString('latin1', 8, 12));
}

/**
 * @param {Buffer} bytes A whole file.
 * @returns {string | null} What the content is, when it is a photo or a video.
 */
function contentKind(bytes) {
  const text = (/** @type {number} */ from, /** @type {number} */ to) => bytes.toString('latin1', from, to);
  const found = SIGNATURES.find(([signature]) => text(0, signature.length) === signature);
  if (found) return found[1];
  if (text(0, 4) === 'RIFF') return text(8, 12) === 'WEBP' ? 'a WebP picture' : text(8, 12) === 'AVI ' ? 'an AVI video' : null;
  if (text(4, 8) === 'ftyp') return isPictureFtyp(bytes) ? 'a HEIF, AVIF or camera raw picture' : 'an MP4 or QuickTime file';
  if (bytes.length >= 8 && QUICKTIME_BOXES.has(text(4, 8))) {
    const size = bytes.readUInt32BE(0);
    // A real box fits in the file; four letters of a text never do.
    if (size === 0 || size === 1 || (size >= 8 && size <= bytes.length)) return 'a QuickTime video';
  }
  // MPEG transport streams: a sync byte at the start of each packet of 188 bytes, or of 192 with a time before it.
  for (const [first, packet] of [
    [0, 188],
    [4, 192],
  ]) {
    if ([0, 1, 2].every((n) => bytes[first + n * packet] === 0x47)) return 'an MPEG transport stream video';
  }
  if (text(0, 4) === 'OggS' && text(0, 200).includes('\x80theora')) return 'an Ogg video';
  return null;
}

/**
 * @param {Buffer} bytes A whole file.
 * @param {string} extension Its extension, with the dot, in any case.
 * @returns {string | null} What the file is, in words for a message, when it is a photo or a video; null otherwise.
 */
export function mediaKindOf(bytes, extension) {
  return contentKind(bytes) ?? (MEDIA_EXTENSIONS.has(extension.toLowerCase()) ? `a ${extension.toLowerCase()} photo or video` : null);
}
