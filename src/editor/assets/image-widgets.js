import { Facet, RangeSetBuilder, StateEffect, StateField } from '@codemirror/state';
import { Decoration, EditorView, WidgetType } from '@codemirror/view';
import { scanComments } from './comments.js';

/**
 * Image lines in the source: a thumbnail under the line (hover shows the file
 * name, size and pixel size) and a red underline on a reference to a file that
 * does not exist. Both are decorations, so the document text never changes.
 */

/**
 * @typedef {object} ImageInfo
 * @property {string} name Path below the post folder.
 * @property {number} bytes
 * @property {number} width
 * @property {number} height
 */

/**
 * @typedef {object} ImageRef
 * @property {number} from Start of the address in the text.
 * @property {number} to End of the address.
 * @property {number} lineEnd End of the line that holds the image.
 * @property {string} name The file the address names, relative to the post folder; empty for a remote address.
 */

const IMAGE = /!\[[^\]\n]*\]\(\s*(<[^>\n]*>|[^\s)]*)/g;

/**
 * Turns the address of an image into a file name of the post folder.
 *
 * @param {string} address
 * @returns {string} The name, or an empty string for an address that is not a file of the folder.
 */
export function localName(address) {
  let value = address.startsWith('<') ? address.slice(1, -1) : address;
  if (value === '' || /^[a-z][a-z0-9+.-]*:/i.test(value) || value.startsWith('/') || value.startsWith('#')) return '';
  try {
    value = decodeURIComponent(value);
  } catch {
    // Not encoded: use as is.
  }
  value = value.split(/[?#]/)[0].replace(/^(\.\/)+/, '');
  return value;
}

/**
 * Finds the image references of a text. Comments and code hold none.
 *
 * @param {string} text
 * @returns {ImageRef[]}
 */
export function scanImages(text) {
  const { comments, code, fences } = scanComments(text);
  const skip = [...comments, ...code, ...fences];
  /** @type {ImageRef[]} */
  const refs = [];
  for (const found of text.matchAll(IMAGE)) {
    const at = found.index;
    if (skip.some((range) => range.from <= at && at < range.to)) continue;
    const address = found[1];
    const from = at + found[0].length - address.length;
    const end = text.indexOf('\n', from);
    refs.push({ from, to: from + address.length, lineEnd: end < 0 ? text.length : end, name: localName(address) });
  }
  return refs;
}

/**
 * @param {number} bytes
 * @returns {string}
 */
export function formatBytes(bytes) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * The hover text of a thumbnail.
 *
 * @param {ImageInfo} image
 * @returns {string}
 */
export function describeImage(image) {
  return `${image.name}\n${formatBytes(image.bytes)}, ${image.width} × ${image.height} px`;
}

/** Replaces the known image files; `null` means the list is not loaded yet. */
export const setImages = StateEffect.define();

class Thumbnail extends WidgetType {
  /**
   * @param {ImageInfo} image
   * @param {string} src
   */
  constructor(image, src) {
    super();
    this.image = image;
    this.src = src;
  }
  /** @param {Thumbnail} other */
  eq(other) {
    return other.src === this.src && describeImage(other.image) === describeImage(this.image);
  }
  toDOM() {
    const doc = /** @type {any} */ (globalThis).document;
    const box = doc.createElement('div');
    box.className = 'cm-coffer-thumb';
    const img = doc.createElement('img');
    img.src = this.src;
    img.alt = '';
    img.loading = 'lazy';
    box.title = describeImage(this.image);
    box.append(img);
    return box;
  }
  ignoreEvent() {
    return true;
  }
}

const missing = Decoration.mark({ class: 'cm-coffer-missing-file', attributes: { title: 'This file does not exist' } });

/**
 * @param {string} text
 * @param {Map<string, ImageInfo> | null} images
 * @param {(name: string) => string} thumbUrl
 */
function build(text, images, thumbUrl) {
  /** @type {{ from: number, to: number, value: Decoration }[]} */
  const items = [];
  if (images !== null) {
    for (const ref of scanImages(text)) {
      if (ref.name === '') continue;
      const image = images.get(ref.name);
      if (image === undefined) items.push({ from: ref.from, to: ref.to, value: missing });
      else {
        items.push({
          from: ref.lineEnd,
          to: ref.lineEnd,
          value: Decoration.widget({ widget: new Thumbnail(image, thumbUrl(image.name)), block: true, side: 1 }),
        });
      }
    }
  }
  items.sort((a, b) => a.from - b.from || a.value.startSide - b.value.startSide);
  const builder = new RangeSetBuilder();
  for (const item of items) builder.add(item.from, item.to, item.value);
  return /** @type {import("@codemirror/view").DecorationSet} */ (/** @type {unknown} */ (builder.finish()));
}

const thumbUrls = Facet.define({ combine: (values) => /** @type {(name: string) => string} */ (values[0] ?? ((name) => name)) });

const imageField = StateField.define({
  create: () => ({ known: /** @type {Map<string, ImageInfo> | null} */ (null), marks: Decoration.none }),
  update(value, tr) {
    let { known } = value;
    let changed = tr.docChanged;
    for (const effect of tr.effects) {
      if (effect.is(setImages)) {
        known = effect.value === null ? null : new Map(/** @type {ImageInfo[]} */ (effect.value).map((i) => [i.name, i]));
        changed = true;
      }
    }
    if (!changed) return value;
    return { known, marks: build(tr.state.doc.toString(), known, tr.state.facet(thumbUrls)) };
  },
  provide: (f) => EditorView.decorations.from(f, (value) => value.marks),
});

/**
 * @param {object} options
 * @param {(name: string) => string} options.thumbUrl Address of the thumbnail of a file.
 * @returns {import('@codemirror/state').Extension[]} Dispatch `setImages.of(list)` to give it the files of the post folder.
 */
export function imageWidgetExtensions({ thumbUrl }) {
  return [
    thumbUrls.of(thumbUrl),
    imageField,
    EditorView.baseTheme({
      '.cm-coffer-missing-file': { textDecoration: 'underline wavy #d33', textUnderlineOffset: '2px' },
      '.cm-coffer-thumb': { padding: '0.2em 0' },
      '.cm-coffer-thumb img': { display: 'block', maxHeight: '4.5rem', maxWidth: '8rem', objectFit: 'contain' },
    }),
  ];
}

/**
 * The widgets and underlines a state shows, for tests and checks.
 *
 * @param {import('@codemirror/state').EditorState} state
 * @returns {{ from: number, to: number, kind: 'thumbnail' | 'missing', label: string }[]}
 */
export function shownImageMarks(state) {
  /** @type {{ from: number, to: number, kind: 'thumbnail' | 'missing', label: string }[]} */
  const out = [];
  for (const cursor = state.field(imageField).marks.iter(); cursor.value; cursor.next()) {
    const widget = /** @type {any} */ (cursor.value).spec.widget;
    if (widget instanceof Thumbnail) out.push({ from: cursor.from, to: cursor.to, kind: 'thumbnail', label: describeImage(widget.image) });
    else out.push({ from: cursor.from, to: cursor.to, kind: 'missing', label: '' });
  }
  return out;
}
