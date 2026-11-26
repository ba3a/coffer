import { Annotation, EditorState, Transaction } from '@codemirror/state';
import { EditorView, drawSelection, highlightActiveLine, keymap } from '@codemirror/view';
import { defaultKeymap, history, historyKeymap } from '@codemirror/commands';
import { defaultHighlightStyle, syntaxHighlighting } from '@codemirror/language';
import { markdown } from '@codemirror/lang-markdown';
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search';
import { commentExtensions } from './comments.js';
import { cursorPosition } from './problems.js';
import { smallestChange } from './front-matter.js';
import { hasFiles } from './deck.js';
import { blockInsertion } from './insert.js';

const replaced = Annotation.define();

/**
 * Stops CodeMirror from reading a dropped file as text. The event is not
 * stopped, so the deck still receives it from the document.
 *
 * @param {{ dataTransfer?: { types?: ArrayLike<string> } | null, preventDefault(): void }} event
 * @returns {boolean} True when CodeMirror must skip the event.
 */
export function skipFileDrop(event) {
  if (!hasFiles(event.dataTransfer)) return false;
  event.preventDefault();
  return true;
}

/**
 * The extensions of the Markdown pane. Nothing here changes typed text: no
 * bracket or quote pairing, no smart quotes, no dash or ellipsis conversion.
 *
 * @returns {import('@codemirror/state').Extension[]}
 */
export function sourceExtensions() {
  return [
    history(),
    drawSelection(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    syntaxHighlighting(defaultHighlightStyle, { fallback: true }),
    markdown(),
    ...commentExtensions(),
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ spellcheck: 'true', 'aria-label': 'Markdown source' }),
    keymap.of([...searchKeymap, ...historyKeymap, ...defaultKeymap]),
  ];
}

/**
 * A state for the pane. The document keeps its text byte for byte.
 *
 * @param {string} doc
 * @param {import('@codemirror/state').Extension[]} [extra]
 * @returns {EditorState}
 */
export function createSourceState(doc, extra = []) {
  return EditorState.create({
    doc,
    extensions: [EditorState.lineSeparator.of('\n'), ...sourceExtensions(), ...extra],
  });
}

/**
 * Mounts the pane.
 *
 * @param {object} options
 * @param {import("@codemirror/view").EditorViewConfig["parent"]} options.parent
 * @param {string} options.doc
 * @param {(text: string) => void} options.onChange Called with the whole text after each edit by the user.
 * @param {() => void} [options.onBlur]
 * @param {import('@codemirror/state').Extension[]} [options.extensions]
 */
export function mountSource({ parent, doc, onChange, onBlur, extensions = [] }) {
  const view = new EditorView({
    parent,
    state: createSourceState(doc, [
      EditorView.updateListener.of((update) => {
        if (update.docChanged && !update.transactions.some((tr) => tr.annotation(replaced))) {
          onChange(update.state.doc.toString());
        }
      }),
      EditorView.domEventHandlers({
        drop: skipFileDrop,
        dragover: skipFileDrop,
        blur: () => {
          onBlur?.();
        },
      }),
      ...extensions,
    ]),
  });
  return {
    view,
    /** @returns {string} */
    getText: () => view.state.doc.toString(),
    /**
     * Replaces the whole text from outside (the disk version). It is not
     * reported as an edit and not an undo step.
     *
     * @param {string} text
     */
    setText(text) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: text },
        annotations: [replaced.of(true), Transaction.addToHistory.of(false)],
      });
    },
    /**
     * Replaces the whole text as an edit of the user: it is reported, saved and
     * one undo step. Only the part that differs changes, so the cursor stays.
     *
     * @param {string} text
     */
    replaceText(text) {
      const change = smallestChange(view.state.doc.toString(), text);
      if (change.from === change.to && change.insert === '') return;
      view.dispatch({ changes: change, userEvent: 'input.front-matter' });
    },
    /**
     * Replaces the text with one the server already saved (after a rename). It
     * is not reported as an edit and not an undo step; only the part that
     * differs changes, so the cursor stays.
     *
     * @param {string} text
     */
    setSavedText(text) {
      const change = smallestChange(view.state.doc.toString(), text);
      if (change.from === change.to && change.insert === '') return;
      view.dispatch({ changes: change, annotations: [replaced.of(true), Transaction.addToHistory.of(false)] });
    },
    /**
     * Inserts a block as its own paragraph at the cursor. One edit, one undo step.
     *
     * @param {string} block
     */
    insertBlock(block) {
      const change = blockInsertion(view.state.doc.toString(), view.state.selection.main.head, block);
      view.dispatch({
        changes: { from: change.from, to: change.to, insert: change.insert },
        selection: { anchor: change.cursor },
        scrollIntoView: true,
        userEvent: 'input.insert-image',
      });
      view.focus();
    },
    focus: () => view.focus(),
    /**
     * Moves the cursor to a place of the text and shows it.
     *
     * @param {number} line 1-based.
     * @param {number} [column] 1-based.
     */
    goTo(line, column) {
      const at = cursorPosition(view.state.doc, line, column);
      view.dispatch({ selection: { anchor: at }, effects: EditorView.scrollIntoView(at, { y: 'center' }) });
      view.focus();
    },
  };
}
