import { fileURLToPath } from 'node:url';

import { CAROUSEL_DIRECTIVE } from '../markdown/directives/carousel.js';
import { MAP_DIRECTIVE } from '../markdown/directives/map.js';
import { README_DIRECTIVE } from '../markdown/directives/readme.js';
import { SEEK_DIRECTIVE, VIDEO_DIRECTIVE } from '../markdown/directives/video.js';
import { VERBATIM_DIRECTIVE } from '../typography/escapes.js';
import { resolveVideoRules } from '../video/rules.js';

/**
 * The directive names the Markdown engine defines. The editor takes them from
 * here, so a directive added to the engine is known to the editor at once.
 *
 * @returns {string[]}
 */
export function knownDirectiveNames() {
  return [
    ...new Set([
      CAROUSEL_DIRECTIVE,
      VIDEO_DIRECTIVE,
      VERBATIM_DIRECTIVE,
      MAP_DIRECTIVE,
      README_DIRECTIVE,
      SEEK_DIRECTIVE,
    ]),
  ];
}

/**
 * What the editor script needs to know about the engine.
 *
 * @typedef {object} EditorConfig
 * @property {string[]} directives
 * @property {readonly import('../video/rules.js').VideoRule[]} videoRules
 */

/**
 * @param {{ video?: import('../video/rules.js').SiteVideoConfig }} site
 * @returns {EditorConfig}
 */
export function editorConfig(site) {
  return {
    directives: knownDirectiveNames(),
    videoRules: resolveVideoRules(site.video ?? { load: 'click', fetchPreviews: false, builtinRules: true, rules: [], peertubeHosts: [] }),
  };
}

/**
 * The config as text that is safe inside a `<script type="application/json">`.
 *
 * @param {EditorConfig} config
 * @returns {string}
 */
export function configJson(config) {
  return JSON.stringify(config).replaceAll('<', '\\u003c');
}

/** The browser-safe engine modules the editor imports, by the name below `assets/engine/`. */
const ENGINE_FILES = Object.freeze({
  'urls.js': new URL('../video/urls.js', import.meta.url),
  'rules.js': new URL('../video/rules.js', import.meta.url),
  'slugify.js': new URL('../slugify.js', import.meta.url),
  'timecode.js': new URL('../video/timecode.js', import.meta.url),
});

/**
 * The file of an engine module the editor script may import. The request is
 * matched against a fixed list; no part of it is joined into a path.
 *
 * @param {string} rest The path below `assets/`, such as `engine/urls.js`.
 * @returns {string | undefined}
 */
export function findEngineFile(rest) {
  if (!rest.startsWith('engine/')) return undefined;
  const name = rest.slice('engine/'.length);
  return Object.hasOwn(ENGINE_FILES, name)
    ? fileURLToPath(ENGINE_FILES[/** @type {keyof typeof ENGINE_FILES} */ (name)])
    : undefined;
}
