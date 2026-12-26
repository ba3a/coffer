/**
 * The documents the editor can show (specs/plugins.md, sections 11.2 and 11.3):
 * the `editor.kinds` of the enabled instances of a site. What a kind returns is
 * checked here, so that a wrong plugin is named, not half shown.
 */

import { isAbsolute, join, resolve } from 'node:path';

import { FIELD_TYPES, NOT_ITEMS, isBlankValue, validateFieldValue } from '../core/fields.js';
import { pluginFolders } from '../core/plugin-folders.js';
import { EditorInputError, NotFoundError, PluginError } from '../plugins/api.js';
import { BUILT_IN_PLUGINS, coreSettings, instancesOf } from '../plugins/builtin.js';
import { cacheName, ignoreRejection } from '../plugins/context.js';
import { Translator, loadPluginStrings } from '../render/i18n.js';
import { fitsAmountsText, readAmounts, repeatedNameMessage, repeatedNames } from './amounts.js';
import { UnsafePathError, assertSafeName } from './safe-path.js';

/**
 * The members of a field of the create form. The form and `createKindDocument`
 * apply each one; any other member is refused. The type check fails when
 * `CreateField` gets a member that is not here.
 *
 * @type {Record<keyof import('../plugins/api.js').CreateField, true>}
 */
const CREATE_FIELD_MEMBERS = { key: true, type: true, required: true, default: true, values: true, of: true, name: true, label: true, placeholder: true };

/** The members of a field of the front-matter form, checked in the same way. @type {Record<keyof import('../plugins/api.js').EditorField, true>} */
const EDITOR_FIELD_MEMBERS = { ...CREATE_FIELD_MEMBERS, first: true, extra: true, keepEmpty: true, repeat: true, fields: true };

/** The types of the fields of a group. */
const GROUP_TYPES = ['string', 'number', 'boolean', 'enum', 'list'];

/** The keys of the fields of a form. */
const FIELD_KEY = /^[a-zA-Z][a-zA-Z0-9_]*$/;

/** The types that the form shows in a text area, so that line breaks stay. */
export const MULTILINE_TYPES = new Set(['text', 'markdown', 'amounts']);

/**
 * An entry of a list, as the host gives it. `refusal` says why the editor cannot
 * open a document; unlike `error`, the document itself is not at fault.
 *
 * @typedef {import('../plugins/api.js').EditorEntry & { refusal?: string }} ListedEntry
 */

/**
 * One kind of one instance, with what its functions get bound.
 *
 * @typedef {object} KindTarget
 * @property {string} plugin
 * @property {string} instance The id of the instance.
 * @property {string} kind
 * @property {string} label
 * @property {any} options The options of the instance.
 * @property {boolean} canCreate
 * @property {() => ListedEntry[]} list
 * @property {(id: string) => import('../plugins/api.js').EditorDocument} locate
 * @property {() => import('../plugins/api.js').CreateField[]} createFields
 * @property {(input: { title: string, values: Record<string, unknown> }) => { id: string }} create
 * @property {readonly string[]} roots The content folder and the folder of the configuration file.
 * @property {(id: string) => import('../plugins/api.js').EditorField[]} fields The front-matter form of a document.
 * @property {(id?: string) => Suggestions} suggestions What the controls offer, by field.
 * @property {((id: string, to: string) => { id: string, notes: string[] }) | undefined} rename
 * @property {string | null} coverField
 * @property {((id: string, text: string) => import('../plugins/api.js').EditorPolicy | null) | undefined} policy
 * @property {((id: string) => { id: string }) | undefined} convert
 * @property {(id: string) => import('../plugins/api.js').PublishCheck[]} publishChecks
 */

/** @typedef {Record<string, { value: string, label?: string }[]>} Suggestions */

/** @typedef {{ plugins?: readonly import('../plugins/api.js').Plugin[], pluginDirs?: ReadonlyMap<string, string> }} KindConfig */

/**
 * @typedef {object} KindOptions
 * @property {Record<string, any>} site The normalized site.
 * @property {KindConfig} [config] The configuration, for its loaded plugins.
 * @property {string} root Folder of the configuration file.
 * @property {string} [outDir] Output folder of the site in the dev build (default `dist/{id}` below `root`).
 * @property {Date} [now]
 */

/**
 * @param {KindOptions} options
 * @returns {KindTarget[]} In the order of the instances, then of the kinds of the plugin.
 */
export function editorKinds({ site, config, root, outDir, now = new Date() }) {
  const plugins = config?.plugins ?? BUILT_IN_PLUGINS;
  const instances = instancesOf(site);
  const settings = coreSettings(site, plugins);

  return instances.flatMap((instance) => {
    const plugin = plugins.find((candidate) => candidate.name === instance.plugin);
    return Object.entries(plugin?.editor.kinds ?? {}).map(([name, kind]) => {
      const ectx = () =>
        Object.freeze({
          site: settings,
          instance: Object.freeze({ ...instance }),
          paths: Object.freeze({
            configDir: root,
            contentDir: site.contentDir,
            outDir: outDir ?? resolve(root, 'dist', site.id ?? ''),
            cacheDir: join(root, '.cache', 'plugins', cacheName(site.id, instance.plugin, instance.id)),
          }),
          mode: Object.freeze({ drafts: true, now: new Date(now), dev: true, edit: true }),
        });
      /** @type {(problem: string) => never} */
      const fail = (problem) => {
        throw new PluginError(`plugin "${instance.plugin}": the editor kind "${name}": ${problem}`);
      };
      /** @param {unknown} result @param {string} of */
      const synchronous = (result, of) => {
        if (typeof (/** @type {any} */ (result)?.then) === 'function') {
          ignoreRejection(result);
          fail(`${of} must not be async`);
        }
        return /** @type {any} */ (result);
      };
      /** @param {unknown} made @param {string} of @returns {{ id: string }} */
      const madeId = (made, of) => {
        const { id } = /** @type {any} */ (made) ?? {};
        if (typeof id !== 'string' || id === '') fail(`${of} must return { id }`);
        const problem = nameProblem(id);
        if (problem !== undefined) fail(`${of}: ${problem}`);
        return { id };
      };
      const { policy, convert, publishChecks, rename, suggestions } = kind;
      /** @returns {string | null} */
      const coverField = () => {
        if (typeof kind.cover !== 'function') return kind.cover?.field ?? null;
        const cover = synchronous(kind.cover(ectx()), 'cover');
        if (cover === undefined) return null;
        if (typeof cover?.field !== 'string' || !FIELD_KEY.test(cover.field)) fail('cover must return { field } or undefined');
        return cover.field;
      };
      return {
        plugin: instance.plugin,
        instance: instance.id,
        kind: name,
        label: kind.label,
        options: instance.options,
        canCreate: kind.create !== undefined,
        roots: [root, site.contentDir].filter((folder) => typeof folder === 'string'),
        /** @param {string} id */
        fields: (id) => checkFields(synchronous(kind.fields(ectx(), id), 'fields'), fail, 'fields'),
        suggestions: (id) => (suggestions === undefined ? {} : checkSuggestions(synchronous(suggestions(ectx(), id), 'suggestions'), fail)),
        rename:
          rename === undefined
            ? undefined
            : (/** @type {string} */ id, /** @type {string} */ to) => {
                const made = synchronous(rename(ectx(), id, to), 'rename');
                const { notes = [] } = made ?? {};
                if (!isTexts(notes)) fail('rename: "notes" must be a list of strings');
                return { ...madeId(made, 'rename'), notes };
              },
        coverField: coverField(),
        policy:
          policy === undefined ? undefined : (/** @type {string} */ id, /** @type {string} */ text) => checkPolicy(synchronous(policy(ectx(), id, text), 'policy'), fail),
        convert: convert === undefined ? undefined : (/** @type {string} */ id) => madeId(synchronous(convert(ectx(), id), 'convert'), 'convert'),
        publishChecks: (id) =>
          publishChecks === undefined ? [] : checkPublishChecks(synchronous(publishChecks(ectx(), id), 'publishChecks'), fail),
        list: () => checkEntries(synchronous(kind.list(ectx()), 'list'), fail, `plugin "${instance.plugin}": the editor kind "${name}"`),
        /** @param {string} id */
        locate: (id) => {
          assertSafeName(id);
          return checkDocument(synchronous(kind.locate(ectx(), id), 'locate'), fail);
        },
        createFields: () =>
          kind.createFields === undefined
            ? []
            : /** @type {import('../plugins/api.js').CreateField[]} */ (checkFields(synchronous(kind.createFields(ectx()), 'createFields'), fail, 'createFields')),
        /** @param {{ title: string, values: Record<string, unknown> }} input */
        create: (input) => {
          if (kind.create === undefined) throw new NotFoundError(`The kind "${name}" cannot create a document.`);
          return madeId(synchronous(kind.create(ectx(), input), 'create'), 'create');
        },
      };
    });
  });
}

/**
 * Where an old editing address leads: the first plugin whose `editor.redirect`
 * names a kind of one of its instances. The answer is checked, and can lead
 * only to a document that its kind locates.
 *
 * @param {readonly import('../plugins/api.js').Plugin[]} plugins
 * @param {KindTarget[]} targets
 * @param {string[]} segments The address below `/__coffer/edit/`, decoded.
 * @returns {{ target: KindTarget, id: string } | undefined}
 * @throws {NotFoundError | UnsafePathError | PluginError}
 */
export function redirectTarget(plugins, targets, segments) {
  for (const plugin of plugins) {
    const to = /** @type {any} */ (plugin.editor.redirect?.([...segments]));
    if (to === undefined) continue;
    if (typeof to?.then === 'function') ignoreRejection(to);
    const { instance, kind, id } = to ?? {};
    if (![instance, kind, id].every((part) => typeof part === 'string')) {
      throw new PluginError(`plugin "${plugin.name}": "editor.redirect" must return { instance, kind, id } or undefined, and not be async`);
    }
    const target = targets.find((other) => other.plugin === plugin.name && other.instance === instance && other.kind === kind);
    if (target === undefined) continue;
    target.locate(id);
    return { target, id };
  }
  return undefined;
}

/**
 * Creates a document. A key or value the kind does not ask for is refused, not
 * dropped. The values reach `create` as their field types say.
 *
 * @param {KindTarget[]} targets
 * @param {Record<string, unknown>} data `{ plugin, instance, kind, title, values? }`.
 * @param {(plugin: string, instance: string, kind: string) => string | undefined} [missing] The message for an instance that is not there.
 * @returns {{ target: KindTarget, id: string }}
 * @throws {EditorInputError | NotFoundError}
 */
export function createKindDocument(targets, data, missing = () => undefined) {
  const { plugin, instance, kind, title, values = {}, ...others } = data;
  const extra = Object.keys(others);
  if (extra.length > 0) throw new EditorInputError(extra.map((key) => `"${key}" is not a key of the body.`));
  for (const [name, value] of Object.entries({ plugin, instance, kind, title })) {
    if (typeof value !== 'string') throw new EditorInputError([`The body needs "${name}" as a string.`]);
  }
  if (typeof values !== 'object' || values === null || Array.isArray(values)) throw new EditorInputError(['"values" must be an object.']);
  const target = targets.find((other) => other.plugin === plugin && other.instance === instance && other.kind === kind);
  if (target === undefined || !target.canCreate) {
    const gone = target === undefined ? missing(/** @type {string} */ (plugin), /** @type {string} */ (instance), /** @type {string} */ (kind)) : undefined;
    throw new NotFoundError(gone ?? `Nothing of the kind "${kind}" can be created in "${instance}" of "${plugin}".`);
  }
  const fields = target.createFields();
  const asked = new Set(fields.map((field) => field.key));
  const unknown = Object.keys(values).filter((key) => !asked.has(key));
  if (unknown.length > 0) throw new EditorInputError(unknown.map((key) => `"${key}" is not a field of a new document.`));
  const read = readValues(fields, /** @type {Record<string, unknown>} */ (values));
  return { target, id: target.create({ title: /** @type {string} */ (title), values: read }).id };
}

/**
 * The values of a new document: the default of a field without a value, each
 * value in the type of its field, and no required field left empty.
 *
 * An empty string or `null` stays as given: the field was left empty.
 *
 * @param {import('../plugins/api.js').CreateField[]} fields
 * @param {Record<string, unknown>} given
 * @returns {Record<string, unknown>}
 * @throws {EditorInputError}
 */
function readValues(fields, given) {
  /** @type {string[]} */
  const problems = [];
  const values = { ...given };
  for (const field of fields) {
    const { key } = field;
    let value = Object.hasOwn(given, key) ? given[key] : undefined;
    if (value === undefined && field.default !== undefined) value = structuredClone(field.default);
    else if (value !== undefined && value !== null && value !== '') {
      const read = field.type === 'list' ? readList(field, value) : field.type === 'amounts' ? readAmountsValue(value) : readScalar(field.type, field, value);
      if ('problem' in read) {
        problems.push(`"${key}" ${read.problem}.`);
        continue;
      }
      value = read.value;
    }
    if (field.required && (value === undefined || value === null || isBlankValue(field, value))) problems.push(`"${key}" is required.`);
    if (value !== undefined) values[key] = value;
  }
  if (problems.length > 0) throw new EditorInputError(problems);
  return values;
}

/**
 * @param {string} type The type of the field, or of an item of its list.
 * @param {import('../plugins/api.js').CreateField} field
 * @param {unknown} value
 * @returns {{ value: unknown } | { problem: string }}
 */
function readScalar(type, field, value) {
  if (type === 'number') {
    if (typeof value === 'string' && value.trim() === '') return { value: '' };
    const number = typeof value === 'string' ? Number(value) : value;
    return Number.isFinite(number) ? { value: number } : { problem: 'must be a number' };
  }
  if (type === 'boolean') return typeof value === 'boolean' ? { value } : { problem: 'must be true or false' };
  if (typeof value !== 'string') return { problem: 'must be a string' };
  if (type === 'enum' && !field.values?.includes(value)) {
    return { problem: `must be one of ${field.values?.map((allowed) => `"${allowed}"`).join(', ')}` };
  }
  return { value };
}

/**
 * A list arrives as a list, or as the text of the form with commas between the
 * items.
 *
 * @param {import('../plugins/api.js').CreateField} field
 * @param {unknown} value
 * @returns {{ value: unknown[] } | { problem: string }}
 */
function readList(field, value) {
  const of = field.of ?? 'string';
  const wrong = { problem: of === 'string' ? 'must be a list of strings or a string' : `must be a list of ${of} items or a string` };
  /** @type {unknown[]} */
  let items;
  if (Array.isArray(value)) items = value;
  else if (typeof value === 'string') {
    items = value.split(',').map((item) => item.trim()).filter((item) => item !== '');
    if (of === 'boolean') items = items.map((item) => (item === 'true' || item === 'false' ? item === 'true' : item));
  } else return wrong;
  const read = items.map((item) => readScalar(of, field, item));
  return read.every((item) => 'value' in item && item.value !== '') ? { value: read.map((item) => /** @type {{ value: unknown }} */ (item).value) } : wrong;
}

/**
 * Amounts arrive as a map, or as the text of the form with a line for each name.
 *
 * @param {unknown} value
 * @returns {{ value: unknown } | { problem: string }}
 */
function readAmountsValue(value) {
  const amounts = typeof value === 'string' ? readAmounts(value) : undefined;
  const read = amounts === undefined ? value : Object.fromEntries(amounts);
  const problems = [...repeatedNames(amounts ?? []).map(repeatedNameMessage), ...validateFieldValue({ type: 'amounts' }, read)];
  return problems.length === 0 ? { value: read } : { problem: `is wrong: ${problems.join('; ')}` };
}

/**
 * The UI strings of the editor, which is in English: the engine's, those of the
 * theme and those of the plugins.
 *
 * @param {{ theme?: string | null }} site
 * @param {KindConfig} [config]
 */
export function editorWords(site, config) {
  const folders = pluginFolders(config?.plugins ?? BUILT_IN_PLUGINS, config?.pluginDirs);
  return new Translator({ lang: 'en', themeDir: site.theme ?? null, pluginStrings: loadPluginStrings(folders) });
}

/**
 * What the texts of the editor call the documents of a kind and its instances:
 * the UI strings `{label}_noun` and `{label}_instance`. A kind that is not there,
 * or that has no such string, gives none.
 *
 * @param {{ theme?: string | null }} site
 * @param {KindConfig | undefined} config
 * @param {string} plugin
 * @param {string} kind
 * @returns {{ noun?: string, instance?: string }}
 */
export function kindWords(site, config, plugin, kind) {
  const kinds = (config?.plugins ?? BUILT_IN_PLUGINS).find((candidate) => candidate.name === plugin)?.editor.kinds ?? {};
  if (!Object.hasOwn(kinds, kind)) return {};
  const words = editorWords(site, config);
  const word = (/** @type {string} */ name) => (words.has(`${kinds[kind].label}_${name}`) ? words.t(`${kinds[kind].label}_${name}`) : undefined);
  return { noun: word('noun'), instance: word('instance') };
}

/**
 * The message for an address whose instance is not there, such as `Shelf "x" not found.`
 *
 * @param {Parameters<typeof kindWords>[0]} site
 * @param {KindConfig | undefined} config
 * @param {string} plugin
 * @param {string} instance
 * @param {string} kind
 * @returns {string | undefined} Undefined when the kind has no word for its instances.
 */
export function missingInstance(site, config, plugin, instance, kind) {
  const word = kindWords(site, config, plugin, kind).instance;
  return word === undefined ? undefined : `${word} "${instance}" not found.`;
}

/**
 * The name of the list page: that of the kinds when they share one.
 *
 * @param {readonly KindTarget[]} targets
 * @param {Translator} words
 * @returns {string}
 */
export function pageTitle(targets, words) {
  const titles = [...new Set(targets.map((target) => words.t(target.label)))];
  return titles.length === 1 ? titles[0] : 'Documents';
}

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isObject = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

/** @param {unknown} value */
const isText = (value) => value === undefined || typeof value === 'string';

/** @param {unknown} value */
const isTexts = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

/** @param {string} name @returns {string | undefined} Why the name is not one plain path segment. */
function nameProblem(name) {
  try {
    assertSafeName(name);
    return undefined;
  } catch (error) {
    if (error instanceof UnsafePathError) return error.message;
    throw error;
  }
}

/**
 * An entry whose id is not one plain segment stays in the list as it is, with a
 * `refusal`: the editor cannot open it.
 *
 * @param {unknown} entries
 * @param {(problem: string) => never} fail
 * @param {string} source The plugin and kind, for that reason.
 * @returns {ListedEntry[]}
 */
function checkEntries(entries, fail, source) {
  if (!Array.isArray(entries)) fail('list must return a list');
  for (const entry of /** @type {unknown[]} */ (entries)) {
    if (!isObject(entry)) fail('list: every entry must be an object');
    const { id, title, badge, updated, file, tags, error } = /** @type {Record<string, unknown>} */ (entry);
    if (typeof id !== 'string' || (id === '' && error === undefined)) fail('list: an entry needs an "id"');
    if (Object.hasOwn(entry, 'refusal')) fail(`list: the entry "${id}" has a "refusal", which only the editor sets`);
    if (error === undefined && typeof title !== 'string') fail(`list: the entry "${id}" needs a "title"`);
    if (![title, badge ?? undefined, updated, file, error].every(isText)) fail(`list: the entry "${id}" has a value that is not a string`);
    if (tags !== undefined && !isTexts(tags)) fail(`list: the "tags" of the entry "${id}" must be a list of strings`);
  }
  return /** @type {ListedEntry[]} */ (entries).map((entry) => {
    // A broken entry has no page anyway, and may have an empty id.
    const problem = entry.error === undefined ? nameProblem(entry.id) : undefined;
    return problem === undefined ? entry : { ...entry, refusal: `${source}: ${problem}` };
  });
}

/**
 * @param {unknown} document
 * @param {(problem: string) => never} fail
 * @returns {import('../plugins/api.js').EditorDocument}
 */
function checkDocument(document, fail) {
  if (!isObject(document)) fail('locate must return a document');
  const { file, mediaDir, pageUrl, surface, body, files } = /** @type {Record<string, unknown>} */ (document);
  for (const [name, value] of Object.entries({ file, mediaDir, surface })) {
    if (typeof value !== 'string' || value === '') fail(`locate: "${name}" must be a non-empty string`);
  }
  // A path of the dev server only: the preview frame loads it.
  // A browser removes tabs and line breaks from an address, so "/\t/host" is "//host".
  // eslint-disable-next-line no-control-regex
  if (typeof pageUrl !== 'string' || !/^\/(?![/\\])/.test(pageUrl) || /[\u0000-\u001f\u007f]/.test(pageUrl)) {
    fail('locate: "pageUrl" must be a path that starts with one "/" and has no control character');
  }
  if (body !== 'required' && body !== 'optional' && body !== 'none') fail('locate: "body" must be "required", "optional" or "none"');
  if (typeof files !== 'function') fail('locate: "files" must be a function');
  const { flat, root, check, warnings, titleSettings } = /** @type {Record<string, unknown>} */ (document);
  if (root !== undefined && (typeof root !== 'string' || !isAbsolute(root))) fail('locate: "root" must be an absolute path');
  for (const [name, value] of Object.entries({ check, warnings, titleSettings })) {
    if (value !== undefined && typeof value !== 'function') fail(`locate: "${name}" must be a function`);
  }
  if (flat !== undefined && typeof flat !== 'boolean') fail('locate: "flat" must be true or false');
  return /** @type {any} */ (document);
}

/**
 * @param {unknown} policy
 * @param {(problem: string) => never} fail
 * @returns {import('../plugins/api.js').EditorPolicy | null}
 */
function checkPolicy(policy, fail) {
  if (policy === null) return null;
  const { tags, tagPolicies, location, camera, images } = /** @type {Record<string, unknown>} */ (isObject(policy) ? policy : {});
  const setting = (/** @type {unknown} */ value) => value === null || typeof value === 'string';
  if (!isTexts(tags) || !(tagPolicies instanceof Map) || !setting(location) || !setting(camera) || !(images instanceof Map)) {
    fail('policy must return { tags, tagPolicies, location, camera, images } or null');
  }
  return /** @type {any} */ (policy);
}

/**
 * @param {unknown} given
 * @param {(problem: string) => never} fail
 * @returns {Suggestions}
 */
function checkSuggestions(given, fail) {
  if (!isObject(given)) fail('suggestions must return an object of lists');
  return Object.fromEntries(
    Object.entries(/** @type {Record<string, unknown>} */ (given)).map(([key, list]) => {
      if (!Array.isArray(list)) fail(`suggestions: "${key}" must be a list`);
      const values = /** @type {unknown[]} */ (list).map((item) => (typeof item === 'string' ? { value: item } : item));
      if (!values.every((item) => isObject(item) && typeof item.value === 'string' && item.value !== '' && isText(item.label))) {
        fail(`suggestions: every item of "${key}" must be a non-empty string, or an object of a "value" and a "label"`);
      }
      return [key, /** @type {{ value: string, label?: string }[]} */ (values)];
    }),
  );
}

/** The members of a `PublishCheck`. The type check fails when it gets one that is not here. */
const PUBLISH_CHECK_MEMBERS = /** @type {Record<keyof import('../plugins/api.js').PublishCheck, true>} */ ({
  refuse: true,
  title: true,
  draft: true,
  date: true,
});

/**
 * A member that the host does not know is refused, so that no check is skipped.
 *
 * @param {unknown} checks
 * @param {(problem: string) => never} fail
 * @returns {import('../plugins/api.js').PublishCheck[]}
 */
function checkPublishChecks(checks, fail) {
  if (!Array.isArray(checks)) fail('publishChecks must return a list');
  for (const check of Array.from(/** @type {unknown[]} */ (checks))) {
    // A member of a prototype would not be seen below.
    if (!isObject(check) || ![Object.prototype, null].includes(Object.getPrototypeOf(check))) {
      fail('publishChecks: every check must be a plain object');
    }
    const unknown = Reflect.ownKeys(/** @type {object} */ (check)).find((member) => !Object.hasOwn(PUBLISH_CHECK_MEMBERS, member));
    if (unknown !== undefined) fail(`publishChecks: a check has the unknown member "${String(unknown)}"`);
    const { refuse, title, draft, date } = /** @type {Record<string, unknown>} */ (check);
    if (refuse !== undefined && (typeof refuse !== 'string' || refuse.trim() === '')) fail('publishChecks: "refuse" must be a non-empty string');
    if (!isText(title)) fail('publishChecks: "title" must be a string');
    if (draft !== undefined && typeof draft !== 'boolean') fail('publishChecks: "draft" must be true or false');
    if (date !== undefined && (typeof date !== 'string' || Number.isNaN(Date.parse(date)))) fail('publishChecks: "date" must be an ISO 8601 date');
  }
  return /** @type {any} */ (checks);
}

/** @param {unknown} field */
const fallbackOf = (field) => /** @type {Record<string, unknown>} */ (field).default;

/** @param {unknown} type @returns {type is string} */
const isType = (type) => /** @type {readonly unknown[]} */ (FIELD_TYPES).includes(type);

/** An item that stays the same in the comma separated text of a list. @param {string} item */
const isListText = (item) => item !== '' && item === item.trim() && !/[,\r\n]/.test(item);

/**
 * Whether a default is a value of its field that the control keeps unchanged.
 *
 * @param {string} type
 * @param {string} item The type of the items of a list, else the type.
 * @param {string[] | undefined} values
 * @param {unknown} value
 */
function isDefault(type, item, values, value) {
  /** @param {unknown} one */
  const fits = (one) => {
    if (item === 'number') return Number.isFinite(one);
    if (item === 'boolean') return typeof one === 'boolean';
    if (typeof one !== 'string') return false;
    return item !== 'enum' || values?.includes(one) === true;
  };
  if (type === 'amounts') return validateFieldValue({ type }, value).length === 0 && fitsAmountsText(Object.entries(/** @type {object} */ (value)));
  if (type === 'list') return Array.isArray(value) && value.every((one) => fits(one) && (typeof one !== 'string' || isListText(one)));
  return fits(value) && (MULTILINE_TYPES.has(type) || typeof value !== 'string' || !/[\r\n]/.test(value));
}

/**
 * The fields of the form that creates a document, or of the front-matter form.
 *
 * @param {unknown} fields
 * @param {(problem: string) => never} fail
 * @param {'fields' | 'createFields'} from The member of the kind.
 * @returns {import('../plugins/api.js').EditorField[]}
 */
function checkFields(fields, fail, from) {
  const create = from === 'createFields';
  const members = create ? CREATE_FIELD_MEMBERS : EDITOR_FIELD_MEMBERS;
  if (!Array.isArray(fields)) fail(`${from} must return a list`);
  const keys = new Set();
  for (const field of /** @type {unknown[]} */ (fields)) {
    if (!isObject(field)) fail(`${from}: every field must be an object`);
    const { key, type, required, name, label, placeholder, values, of, first } = /** @type {Record<string, unknown>} */ (field);
    if (typeof key !== 'string' || !FIELD_KEY.test(key)) fail(`${from}: a "key" must match [a-zA-Z][a-zA-Z0-9_]*`);
    // The create form asks the title itself.
    if ((create && key === 'title') || keys.has(key)) fail(`${from}: the key "${key}" is asked twice`);
    if (!create && key === 'more') fail(`${from}: the key "more" is the name of the YAML box of the form`);
    keys.add(key);
    if (first !== undefined && typeof first !== 'boolean') fail(`${from}: "first" of "${key}" must be true or false`);
    const unknown = Object.keys(/** @type {object} */ (field)).find((member) => !Object.hasOwn(members, member));
    if (unknown !== undefined) fail(`${from}: "${key}" has the unknown member "${unknown}"`);
    const { fields: inner, extra, keepEmpty, repeat } = /** @type {Record<string, unknown>} */ (field);
    if (!isType(type) && (create || type !== 'group')) fail(`${from}: "${key}" has no known "type"`);
    if (extra !== undefined && typeof extra !== 'boolean') fail(`${from}: "extra" of "${key}" must be true or false`);
    if (keepEmpty !== undefined && (typeof keepEmpty !== 'boolean' || type !== 'list')) fail(`${from}: "keepEmpty" of "${key}" is for a "list" only, and must be true or false`);
    if (repeat !== undefined && (typeof repeat !== 'boolean' || type !== 'list')) fail(`${from}: "repeat" of "${key}" is for a "list" only, and must be true or false`);
    if ((type === 'group') !== (inner !== undefined)) fail(`${from}: "fields" of "${key}" is for a "group", which needs it`);
    if (type === 'group') {
      if (first === true || fallbackOf(field) !== undefined || placeholder !== undefined) fail(`${from}: the group "${key}" cannot have "first", "default" or "placeholder"`);
      const wrong = checkFields(inner, fail, 'fields').find((one) => !GROUP_TYPES.includes(one.type) || one.first !== undefined || one.extra !== undefined);
      if (wrong !== undefined) fail(`${from}: "${wrong.key}" cannot be a field of the group "${key}"`);
    }
    if (first === true && type === 'amounts') fail(`${from}: "first" of "${key}" is not for "amounts", because a value that the form cannot show keeps its place`);
    if (name !== undefined && (typeof name !== 'string' || name.trim() === '')) fail(`${from}: the "name" of "${key}" must be a non-empty string`);
    if (!isText(label) || !isText(placeholder)) fail(`${from}: the "label" and "placeholder" of "${key}" must be strings`);
    if (placeholder !== undefined && (type === 'boolean' || type === 'enum')) fail(`${from}: "${key}" is a ${type}, which has no "placeholder"`);
    if (required !== undefined && typeof required !== 'boolean') fail(`${from}: "required" of "${key}" must be true or false`);
    if (of !== undefined && (type !== 'list' || !isType(of) || NOT_ITEMS.includes(of))) {
      fail(`${from}: "of" of "${key}" is for a "list" only, and not "list", "markdown", "image" or "amounts"`);
    }
    const item = type === 'list' ? (of ?? 'string') : type;
    if (item === 'enum') {
      if (!isTexts(values) || /** @type {string[]} */ (values).length === 0 || /** @type {string[]} */ (values).includes('')) {
        fail(`${from}: "${key}" needs "values", a list of non-empty strings`);
      }
      if (type === 'list' && /** @type {string[]} */ (values).some((value) => !isListText(value))) {
        fail(`${from}: the "values" of the list "${key}" must have no comma, line break or outer space`);
      }
    } else if (values !== undefined) fail(`${from}: "values" of "${key}" is for an "enum" only`);
    const fallback = fallbackOf(field);
    if (fallback !== undefined && !isDefault(/** @type {string} */ (type), /** @type {string} */ (item), /** @type {string[]} */ (values), fallback)) {
      fail(`${from}: the "default" of "${key}" does not fit its type, or the form cannot show it`);
    }
  }
  return /** @type {any} */ (fields);
}
