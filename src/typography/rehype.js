import { visit, SKIP } from 'unist-util-visit';
import { resolveRules } from './rules/index.js';
import { typesetSegments } from './typeset.js';
import { headingCase } from './heading-case.js';
import { widows } from './widows.js';
import { HANG, HANG_CLASSES } from './hang-classes.js';

/** @typedef {import('./settings.js').TypographySettings} TypographySettings */

/**
 * An unpaired quote found in a text, located in its file.
 *
 * @typedef {object} TypographyWarning
 * @property {string} [file] File of the text.
 * @property {number} [line] 1-based line of the quote.
 * @property {string} char The quote as typed.
 * @property {string} message
 */

/** Elements whose text is typeset as one block, with its inline elements. */
const HEADINGS = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const BLOCKS = new Set(['p', 'li', 'td', 'th', 'dd', 'dt', ...HEADINGS]);
/** Blocks that get widow control and hanging punctuation. */
const TEXT_BLOCKS = new Set(['p', 'li', ...HEADINGS]);
/** Elements that end a run of inline text inside a block. */
const BOUNDARIES = new Set([
  'p', 'li', 'ul', 'ol', 'dl', 'dd', 'dt', 'blockquote', 'table', 'thead', 'tbody', 'tfoot', 'tr', 'td', 'th',
  'div', 'section', 'article', 'aside', 'figure', 'details', 'summary', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
]);
/** Elements that typography never enters. */
const SKIPPED = new Set(['code', 'pre', 'kbd', 'samp', 'script', 'style', 'textarea', 'figcaption']);
/** Stands for content that is not typeset (code, images, raw HTML), so that quotes see it. */
const OPAQUE = '￼';

/**
 * @param {import('hast').Element} node
 * @returns {boolean}
 */
function isOff(node) {
  return SKIPPED.has(node.tagName) || node.properties?.dataTypography === 'off';
}

/** Characters that may hang, with the `data-m` value of their span. */
const HANGING = new Map(/** @type {[string, string][]} */ ([
  ...Array.from('“‘«„‚‹', (c) => [c, 'quote']),
  ...Array.from('([{', (c) => [c, 'bracket']),
  ...Array.from('—–', (c) => [c, 'dash']),
]));

/**
 * Wraps the first character of a block in `<span class="hang" data-m="...">`
 * when it is an opening quote, bracket or sentence dash.
 *
 * @param {import('hast').Element} block
 */
function hangFirst(block) {
  /** @type {import('hast').Element} */
  let parent = block;
  for (;;) {
    const first = parent.children[0];
    if (!first) return;
    if (first.type === 'element') {
      const classes = first.properties?.className;
      if (Array.isArray(classes) && classes.includes(HANG.block)) return;
      if (isOff(first) || isBareLink(first) || BOUNDARIES.has(first.tagName)) return;
      if (['img', 'br', 'input'].includes(first.tagName)) return;
      parent = first;
      continue;
    }
    if (first.type !== 'text') return;
    const char = Array.from(first.value)[0];
    const mark = char === undefined ? undefined : HANGING.get(char);
    if (!mark) return;
    /** @type {import('hast').Element} */
    const span = {
      type: 'element',
      tagName: 'span',
      properties: { className: [HANG.block], dataM: mark },
      children: [{ type: 'text', value: char }],
    };
    const rest = first.value.slice(char.length);
    /** @type {import('hast').ElementContent[]} */
    const replacement = rest ? [span, { type: 'text', value: rest }] : [span];
    parent.children.splice(0, 1, ...replacement);
    return;
  }
}

/** Elements whose text is never marked for line-start hanging. */
const NO_LINE_HANG = new Set(['code', 'kbd', 'samp', 'pre', 'script', 'style', 'svg', 'math', 'textarea']);

/**
 * Wraps each opening quote or bracket that follows a space inside a block in
 * `<span class="hang-l" data-m="...">`. The theme script finds the ones that
 * the browser put at the start of a line and moves them into the margin.
 * A mark after a no-break space cannot start a line and is left alone.
 *
 * @param {import('hast').Element} block
 */
function markLineHangs(block) {
  /** @param {import('hast').Element} parent */
  const walk = (parent) => {
    for (let i = 0; i < parent.children.length; i++) {
      const child = parent.children[i];
      if (!child) continue;
      if (child.type === 'element') {
        const classes = child.properties?.className;
        if (Array.isArray(classes) && classes.some((name) => HANG_CLASSES.includes(String(name)))) continue;
        if (NO_LINE_HANG.has(child.tagName) || isOff(child) || isBareLink(child)) continue;
        walk(child);
        continue;
      }
      if (child.type !== 'text') continue;
      const chars = Array.from(child.value);
      /** @type {import('hast').ElementContent[]} */
      const pieces = [];
      let buffer = '';
      chars.forEach((char, index) => {
        const mark = HANGING.get(char);
        if (mark && mark !== 'dash' && index > 0 && chars[index - 1] === ' ') {
          if (buffer) pieces.push({ type: 'text', value: buffer });
          buffer = '';
          pieces.push({
            type: 'element',
            tagName: 'span',
            properties: { className: [HANG.line], dataM: mark },
            children: [{ type: 'text', value: char }],
          });
        } else {
          buffer += char;
        }
      });
      if (pieces.length === 0) continue;
      if (buffer) pieces.push({ type: 'text', value: buffer });
      parent.children.splice(i, 1, ...pieces);
      i += pieces.length - 1;
    }
  };
  walk(block);
}

/**
 * A link whose text is its own address (a bare URL or email) is not typeset.
 *
 * @param {import('hast').Element} node
 * @returns {boolean}
 */
function isBareLink(node) {
  if (node.tagName !== 'a' || typeof node.properties?.href !== 'string') return false;
  if (node.children.length !== 1 || node.children[0]?.type !== 'text') return false;
  const text = node.children[0].value;
  const href = node.properties.href;
  return href === text || href === `mailto:${text}` || href === `http://${text}` || href === `https://${text}`;
}

/** Blocks of text: when one comes before the first paragraph, there is no initial. */
const NO_INITIAL_AFTER = new Set(['ul', 'ol', 'dl', 'blockquote', 'table', 'pre', 'details']);
/** Inline elements that the first letter of a paragraph may stand in. */
const INITIAL_INSIDE = new Set(['a', 'b', 'del', 'em', 'i', 'mark', 'span', 'strong']);
/** A letter with its combining marks. */
const LETTER = /^\p{L}\p{M}*/u;

/**
 * @param {import('hast').ElementContent} node
 * @returns {boolean} The node holds text that a reader sees.
 */
function hasText(node) {
  if (node.type === 'text') return node.value.trim() !== '';
  return node.type === 'element' && node.children.some(hasText);
}

/**
 * Wraps the first letter of `parent` in `<span class="initial">`. Opening
 * quotes and brackets before the letter go into the same span, in
 * `<span class="initial-mark">`: a mark left outside would stand beside a
 * floated letter on the wrong side.
 *
 * @param {import('hast').Element} parent
 * @param {string} marks Opening marks already read, not yet written back.
 * @returns {boolean} False when the text does not start with a letter; nothing changes then.
 */
function wrapInitial(parent, marks) {
  const first = parent.children[0];
  if (!first) return false;
  if (first.type === 'element') {
    const classes = first.properties?.className;
    const [mark] = first.children;
    if (Array.isArray(classes) && classes.includes('hang')) {
      // A dash that starts a line of dialogue is not part of an initial.
      if (first.properties.dataM === 'dash' || mark?.type !== 'text') return false;
      parent.children.shift();
      if (wrapInitial(parent, marks + mark.value)) return true;
      parent.children.unshift(first);
      return false;
    }
    if (!INITIAL_INSIDE.has(first.tagName) || isOff(first) || isBareLink(first)) return false;
    return wrapInitial(first, marks);
  }
  if (first.type !== 'text') return false;
  let start = 0;
  for (const char of first.value) {
    const kind = HANGING.get(char);
    if (kind !== 'quote' && kind !== 'bracket') break;
    start += char.length;
  }
  const opening = marks + first.value.slice(0, start);
  if (start === first.value.length) {
    // Only marks here, such as a quote before <em>: the letter is further on.
    if (start === 0 || parent.children.length === 1) return false;
    parent.children.shift();
    if (wrapInitial(parent, opening)) return true;
    parent.children.unshift(first);
    return false;
  }
  const letter = LETTER.exec(first.value.slice(start))?.[0];
  if (!letter) return false;
  /** @type {import('hast').ElementContent[]} */
  const content = [{ type: 'text', value: letter }];
  if (opening) {
    content.unshift({ type: 'element', tagName: 'span', properties: { className: ['initial-mark'] }, children: [{ type: 'text', value: opening }] });
  }
  /** @type {import('hast').ElementContent[]} */
  const replacement = [{ type: 'element', tagName: 'span', properties: { className: ['initial'] }, children: content }];
  const rest = first.value.slice(start + letter.length);
  if (rest) replacement.push({ type: 'text', value: rest });
  parent.children.splice(0, 1, ...replacement);
  return true;
}

/**
 * Marks the initial of a text: the first letter of its first paragraph. Headings
 * and pictures before the paragraph are passed over.
 *
 * @param {import('hast').Root} tree
 */
function markInitial(tree) {
  for (const node of tree.children) {
    if (node.type !== 'element') continue;
    if (NO_INITIAL_AFTER.has(node.tagName) || node.properties?.dataTypography === 'off') return;
    if (node.tagName !== 'p' || !hasText(node)) continue;
    if (wrapInitial(node, '')) node.properties.className = ['has-initial'];
    return;
  }
}

/**
 * @typedef {object} Entry
 * @property {import('hast').Text | null} node Text node to write back to; null for content that stays.
 * @property {string} text
 */

/**
 * A heading whose case the heading rule changed.
 *
 * @typedef {object} HeadingChange
 * @property {string} [file] File of the heading.
 * @property {number} [line] 1-based line of the heading.
 * @property {string} before Text after the marks were typeset, before the case rule.
 * @property {string} after Text after the case rule.
 */

/**
 * Collects the text nodes of a heading that heading case may change. Code,
 * bare links and `data-typography="off"` content stand as OPAQUE.
 *
 * @param {import('hast').Element} heading
 * @returns {{ nodes: (import('hast').Text | null)[], text: string }}
 */
function headingText(heading) {
  /** @type {(import('hast').Text | null)[]} */
  const nodes = [];
  let text = '';
  /** @param {import('hast').ElementContent[]} children */
  const walk = (children) => {
    for (const child of children) {
      if (child.type === 'text') {
        nodes.push(child);
        text += child.value;
      } else if (child.type === 'element') {
        if (isOff(child) || isBareLink(child) || child.tagName === 'img') {
          nodes.push(null);
          text += OPAQUE;
        } else if (child.tagName === 'br') {
          nodes.push(null);
          text += '\n';
        } else {
          walk(child.children);
        }
      } else if (child.type === 'raw') {
        nodes.push(null);
        text += OPAQUE;
      }
    }
  };
  walk(heading.children);
  return { nodes, text };
}

/**
 * Rehype plugin: typesets the text of paragraphs, list items, table cells and
 * definitions. The text of a block is joined across its inline elements, so
 * a quote pairs across `<em>`. Attributes, code, raw HTML, image text and
 * elements marked `data-typography="off"` are never changed.
 *
 * Headings (h1 to h6) are typeset too. With `headings: locale` (the default)
 * the heading case of the locale applies, and each changed heading is reported
 * to `onHeadingChanges`.
 *
 * `initial` says that the text is one that may open with an initial (a post
 * body); the `initials` setting then marks it.
 *
 * @param {{ settings: Pick<TypographySettings, 'enabled' | 'locale' | 'dashStyle'> & Partial<Pick<TypographySettings, 'headings' | 'keep' | 'hanging' | 'hangLines' | 'initials' | 'widows'>>, initial?: boolean, plain?: boolean, file?: string, lineOffset?: number, onWarnings?: (warnings: TypographyWarning[]) => void, onHeadingChanges?: (changes: HeadingChange[]) => void }} options
 * @returns {(tree: import('hast').Root) => void}
 */
export function rehypeTypography({ settings, initial = false, plain = false, file, lineOffset = 0, onWarnings, onHeadingChanges }) {
  return (tree) => {
    /** @type {TypographyWarning[]} */
    const warnings = [];
    /** @type {HeadingChange[]} */
    const headingChanges = [];
    if (settings.enabled !== false) {
      const rules = resolveRules(settings.locale);
      const options = { rules, dashStyle: settings.dashStyle, plain };
      const keepWidows = !plain && settings.widows === true;
      const keepHanging = !plain && settings.hanging === true;
      const keepLineHanging = keepHanging && settings.hangLines === true;

      /** @type {Entry[][]} Runs flushed for the block being typeset. */
      let runs = [];

      /**
       * @param {Entry[]} run
       * @param {import('hast').Element} block
       */
      const flush = (run, block) => {
        runs.push(run);
        if (run.every((entry) => entry.node === null)) return;
        const { segments, unpaired } = typesetSegments(run.map((entry) => entry.text), options);
        run.forEach((entry, i) => {
          if (entry.node) {
            const value = /** @type {string} */ (segments[i]);
            entry.node.value = plain ? value.replace(/[\u00A0\u202F]/g, ' ') : value;
            entry.text = entry.node.value;
          }
        });
        for (const quote of unpaired) {
          const entry = /** @type {Entry} */ (run[quote.segment]);
          const start = (entry.node?.position ?? block.position)?.start;
          const line =
            start === undefined
              ? undefined
              : start.line + lineOffset + (entry.text.slice(0, quote.index).split('\n').length - 1);
          warnings.push({ file, line, char: quote.char, message: `unpaired quote ${quote.char}` });
        }
      };

      /**
       * @param {import('hast').Element} block
       */
      const typesetBlock = (block) => {
        runs = [];
        /** @type {Entry[]} */
        let run = [];
        /** @param {import('hast').ElementContent[]} children */
        const collect = (children) => {
          for (const child of children) {
            if (child.type === 'text') {
              run.push({ node: child, text: child.value });
            } else if (child.type === 'element') {
              if (BOUNDARIES.has(child.tagName)) {
                flush(run, block);
                run = [];
              } else if (child.tagName === 'br') {
                run.push({ node: null, text: '\n' });
              } else if (isOff(child) || isBareLink(child) || child.tagName === 'img' || child.tagName === 'input') {
                run.push({ node: null, text: OPAQUE });
              } else {
                collect(child.children);
              }
            } else if (child.type === 'raw') {
              run.push({ node: null, text: OPAQUE });
            }
          }
        };
        collect(block.children);
        flush(run, block);
        if (HEADINGS.has(block.tagName) && settings.headings !== 'keep') caseHeading(block);
        if (!TEXT_BLOCKS.has(block.tagName)) return;
        if (keepWidows) joinWidows(runs);
        if (keepHanging) hangFirst(block);
        if (keepLineHanging) markLineHangs(block);
      };

      /**
       * Joins the last two words of the last run that holds text, across inline elements.
       *
       * @param {Entry[][]} blockRuns
       */
      const joinWidows = (blockRuns) => {
        const run = blockRuns.findLast((r) => r.some((entry) => entry.node && /\S/u.test(entry.text)));
        if (!run) return;
        const current = (/** @type {Entry} */ entry) => (entry.node ? entry.node.value : entry.text);
        const text = run.map(current).join('');
        const joined = widows(text);
        if (joined === text) return;
        let offset = 0;
        for (const entry of run) {
          const length = current(entry).length;
          if (entry.node) entry.node.value = joined.slice(offset, offset + length);
          offset += length;
        }
      };

      /**
       * Applies the heading case of the locale to a typeset heading.
       *
       * @param {import('hast').Element} heading
       */
      const caseHeading = (heading) => {
        const { nodes, text } = headingText(heading);
        const result = headingCase(text, { rules, keep: settings.keep ?? [] });
        // The case rule keeps the length of the text; if it did not, leave the heading as it is.
        if (!result.changed || result.text.length !== text.length) return;
        let offset = 0;
        for (const node of nodes) {
          const length = node ? node.value.length : 1;
          if (node) node.value = result.text.slice(offset, offset + length);
          offset += length;
        }
        const start = heading.position?.start;
        headingChanges.push({
          file,
          line: start === undefined ? undefined : start.line + lineOffset,
          before: text.replaceAll(OPAQUE, ''),
          after: result.text.replaceAll(OPAQUE, ''),
        });
      };

      visit(tree, 'element', (node) => {
        if (isOff(node)) return SKIP;
        if (BLOCKS.has(node.tagName)) typesetBlock(node);
        return undefined;
      });
      if (initial && !plain && settings.initials === true) markInitial(tree);
    }
    onWarnings?.(warnings);
    onHeadingChanges?.(headingChanges);
  };
}
