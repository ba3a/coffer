import { RangeSet } from '@codemirror/state';
import { Decoration, EditorView, GutterMarker, ViewPlugin, gutter } from '@codemirror/view';
import { scanComments } from './comments.js';

/**
 * Coffer's own syntax in the source: directives are highlighted, an unknown
 * directive name is underlined, and a paragraph that is only a video address
 * gets a mark in the margin. The names and the video test come from the engine
 * (see `src/editor/page-config.js`); nothing here keeps a copy.
 */

/**
 * @typedef {object} DirectiveOptions
 * @property {Iterable<string>} known The directive names the engine defines.
 * @property {(paragraph: string) => boolean} isVideoAddress Whether a paragraph is only an address the build turns into a video.
 */

/**
 * @typedef {object} Scan
 * @property {{ from: number, to: number, name: string, known: boolean }[]} directives The colons and name of each directive.
 * @property {number[]} videos The start of the first line of each paragraph that is only a video address.
 */

// One to three or more colons, then a name. A letter, a digit or a colon before the
// colons, or a backslash, means plain text (the build treats it the same way).
const DIRECTIVE = /(?<![A-Za-z0-9:\\])(:+)([A-Za-z][A-Za-z0-9_-]*)/g;

/**
 * Finds the directives and the bare video addresses of a text. Fenced code,
 * inline code and HTML comments hold neither.
 *
 * @param {string} text
 * @param {DirectiveOptions} options
 * @returns {Scan}
 */
export function scanSource(text, { known, isVideoAddress }) {
  const names = new Set(known);
  const { comments, code, fences } = scanComments(text);
  const skip = [...comments, ...code, ...fences].sort((a, b) => a.from - b.from);
  /** @param {number} at */
  const skipped = (at) => skip.some((range) => range.from <= at && at < range.to);

  /** @type {Scan['directives']} */
  const directives = [];
  for (const found of text.matchAll(DIRECTIVE)) {
    const at = found.index;
    if (skipped(at)) continue;
    if (found[1].length > 1) {
      // `::` and `:::` start a leaf or a container: only at the start of a line.
      const lineStart = text.lastIndexOf('\n', at - 1) + 1;
      if (!/^ {0,3}$/.test(text.slice(lineStart, at))) continue;
    }
    directives.push({ from: at, to: at + found[0].length, name: found[2], known: names.has(found[2]) });
  }

  /** @type {number[]} */
  const videos = [];
  let paragraph = /** @type {{ from: number, lines: string[] } | null} */ (null);
  /** @type {() => void} */
  const flush = () => {
    if (paragraph !== null && /^ {0,3}\S/.test(paragraph.lines[0]) && isVideoAddress(paragraph.lines.join('\n'))) {
      videos.push(paragraph.from);
    }
    paragraph = null;
  };
  let offset = 0;
  for (const line of text.split('\n')) {
    const inFence = fences.some((range) => range.from <= offset && offset <= range.to);
    if (inFence || line.trim() === '') flush();
    else if (paragraph === null) paragraph = { from: offset, lines: [line] };
    else paragraph.lines.push(line);
    offset += line.length + 1;
  }
  flush();
  return { directives, videos };
}

const known = Decoration.mark({ class: 'cm-coffer-directive' });
const unknown = Decoration.mark({ class: 'cm-coffer-directive-unknown', attributes: { title: 'Unknown directive' } });

class VideoMarker extends GutterMarker {
  toDOM() {
    const mark = /** @type {any} */ (globalThis).document.createElement('span');
    mark.textContent = '▶';
    mark.title = 'This address alone in a paragraph becomes a video';
    return mark;
  }
}
const videoMarker = new VideoMarker();

/**
 * @param {DirectiveOptions} options
 * @returns {import('@codemirror/state').Extension[]}
 */
export function directiveExtensions(options) {
  const plugin = ViewPlugin.fromClass(
    class {
      /** @param {EditorView} view */
      constructor(view) {
        this.decorations = Decoration.none;
        /** @type {RangeSet<VideoMarker>} */
        this.markers = RangeSet.empty;
        this.build(view);
      }
      /** @param {import('@codemirror/view').ViewUpdate} update */
      update(update) {
        if (update.docChanged) this.build(update.view);
      }
      /** @param {EditorView} view */
      build(view) {
        const scan = scanSource(view.state.doc.toString(), options);
        this.decorations = Decoration.set(
          scan.directives.map((d) => (d.known ? known : unknown).range(d.from, d.to)),
        );
        this.markers = RangeSet.of(scan.videos.map((from) => videoMarker.range(from)));
      }
    },
    { decorations: (value) => value.decorations },
  );
  return [
    plugin,
    gutter({
      class: 'cm-coffer-video-gutter',
      markers: (view) => view.plugin(plugin)?.markers ?? RangeSet.empty,
      initialSpacer: () => videoMarker,
    }),
    EditorView.baseTheme({
      '.cm-coffer-directive': { fontWeight: '600' },
      '&light .cm-coffer-directive': { color: '#7a3db8' },
      '&dark .cm-coffer-directive': { color: '#c39bf0' },
      '.cm-coffer-directive-unknown': { textDecoration: 'underline wavy #d33', textUnderlineOffset: '2px' },
      '.cm-coffer-video-gutter': { width: '1.5em', textAlign: 'center' },
      '.cm-coffer-video-gutter .cm-gutterElement': { color: '#2a7ab8' },
    }),
  ];
}
