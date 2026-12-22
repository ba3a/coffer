/**
 * The classes of the spans that hanging punctuation adds. Surfaces without the
 * theme stylesheet, such as feeds, remove the spans of every class listed here.
 */
export const HANG = Object.freeze({
  /** A mark that starts a block. */
  block: 'hang',
  /** A mark that can start a line inside a block. */
  line: 'hang-l',
});

/** @type {readonly string[]} */
export const HANG_CLASSES = Object.freeze(Object.values(HANG));
