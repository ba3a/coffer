/**
 * The front matter of a Markdown file: the block between two `---` lines at
 * its start.
 */

import { LineCounter } from 'yaml';

import { parseAuthorYaml } from './author-yaml.js';

/**
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isMapping(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/**
 * Splits a Markdown file into its front matter text and body.
 *
 * @param {string} text
 * @returns {{ yaml: string, body: string, bodyLine: number } | undefined} Undefined when the file has no front matter.
 */
function splitFrontMatter(text) {
  const source = text.replace(/^﻿/, '');
  const open = /^---[ \t]*\r?\n/.exec(source);
  if (open === null) return undefined;
  const rest = source.slice(open[0].length);
  const close = /^(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/m.exec(rest);
  if (close === null) return undefined;
  const yaml = rest.slice(0, close.index);
  const body = rest.slice(close.index + close[0].length);
  const lines = (yaml.match(/\n/g) ?? []).length;
  return { yaml, body, bodyLine: lines + 3 };
}

/**
 * Splits a Markdown file into its front matter, parsed, and its body.
 *
 * @param {string} file Path shown in error messages.
 * @param {string} text Whole content of the file.
 * @param {string[]} errors Receives one entry per problem.
 * @returns {{ data: Record<string, unknown>, body: string, bodyLine: number } | undefined} Undefined when problems were found.
 */
export function readFrontMatter(file, text, errors) {
  /** @param {string} field @param {string} message */
  const fail = (field, message) => {
    errors.push(`${file}: ${field}: ${message}`);
  };

  const parts = splitFrontMatter(text);
  if (parts === undefined) {
    fail(
      'front matter',
      'missing; the file must start with a "---" line and close the front matter with another "---" line',
    );
    return undefined;
  }

  const lineCounter = new LineCounter();
  const document = parseAuthorYaml(parts.yaml, { lineCounter, uniqueKeys: true });
  if (document.errors.length > 0) {
    for (const error of document.errors) {
      const line = error.linePos?.[0]?.line;
      const where = line === undefined ? '' : ` (line ${line + 1})`;
      const message = (error.message.split('\n')[0] ?? '')
        .replace(/ at line \d+, column \d+:?/, '')
        .trim();
      fail('front matter', `${message}${where}`);
    }
    return undefined;
  }
  const data = document.toJS();
  if (data !== null && !isMapping(data)) {
    fail('front matter', 'must be a mapping of keys to values');
    return undefined;
  }
  return { data: data ?? {}, body: parts.body, bodyLine: parts.bodyLine };
}
