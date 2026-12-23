import { Document, isPair, isScalar, parseDocument, visit } from 'yaml';

/** @param {string} text */
function parenthesesBalance(text) {
  let open = 0;
  for (const char of text) {
    if (char === '(') open += 1;
    else if (char === ')' && (open -= 1) < 0) return false;
  }
  return open === 0;
}

/**
 * A list as the text of one `[a, b]` value that {@link parseAuthorYaml} reads
 * back as the same list.
 *
 * @param {readonly unknown[]} values
 * @returns {string}
 */
export function authorFlowList(values) {
  const document = new Document(values);
  visit(document, {
    Scalar(_, node) {
      if (typeof node.value === 'string' && !parenthesesBalance(node.value)) node.type = 'QUOTE_DOUBLE';
    },
  });
  /** @type {import('yaml').YAMLSeq} */ (document.contents).flow = true;
  return document.toString({ flowCollectionPadding: false, lineWidth: 0 }).trimEnd();
}

/**
 * Parses a YAML file that an author writes.
 *
 * YAML splits a `[...]` or `{...}` collection at every comma, also a comma
 * inside parentheses: `[Tools (saws, planes)]` is the two valid texts
 * `Tools (saws` and `planes)`. So an unquoted text in such a collection with
 * unbalanced parentheses is added to the errors of the document.
 *
 * @param {string} source
 * @param {Parameters<typeof parseDocument>[1]} [options]
 * @returns {ReturnType<typeof parseDocument>}
 */
export function parseAuthorYaml(source, options = {}) {
  const document = parseDocument(source, options);
  if (document.errors.length > 0) return document;
  visit(document, {
    Collection(_, collection) {
      if (!collection.flow) return;
      for (const item of collection.items) {
        for (const node of isPair(item) ? [item.key, item.value] : [item]) {
          if (!isScalar(node) || node.type !== 'PLAIN' || typeof node.value !== 'string' || parenthesesBalance(node.value)) continue;
          const [start, end] = node.range ?? [0, 0];
          const before = source.slice(0, start).split('\n');
          const at = { line: before.length, col: (before.at(-1) ?? '').length + 1 };
          // As the parser does, name the position in the message only for pretty errors.
          const where = options.prettyErrors === false ? '' : ` at line ${at.line}, column ${at.col}`;
          const message = `"${node.value}" has an unbalanced parenthesis: YAML splits a [...] or {...} list at every comma, so put the whole text in quotes${where}`;
          document.errors.push(/** @type {any} */ ({ name: 'YAMLParseError', message, pos: [start, end], linePos: [at] }));
        }
      }
    },
  });
  return document;
}
