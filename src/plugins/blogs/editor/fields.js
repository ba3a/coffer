/**
 * The fields of the post form under **More fields**: every key of a post that
 * the main fields do not have. A key that is added to `POST_FIELDS` is in the
 * form at once. `images:` is not: the deck sets it for each picture.
 */

import { CAMERA_POLICIES, LOCATION_POLICIES, TYPOGRAPHY_CHOICES, TYPOGRAPHY_KEYS } from '../../api.js';
import { POST_FIELDS } from '../fields.js';

/** The keys that the main fields of the form have. */
const MAIN = ['title', 'date', 'tags', 'summary', 'draft'];

/** What the form shows in another way than the check of the build. @type {Record<string, Partial<import('../../api.js').EditorField>>} */
const SHOWN = {
  location: { type: 'enum', values: [...LOCATION_POLICIES] },
  camera: { type: 'enum', values: [...CAMERA_POLICIES] },
  // A map is there unless the post says `false`.
  map: { default: true },
};

/** @param {string} key @returns {import('../../api.js').CreateField} */
function typographyField(key) {
  const label = `editor.typography.${key}`;
  if (key === 'locale') return { key, type: 'string', label };
  if (key === 'keep') return { key, type: 'list', of: 'string', label };
  const values = /** @type {Record<string, string[]>} */ (TYPOGRAPHY_CHOICES)[key];
  return values === undefined ? { key, type: 'boolean', label } : { key, type: 'enum', values: [...values], label };
}

/** @type {readonly import('../../api.js').EditorField[]} */
export const EXTRA_FIELDS = Object.freeze([
  ...POST_FIELDS.filter(({ key }) => !MAIN.includes(key)).map((spec) => ({ ...spec, label: `editor.field.${spec.key}`, ...SHOWN[spec.key], extra: true })),
  // Without the key every track beside the post is shown, so an emptied list must not remove it.
  { key: 'tracks', type: 'list', of: 'string', label: 'editor.field.tracks', extra: true, keepEmpty: true },
  { key: 'typography', type: 'group', fields: TYPOGRAPHY_KEYS.map(typographyField), label: 'editor.field.typography', extra: true },
]);
