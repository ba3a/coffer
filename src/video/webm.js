/**
 * A small EBML reader for WebM (and Matroska) files. It reads the structure
 * and never decodes video: Segment, Info (duration, timecode scale), Tracks,
 * Cluster blocks, Tags and Attachments.
 */

/** Fails with a reason when a file is not a readable WebM file. */
export class WebmError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = "WebmError";
  }
}

/** Element ids, with their marker bits. */
export const ID = Object.freeze({
  EBML: 0x1a45dfa3,
  DocType: 0x4282,
  Segment: 0x18538067,
  SeekHead: 0x114d9b74,
  Info: 0x1549a966,
  TimecodeScale: 0x2ad7b1,
  Duration: 0x4489,
  Tracks: 0x1654ae6b,
  TrackEntry: 0xae,
  TrackNumber: 0xd7,
  TrackUID: 0x73c5,
  TrackType: 0x83,
  CodecID: 0x86,
  DefaultDuration: 0x23e383,
  Video: 0xe0,
  PixelWidth: 0xb0,
  PixelHeight: 0xba,
  Cues: 0x1c53bb6b,
  Chapters: 0x1043a770,
  Cluster: 0x1f43b675,
  Timecode: 0xe7,
  SimpleBlock: 0xa3,
  BlockGroup: 0xa0,
  Block: 0xa1,
  BlockDuration: 0x9b,
  Tags: 0x1254c367,
  Tag: 0x7373,
  Targets: 0x63c0,
  TagTrackUID: 0x63c5,
  SimpleTag: 0x67c8,
  TagName: 0x45a3,
  TagString: 0x4487,
  TagBinary: 0x4485,
  Attachments: 0x1941a469,
  AttachedFile: 0x61a7,
  FileName: 0x466e,
  FileMimeType: 0x4660,
  FileData: 0x465c,
  Void: 0xec,
  CRC32: 0xbf,
});

/** Track type of timed metadata. */
export const TRACK_TYPE_METADATA = 33;
const TRACK_TYPE_VIDEO = 1;

/** Elements that start a new level-1 element: they end an unknown-size Cluster. */
const LEVEL_ONE = new Set(
  /** @type {number[]} */ ([
    ID.SeekHead,
    ID.Info,
    ID.Tracks,
    ID.Cues,
    ID.Cluster,
    ID.Tags,
    ID.Attachments,
    ID.Chapters,
  ]),
);

/**
 * @typedef {object} Element
 * @property {number} id
 * @property {number} start Offset of the id.
 * @property {number} dataStart
 * @property {number} dataEnd
 * @property {number} end Offset after the element.
 */

/**
 * Reads the header of the element at `pos`.
 *
 * @param {Buffer} buf
 * @param {number} pos
 * @param {number} limit Offset after the parent's data.
 * @returns {Element}
 * @throws {WebmError}
 */
export function readElement(buf, pos, limit) {
  if (pos + 2 > limit) {
    throw new WebmError(
      `truncated file: an element header at ${pos} is cut off`,
    );
  }
  const first = buf[pos] ?? 0;
  const idLength = Math.clz32(first) - 23;
  if (first === 0 || idLength > 4) {
    throw new WebmError(`not a WebM file: invalid element id at ${pos}`);
  }
  let id = 0;
  for (let index = 0; index < idLength; index += 1) {
    id = id * 256 + (buf[pos + index] ?? 0);
  }
  const sizeAt = pos + idLength;
  const sizeFirst = buf[sizeAt] ?? 0;
  const sizeLength = Math.clz32(sizeFirst) - 23;
  if (sizeAt >= limit || sizeFirst === 0) {
    throw new WebmError(
      `truncated file: the size of the element at ${pos} is invalid`,
    );
  }
  if (sizeAt + sizeLength > limit) {
    throw new WebmError(
      `truncated file: the size of the element at ${pos} is cut off`,
    );
  }
  let size = sizeFirst & (0xff >> sizeLength);
  let allOnes = size === 0xff >> sizeLength;
  for (let index = 1; index < sizeLength; index += 1) {
    const byte = buf[sizeAt + index] ?? 0;
    size = size * 256 + byte;
    if (byte !== 0xff) allOnes = false;
  }
  const dataStart = sizeAt + sizeLength;
  if (allOnes) {
    if (id !== ID.Cluster && id !== ID.Segment) {
      throw new WebmError(
        `not a supported WebM file: the element ${id.toString(16)} at ${pos} has an unknown size`,
      );
    }
    const dataEnd =
      id === ID.Cluster ? unknownClusterEnd(buf, dataStart, limit) : limit;
    return { id, start: pos, dataStart, dataEnd, end: dataEnd };
  }
  if (dataStart + size > limit) {
    throw new WebmError(
      `truncated file: the element ${id.toString(16)} at ${pos} ends after the data`,
    );
  }
  return {
    id,
    start: pos,
    dataStart,
    dataEnd: dataStart + size,
    end: dataStart + size,
  };
}

/**
 * Where a Cluster of unknown size ends: at the next level-1 element.
 *
 * @param {Buffer} buf
 * @param {number} from
 * @param {number} limit
 * @returns {number}
 */
function unknownClusterEnd(buf, from, limit) {
  let at = from;
  while (at < limit) {
    const child = readElement(buf, at, limit);
    if (LEVEL_ONE.has(child.id)) break;
    at = child.end;
  }
  return at;
}

/**
 * The elements inside `parent`, or at the top of the file.
 *
 * @param {Buffer} buf
 * @param {{ dataStart: number, dataEnd: number }} parent
 * @returns {Element[]}
 * @throws {WebmError}
 */
export function children(buf, parent) {
  /** @type {Element[]} */
  const found = [];
  for (let at = parent.dataStart; at < parent.dataEnd;) {
    const element = readElement(buf, at, parent.dataEnd);
    found.push(element);
    at = element.end;
  }
  return found;
}

/**
 * The elements of a file, starting with the EBML header.
 *
 * @param {Buffer} buf
 * @returns {Element[]}
 * @throws {WebmError}
 */
export function topLevel(buf) {
  if (buf.length === 0)
    throw new WebmError("not a WebM file: the file is empty");
  const elements = children(buf, { dataStart: 0, dataEnd: buf.length });
  if (elements[0]?.id !== ID.EBML) {
    throw new WebmError(
      "not a WebM file: it does not start with an EBML header",
    );
  }
  return elements;
}

/**
 * @param {Buffer} buf
 * @param {Element | undefined} element
 * @returns {number} The unsigned integer in the element, 0 when absent.
 */
export function uintOf(buf, element) {
  if (element === undefined) return 0;
  if (element.dataEnd - element.dataStart > 6) {
    throw new WebmError(`an integer at ${element.start} is too large`);
  }
  let value = 0;
  for (let at = element.dataStart; at < element.dataEnd; at += 1) {
    value = value * 256 + (buf[at] ?? 0);
  }
  return value;
}

/**
 * A UID: up to 8 bytes, which ffmpeg uses for track UIDs.
 *
 * @param {Buffer} buf
 * @param {Element | undefined} element
 * @returns {string} The value in lowercase hexadecimal without leading zeros, "0" when absent.
 */
export function uidOf(buf, element) {
  if (element === undefined) return "0";
  if (element.dataEnd - element.dataStart > 8) {
    throw new WebmError(`a UID at ${element.start} has more than 8 bytes`);
  }
  const hex = buf.toString("hex", element.dataStart, element.dataEnd).replace(/^0+/, "");
  return hex === "" ? "0" : hex;
}

/**
 * @param {Buffer} buf
 * @param {Element | undefined} element
 * @returns {string} The string in the element, without trailing NUL padding.
 */
export function stringOf(buf, element) {
  if (element === undefined) return "";
  const text = buf.toString("utf8", element.dataStart, element.dataEnd);
  const nul = text.indexOf("\0");
  return nul === -1 ? text : text.slice(0, nul);
}

/**
 * @param {Buffer} buf
 * @param {Element | undefined} element
 * @returns {number | null} A float element, or null when absent.
 */
export function floatOf(buf, element) {
  if (element === undefined) return null;
  const length = element.dataEnd - element.dataStart;
  if (length === 4) return buf.readFloatBE(element.dataStart);
  if (length === 8) return buf.readDoubleBE(element.dataStart);
  if (length === 0) return 0;
  throw new WebmError(`a float at ${element.start} has ${length} bytes`);
}

/**
 * A Void element of exactly `size` bytes, filled with zeros.
 *
 * @param {number} size At least 2.
 * @returns {Buffer}
 */
export function voidElement(size) {
  if (size < 2) throw new WebmError(`no Void element fits in ${size} bytes`);
  let sizeLength = 1;
  while (sizeLength < 8 && size - 1 - sizeLength > 2 ** (7 * sizeLength) - 2) {
    sizeLength += 1;
  }
  const data = size - 1 - sizeLength;
  const out = Buffer.alloc(size);
  out[0] = ID.Void;
  let rest = data;
  for (let index = sizeLength - 1; index >= 1; index -= 1) {
    out[1 + index] = rest % 256;
    rest = Math.floor(rest / 256);
  }
  out[1] = (0x80 >> (sizeLength - 1)) | rest;
  return out;
}

/**
 * @typedef {object} Track
 * @property {number} number
 * @property {string} uid Hexadecimal: a UID has up to 8 bytes, more than a number holds exactly.
 * @property {number} type 1 video, 2 audio, 17 subtitles, 33 timed metadata.
 * @property {string} codec
 * @property {number} width Pixels, 0 for a track that is not video.
 * @property {number} height
 * @property {number} frames Blocks (frames) of the track in the clusters.
 */

/**
 * @typedef {object} Tag
 * @property {string} name
 * @property {string | null} string
 * @property {boolean} binary
 * @property {string[]} trackUids Hexadecimal UIDs of the tracks that the tag targets, empty for the whole file.
 * @property {number} depth 0 for a tag, 1 and more for nested ones.
 */

/**
 * @typedef {object} Attachment
 * @property {string} name
 * @property {string} mime
 * @property {number} size
 */

/**
 * @typedef {object} WebmInfo
 * @property {string} docType
 * @property {number} timecodeScale Nanoseconds per tick.
 * @property {number} durationMs Of the file: the Info duration, else the end of the last block.
 * @property {Track[]} tracks
 * @property {number} clusters
 * @property {number} blocks All blocks, whatever the track.
 * @property {number} frameCount Frames of the first video track.
 * @property {number[]} frameTimesMs Timestamp of each block of the first video track, in file order.
 * @property {number} width Of the first video track.
 * @property {number} height
 * @property {Tag[]} tags
 * @property {Attachment[]} attachments
 */

/**
 * Reads the structure of a WebM file.
 *
 * @param {Uint8Array} bytes
 * @returns {WebmInfo}
 * @throws {WebmError} When the file is not WebM or is cut off.
 */
export function readWebm(bytes) {
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const top = topLevel(buf);
  const header = /** @type {Element} */ (top[0]);
  const docType = stringOf(
    buf,
    children(buf, header).find((e) => e.id === ID.DocType),
  );
  if (docType !== "webm" && docType !== "matroska") {
    throw new WebmError(`not a WebM file: the document type is "${docType}"`);
  }
  const segments = top.filter((element) => element.id === ID.Segment);
  if (segments.length === 0)
    throw new WebmError("not a WebM file: it has no Segment");

  let timecodeScale = 1_000_000;
  /** @type {number | null} */
  let infoDuration = null;
  /** @type {Track[]} */
  const tracks = [];
  /** @type {Tag[]} */
  const tags = [];
  /** @type {Attachment[]} */
  const attachments = [];
  let clusters = 0;
  let blocks = 0;
  let lastTickEnd = 0;
  /** @type {{ track: number, count: number, tick: number }[]} */
  const counted = [];

  for (const segment of segments) {
    for (const part of children(buf, segment)) {
      const inner = () => children(buf, part);
      if (part.id === ID.Info) {
        const parts = inner();
        const scale = uintOf(
          buf,
          parts.find((e) => e.id === ID.TimecodeScale),
        );
        if (scale > 0) timecodeScale = scale;
        infoDuration = floatOf(
          buf,
          parts.find((e) => e.id === ID.Duration),
        );
      } else if (part.id === ID.Tracks) {
        for (const entry of inner().filter((e) => e.id === ID.TrackEntry)) {
          tracks.push(readTrack(buf, entry));
        }
      } else if (part.id === ID.Cluster) {
        clusters += 1;
        const result = readCluster(buf, part, counted);
        blocks += result.blocks;
        lastTickEnd = Math.max(lastTickEnd, result.lastTickEnd);
      } else if (part.id === ID.Tags) {
        for (const tag of inner().filter((e) => e.id === ID.Tag)) {
          readTag(buf, tag, tags);
        }
      } else if (part.id === ID.Attachments) {
        for (const file of inner().filter((e) => e.id === ID.AttachedFile)) {
          const parts = children(buf, file);
          const data = parts.find((e) => e.id === ID.FileData);
          attachments.push({
            name: stringOf(
              buf,
              parts.find((e) => e.id === ID.FileName),
            ),
            mime: stringOf(
              buf,
              parts.find((e) => e.id === ID.FileMimeType),
            ),
            size: data === undefined ? 0 : data.dataEnd - data.dataStart,
          });
        }
      }
    }
  }
  for (const { track, count } of counted) {
    const found = tracks.find((candidate) => candidate.number === track);
    if (found !== undefined) found.frames += count;
  }
  const video = tracks.find((track) => track.type === TRACK_TYPE_VIDEO);
  const frameTimesMs = counted
    .filter(({ track }) => track === video?.number)
    .map(({ tick }) => (tick * timecodeScale) / 1e6);
  const durationMs =
    infoDuration === null
      ? (lastTickEnd * timecodeScale) / 1e6
      : (infoDuration * timecodeScale) / 1e6;
  return {
    docType,
    timecodeScale,
    durationMs,
    tracks,
    clusters,
    blocks,
    frameCount: video?.frames ?? 0,
    frameTimesMs,
    width: video?.width ?? 0,
    height: video?.height ?? 0,
    tags,
    attachments,
  };
}

/**
 * @param {Buffer} buf
 * @param {Element} entry
 * @returns {Track}
 */
function readTrack(buf, entry) {
  const parts = children(buf, entry);
  const video = parts.find((e) => e.id === ID.Video);
  const sizes = video === undefined ? [] : children(buf, video);
  return {
    number: uintOf(
      buf,
      parts.find((e) => e.id === ID.TrackNumber),
    ),
    uid: uidOf(
      buf,
      parts.find((e) => e.id === ID.TrackUID),
    ),
    type: uintOf(
      buf,
      parts.find((e) => e.id === ID.TrackType),
    ),
    codec: stringOf(
      buf,
      parts.find((e) => e.id === ID.CodecID),
    ),
    width: uintOf(
      buf,
      sizes.find((e) => e.id === ID.PixelWidth),
    ),
    height: uintOf(
      buf,
      sizes.find((e) => e.id === ID.PixelHeight),
    ),
    frames: 0,
  };
}

/**
 * @param {Buffer} buf
 * @param {Element} tag
 * @param {Tag[]} out
 */
function readTag(buf, tag, out) {
  const parts = children(buf, tag);
  const targets = parts.find((e) => e.id === ID.Targets);
  const trackUids =
    targets === undefined
      ? []
      : children(buf, targets)
          .filter((e) => e.id === ID.TagTrackUID)
          .map((e) => uidOf(buf, e));
  for (const simple of parts.filter((e) => e.id === ID.SimpleTag)) {
    readSimpleTag(buf, simple, trackUids, 0, out);
  }
}

/**
 * @param {Buffer} buf
 * @param {Element} simple
 * @param {string[]} trackUids
 * @param {number} depth
 * @param {Tag[]} out
 */
function readSimpleTag(buf, simple, trackUids, depth, out) {
  const parts = children(buf, simple);
  const string = parts.find((e) => e.id === ID.TagString);
  out.push({
    name: stringOf(
      buf,
      parts.find((e) => e.id === ID.TagName),
    ),
    string: string === undefined ? null : stringOf(buf, string),
    binary: parts.some((e) => e.id === ID.TagBinary),
    trackUids,
    depth,
  });
  for (const nested of parts.filter((e) => e.id === ID.SimpleTag)) {
    readSimpleTag(buf, nested, trackUids, depth + 1, out);
  }
}

/**
 * @param {Buffer} buf
 * @param {Element} cluster
 * @param {{ track: number, count: number, tick: number }[]} counted
 * @returns {{ blocks: number, lastTickEnd: number }}
 */
function readCluster(buf, cluster, counted) {
  const parts = children(buf, cluster);
  const base = uintOf(
    buf,
    parts.find((e) => e.id === ID.Timecode),
  );
  let blocks = 0;
  let lastTickEnd = base;
  /**
   * @param {Element} block
   * @param {number} duration Ticks.
   */
  const addBlock = (block, duration) => {
    const info = readBlock(buf, block);
    blocks += info.frames;
    counted.push({ track: info.track, count: info.frames, tick: base + info.timecode });
    lastTickEnd = Math.max(lastTickEnd, base + info.timecode + duration);
  };
  for (const part of parts) {
    if (part.id === ID.SimpleBlock) {
      addBlock(part, 0);
    } else if (part.id === ID.BlockGroup) {
      const group = children(buf, part);
      const block = group.find((e) => e.id === ID.Block);
      if (block === undefined) continue;
      addBlock(
        block,
        uintOf(
          buf,
          group.find((e) => e.id === ID.BlockDuration),
        ),
      );
    }
  }
  return { blocks, lastTickEnd };
}

/**
 * @param {Buffer} buf
 * @param {Element} block
 * @returns {{ track: number, timecode: number, frames: number }}
 */
function readBlock(buf, block) {
  const first = buf[block.dataStart] ?? 0;
  const trackLength = Math.clz32(first) - 23;
  if (first === 0 || block.dataStart + trackLength + 3 > block.dataEnd) {
    throw new WebmError(`a block at ${block.start} is too short`);
  }
  let track = first & (0xff >> trackLength);
  for (let index = 1; index < trackLength; index += 1) {
    track = track * 256 + (buf[block.dataStart + index] ?? 0);
  }
  const at = block.dataStart + trackLength;
  const timecode = buf.readInt16BE(at);
  const lacing = ((buf[at + 2] ?? 0) >> 1) & 3;
  let frames = 1;
  if (lacing !== 0) {
    if (at + 3 >= block.dataEnd)
      throw new WebmError(`a laced block at ${block.start} is too short`);
    frames = (buf[at + 3] ?? 0) + 1;
  }
  return { track, timecode, frames };
}
