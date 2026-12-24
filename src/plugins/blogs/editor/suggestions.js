/** What the form of a post offers: the tags, series and languages in use, and the files beside the post. */

import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { TYPOGRAPHY_LOCALES, canonicalTag, normalizeTag, readFrontMatter } from '../../api.js';
import { listPostFiles } from '../posts.js';
import { loadSeriesMeta } from '../series.js';
import { loadTagMeta, tagPaths, tagSpellings } from '../tags.js';

/** @typedef {{ value: string, label?: string }} Suggestion */

/**
 * Runs a reader of a file that the author may have broken: the build reports that.
 *
 * @template T
 * @param {() => T} read
 * @param {T} fallback
 * @returns {T}
 */
function lenient(read, fallback) {
  try {
    return read();
  } catch {
    return fallback;
  }
}

/** @param {Map<string, number>} counts @param {string} key @param {number} [by] */
const count = (counts, key, by = 1) => counts.set(key, (counts.get(key) ?? 0) + by);

/**
 * @param {Map<string, number>} counts The posts by value.
 * @param {ReadonlyMap<string, { name: string | null }>} meta The display names by value.
 * @returns {Suggestion[]} By value, so that a tag is followed by the tags below it.
 */
function described(counts, meta) {
  return [...counts]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([value, posts]) => {
      const label = [meta.get(value)?.name, posts === 0 ? 'not used yet' : `${posts} ${posts === 1 ? 'post' : 'posts'}`].filter(Boolean).join(' \u00b7 ');
      return { value, label };
    });
}

/**
 * @param {import('../../api.js').EditorContext} ectx
 * @param {string} [postDir] The folder of the text of the post; none for a new post.
 * @returns {Record<string, Suggestion[]>}
 */
export function postSuggestions(ectx, postDir) {
  const { dir, lang } = ectx.instance.options;
  /** @type {Map<string, number>} */
  const tags = new Map();
  /** @type {string[]} */
  const written = [];
  /** @type {Map<string, number>} */
  const series = new Map();
  /** @type {Set<string>} */
  const langs = new Set([lang, ectx.site.lang].filter((tag) => typeof tag === 'string'));
  const tagMeta = lenient(() => loadTagMeta(dir).meta, new Map());
  const seriesMeta = lenient(() => loadSeriesMeta(dir).meta, new Map());
  // A name in `tags.yaml` or `series.yaml` is offered before a post uses it.
  for (const path of tagMeta.keys()) count(tags, path, 0);
  for (const slug of seriesMeta.keys()) count(series, slug, 0);

  for (const { file } of existsSync(dir) ? listPostFiles(dir, []) : []) {
    const data = lenient(() => readFrontMatter(file, readFileSync(file, 'utf8'), [])?.data, undefined) ?? {};
    const given = (Array.isArray(data.tags) ? data.tags : []).filter((tag) => typeof tag === 'string' && normalizeTag(tag) !== undefined);
    written.push(...given);
    const own = given.map((tag) => /** @type {string} */ (normalizeTag(tag)));
    // A post counts once for a tag, however many of its tags are below it, as on the tag pages.
    for (const path of new Set(own.flatMap(tagPaths))) count(tags, path);
    if (typeof data.series === 'string' && data.series.trim() !== '') count(series, data.series.trim().toLowerCase());
    const language = typeof data.lang === 'string' ? canonicalTag(data.lang.trim()) : undefined;
    if (language !== undefined) langs.add(language);
  }

  const spelled = tagSpellings(written);
  const names = new Intl.DisplayNames('en', { type: 'language' });
  const languages = [...new Set([...langs, ...TYPOGRAPHY_LOCALES])].map((value) => ({ value, label: lenient(() => names.of(value), undefined) ?? value }));
  const tracks = postDir === undefined ? [] : lenient(() => readdirSync(postDir), []).filter((name) => /\.gpx$/i.test(name) && !name.startsWith('.'));
  return {
    // As the posts write them, so that a chosen tag looks like the others.
    tags: described(tags, tagMeta).map(({ value, label }) => ({ value: spelled.get(value) ?? value, label })),
    series: described(series, seriesMeta),
    lang: languages,
    'typography.locale': languages,
    tracks: tracks.sort().map((value) => ({ value })),
  };
}
