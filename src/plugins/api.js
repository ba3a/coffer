/**
 * The plugin API (specs/plugins.md, section 5): everything a plugin may use of
 * coffer. Built-in plugins import nothing else of it.
 *
 * Plugins call `definePlugin` while modules are still loading, so this module
 * must be safe in an import cycle: no top-level code here may need another
 * module.
 */

import { SLOT_PROBLEM, isSlotName } from '../core/ids.js';

export {
  canonicalLang,
  checkUrlPath,
  isInsideDir,
  isMapping,
  isRealPathInside,
  isValidLinkUrl,
  readFlag,
  readList,
  readMapping,
  readPath,
  readString,
  readText,
  rejectUnknownKeys,
} from '../core/config-helpers.js';
export { parseDateValue, resolveNow } from '../core/dates.js';
export { BuildError, ListedError } from '../core/errors.js';
export {
  FIELD_TYPES,
  checkFieldSpec,
  fieldMessage,
  isBlankValue,
  unknownFieldKeys,
  unknownFieldMessage,
  validateFieldValue,
  validateFields,
} from '../core/fields.js';
export { readFrontMatter } from '../core/front-matter.js';
export { fileTypeOf, listItemFiles, readItems, sortItems } from '../core/items.js';
export { itemMediaLookup } from '../core/item-media.js';
export { fieldViews, itemTextsOnPage, renderItemTexts } from '../core/item-fields.js';
export { cardPicture, createFilePublisher } from '../core/item-files.js';
export { instanceTemplate, namedInstance, readFieldSpecs, readInstancePrefix, readItemsDir } from '../core/item-config.js';
export { convertItem, createItem, findItem, itemCreateFields, itemFormFields, itemPublishChecks, listItems, locateItem } from '../core/item-editor.js';
export { authorFlowList } from '../core/author-yaml.js';
export { fileForUrl, posix, writeOutput } from '../core/output.js';
export { PROJECTS_POST_FIELD, projectsNamedBy, unknownProjectMessage, validateProjects } from '../core/post-projects.js';
export { siteUrl } from '../render/templates.js';
export { ANIMATED_POSTER, addressPath } from '../core/text-media.js';
export { manifestVideoOf, withoutVideoPlaceholders } from '../core/videos.js';
export { FEED_FILE_NAME, absoluteUrl, createFeedEntry, excerptOf, feedUrlFor } from '../feeds.js';
export { IMAGE_EXTENSIONS } from '../images/defaults.js';
export { mediaKindOf } from '../media-content.js';
export { ImageError } from '../images/errors.js';
export { DOWNLOAD_FORMATS, imageFileUrl, stillStandIn } from '../images/pipeline.js';
export { PAGE_URL_NAME, firstPageAliases, pageUrl, paginate } from '../pagination.js';
export { BLOG_FILTER, SEARCH_DIR_NAME, SEARCH_URL_NAME, searchPageUrl } from '../search.js';
export { startServer } from '../serve.js';
export { SHARE_FILE_NAME, SHARE_SCRIPT, hashtagsFor, renderShareText, shareUrlFor } from '../share.js';
export { parseAuthorYaml } from '../core/author-yaml.js';
export { RESERVED_OUTPUT_NAMES } from '../core/urls.js';
export { loadTracks } from '../geo/gpx.js';
export { CAMERA_POLICIES, LOCATION_POLICIES, normalizeImageKey, readImageOverrides } from '../images/policy.js';
export { slugify } from '../slugify.js';
export { TYPOGRAPHY_CHOICES, TYPOGRAPHY_KEYS, canonicalTag, readTypographyInput, resolvePostTypography, resolveTypography } from '../typography/settings.js';
export { TYPOGRAPHY_LOCALES } from '../typography/rules/index.js';
export { typesetMeta, typesetTitle } from '../typography/title.js';
export { PROJECT_SLUG_RE, SLUG_RE, isTagWithin, normalizeTag, refusedTagMessage, spellTag } from '../core/tags.js';
export { basePathOf, withBasePath } from '../base-path.js';
export { UnsafePathError, assertInside, assertSafeName } from '../editor/safe-path.js';
export { ConvertError, convertToFolder } from '../editor/folderize.js';
export { moveDocument } from '../editor/move.js';
export { Translator, formatDate } from '../render/i18n.js';
export { checkReferenceConfig } from '../core/reference-config.js';
export { GlobError, compileGlob, matchGlob } from '../core/glob.js';
export { ALLOWED_SCHEMES, compact, decodeSafe, resolveInside, schemeOf } from '../core/repository-files.js';
export { DocsSourceError, checkDocsConfig, cleanRelativePath, describeFetched, fetchDocsSources, findExecutable, killTree, manifestDocs, planDocsFetch, tailOf } from '../core/sources.js';
export { MarkdownError } from '../markdown/render.js';
export { PROJECT_SCHEME, applyLinkRewrites, resolveProjectReference } from '../check/source-links.js';
export { withoutMapPlaceholders } from '../geo/post-maps.js';
export { shiftViewerIndexes } from '../viewer.js';
export { mapHtmlUrls } from '../html-urls.js';
export { inspectSvg } from '../images/svg.js';
export { README_PLACEHOLDER_ATTRIBUTE } from '../markdown/directives/readme.js';
export { MediaSizeError, assertMediaFileSize } from '../media-limit.js';
export { decodeEntities } from '../xml.js';

/** @typedef {import('../core/fields.js').FieldSpec} FieldSpec */
/** @typedef {import('../core/glob.js').CompiledGlob} CompiledGlob */
/** @typedef {import('../core/items.js').ItemFolder} ItemFolder */
/** @typedef {import('../core/items.js').FolderItem} FolderItem */
/** @typedef {import('../core/item-editor.js').ListedItem} ListedItem */
/** @typedef {import('../core/item-fields.js').FieldView} FieldView */
/** @typedef {import('../core/item-fields.js').ItemTexts} ItemTexts */
/** @typedef {import('../markdown/render.js').FoundLink} FoundLink */
/** @typedef {import('../core/reference-config.js').ReferenceConfig} ReferenceConfig */

/** Escapes text for HTML, in an element or in a quoted attribute. */
export { escapeXmlAttribute as escapeHtml } from '../xml.js';

/** The values of `apiVersion` that this coffer loads. */
export const PLUGIN_API_VERSIONS = Object.freeze([1]);

/** A plugin that is wrong, or that uses the API in a wrong way. */
export class PluginError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'PluginError';
  }
}

/** Thrown by `config` and `configAll` for a value of the configuration that is not valid. */
export class PluginConfigError extends PluginError {
  /**
   * @param {string} path Key path below the entry of the instance, such as `dir`; empty for the entry itself. The core adds
   *   the path of the entry. A path below `urls` for a subkey in `urlKeys`, such as `urls.cv`, is a path of the site.
   * @param {string} message
   */
  constructor(path, message) {
    super(message);
    this.name = 'PluginConfigError';
    this.path = path;
  }
}

/** Thrown by the editor kinds for a document that does not exist. */
export class NotFoundError extends Error {
  /**
   * @param {string} message
   */
  constructor(message) {
    super(message);
    this.name = 'NotFoundError';
  }
}

/** Thrown by `create` of an editor kind for input it refuses. The editor shows the messages. */
export class EditorInputError extends Error {
  /**
   * @param {string[]} errors At least one message.
   * @param {{ conflict?: boolean }} [options] `conflict` for a document that exists already (status 409, else 400).
   */
  constructor(errors, { conflict = false } = {}) {
    super(errors.join('\n'));
    this.name = 'EditorInputError';
    this.errors = errors;
    this.status = conflict ? 409 : 400;
  }
}

/**
 * @typedef {object} SurfaceOptions How a text of a surface shows media (section 8).
 * @property {false} [text] `false` for a file that is not a text, such as a cover; it then has no other option.
 * @property {boolean} [viewer] Whether the images of the text open in the viewer of the page.
 * @property {boolean} [followsPageImage] Whether the page always shows a picture before the text.
 * @property {boolean} [plain] Whether the loader of the file accepts plain Markdown only.
 * @property {string | null} [notConvertible] Why no image of the text can be shown as a video.
 */

/**
 * @typedef {object} ServiceUse
 * @property {string} name
 * @property {boolean} [optional] Whether the plugin also works when no plugin provides the service.
 */

/** @typedef {(ctx: any) => unknown} PluginHook A step of the build for one instance; may be async. */

/**
 * A command of the CLI (section 12). The key of a command of a built-in plugin is its name; an external plugin's
 * command is named `{plugin} {key}`.
 *
 * @typedef {object} PluginCommand
 * @property {string} usage What `coffer help` shows: the first line holds the arguments after the name (it may be
 *   empty), each further line a line of the description.
 * @property {(args: string[]) => any} parse Gets the arguments after the name. Returns the options of `run`, or
 *   `{ error }` for a usage error. `options.configPath` is the configuration file that `ctx` reads.
 * @property {(options: any, io: any, ctx: import('./commands.js').CommandContext) => any} run Returns the exit code;
 *   nothing means 0. A thrown `ListedError` or `ConfigError` is printed, and the exit code is 1.
 */

/**
 * The routes of a plugin in `coffer dev`, below `/__coffer/{plugin}/`. A path starts with "/"; one that ends in
 * "/*" answers every address below it. `get` also answers HEAD.
 *
 * @typedef {Readonly<Record<'get' | 'post' | 'put' | 'delete',
 *   (path: string, handler: (request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, url: URL) => unknown) => void>>} DevRouter
 */

/**
 * What the functions of an editor kind get (`ectx`).
 *
 * @typedef {object} EditorContext
 * @property {Readonly<Record<string, any>>} site The core settings of the site, as `ctx.site`.
 * @property {Readonly<{ plugin: string, id: string, options: any }>} instance
 * @property {Readonly<{ configDir: string, contentDir: string, outDir: string, cacheDir: string }>} paths As `ctx.paths`, of the dev build.
 * @property {Readonly<{ drafts: boolean, now: Date, dev: boolean, edit: boolean }>} mode As `ctx.mode`, of the dev build.
 */

/**
 * One row of the list page. An entry that cannot be read has `error`.
 *
 * @typedef {object} EditorEntry
 * @property {string} id One plain path segment; it may be empty only with `error`.
 * @property {string} [title] Required without `error`.
 * @property {string | null} [badge] Such as "Draft".
 * @property {string} [updated] ISO 8601; the list shows its date.
 * @property {string} [file] The file, relative to the folder of the configuration file.
 * @property {string[]} [tags] Shown, and found by the filter of the list.
 * @property {string} [error] What is wrong with the document.
 */

/**
 * @typedef {object} EditorDocument
 * @property {string} file The Markdown file with front matter.
 * @property {string} mediaDir Where uploads go: the folder of the file, or one below it, that belongs to this document only.
 * @property {boolean} [flat] The file has no folder of its own for media; `convert` of the kind gives it one.
 * @property {string} pageUrl The page in the dev build, with the base path of the site.
 * @property {string} surface Its media surface, as the plugin declares it.
 * @property {'required' | 'optional' | 'none'} body `none` hides the Markdown pane.
 * @property {() => string[]} files What Publish commits: absolute paths of files and folders. Each is `file`, or in
 *   `mediaDir` of a document that is not flat. Together they hold `file`. Not async.
 * @property {string} [root] The folder that must hold `file`, links followed, when the configuration may put it outside
 *   the project. Without it `file` must be in the content folder or the folder of the configuration.
 * @property {(text: string) => string[]} [check] The problems of a text of the document. It may run after the file is
 *   gone. Without it the editor reports YAML errors and the problems of
 *   `validateFields` with its fields.
 * @property {(text: string) => string[]} [warnings] What the author should know about a text that has no error for it,
 *   such as a key without an effect. The form shows them beside their fields. They do not stop Publish. Not async.
 * @property {(text: string) => { title?: string, lang?: string, typography?: object } | null} [titleSettings] What the
 *   title line shows and typesets with, before the instance and the site. Null, or no `title`, takes that of the front matter.
 */

/**
 * One result of the own checks of a kind before Publish. The checks of the editor always run.
 *
 * @typedef {object} PublishCheck
 * @property {string} [refuse] Why Publish must not go on. The dialog shows it.
 * @property {string} [title] The title in the suggested commit message; the id of the document without one.
 * @property {boolean} [draft] The dialog offers to remove `draft` from the front matter.
 * @property {string} [date] ISO 8601. A date after now makes the dialog say that the document is scheduled.
 */

/**
 * A field of the form that creates a document; the title is always asked.
 * `default` fills the control, and is the value of a request without one. A
 * `required` field must not stay empty. `placeholder` is for typed fields only.
 * A member that is not of this type is refused.
 *
 * @typedef {FieldSpec & { placeholder?: string }} CreateField
 */

/**
 * A field of the front-matter form of a document. A date with a `placeholder` is
 * typed, without one it has the picker of the browser. A field with `first` is
 * written before the other keys, in field order and in a fixed format; any other
 * field stays where it is in the YAML, and its text changes only with its value.
 * A field with `extra` is folded under **More fields**. A list with `keepEmpty` is
 * written as `[]` when the author empties it, for a key whose absence means something else.
 * A list with `repeat` can have the same value more than once; without it the control adds each value once.
 * A field of `amounts` cannot have `first`.
 *
 * A `group` is a key whose value is a mapping: it has a control for each of its
 * `fields`, of the types `string`, `number`, `boolean`, `enum` and `list`. A
 * control that is empty writes no key, so a `boolean` there is a choice of
 * nothing, `true` and `false`.
 *
 * A member that is not of this type is refused. The key `more` is taken.
 *
 * @typedef {Omit<CreateField, 'type'> & { type: CreateField['type'] | 'group', fields?: CreateField[], first?: boolean, extra?: boolean, keepEmpty?: boolean, repeat?: boolean }} EditorField
 */

/**
 * A value that a control offers. The author can type another one, except for an `enum`.
 *
 * @typedef {string | { value: string, label?: string }} Suggestion
 */

/**
 * @typedef {object} EditorPolicy
 * @property {string[]} tags Tag paths of the document.
 * @property {Map<string, { location: string | null, camera: string | null }>} tagPolicies Settings by tag path.
 * @property {string | null} location Setting of the document, as written.
 * @property {string | null} camera
 * @property {Map<string, { location: string | null, camera: string | null }>} images The `images:` map, by `normalizeImageKey`.
 */

/**
 * @typedef {object} EditorKind One kind of editable document (section 11). Experimental.
 * @property {string} label UI string key of the heading of its documents. The keys `{label}_new`,
 *   `{label}_instance` and `{label}_create` word the form that creates one. `{label}_noun` is what the texts call one
 *   document (`document` without it); `{label}_instance` also names a missing instance.
 * @property {(ectx: EditorContext) => EditorEntry[]} list
 * @property {(ectx: EditorContext, id: string) => EditorDocument} locate Throws `NotFoundError`.
 * @property {(ectx: EditorContext, id: string) => EditorField[]} fields The front-matter form; none for an empty list.
 * @property {(ectx: EditorContext, input: { title: string, values: Record<string, unknown> }) => { id: string }} [create]
 *   `values` have the types of `createFields`: a `number` is a number, a `list` is a list
 *   (the form sends it with commas between the items), `amounts` are a map of names to numbers
 *   or null (the form sends a line for each name), a `boolean` is a boolean, and each
 *   other type is a string. An empty string is a field left empty. Throws `EditorInputError`.
 * @property {(ectx: EditorContext) => CreateField[]} [createFields] The fields of the form beside the title.
 * @property {(ectx: EditorContext, id: string | undefined) => Record<string, readonly Suggestion[]>} [suggestions] What the
 *   controls of `string` and `list` fields offer, by the key of the field; `{key}.{key}` for a field of a group. It runs
 *   when a page is made; `id` is `undefined` for the form that creates a document. Not async.
 * @property {(ectx: EditorContext, id: string, to: string) => { id: string, notes?: string[] }} [rename] Gives a document
 *   another id, with `moveDocument` for a Markdown file. `notes` is what the author must know, such as links that broke.
 *   Throws `EditorInputError`. Without it the form has no control for the id.
 * @property {(ectx: EditorContext, id: string) => { id: string }} [convert] Gives a `flat` document a folder of its
 *   own, with `convertToFolder` for a Markdown file, and returns its id. Pass the keys of
 *   the file fields to it: it rewrites `cover` alone by default, and refuses the others that name a file.
 * @property {(ectx: EditorContext, id: string, text: string) => EditorPolicy | null} [policy] What the location and
 *   camera policy of a text depends on, beside the site; null for a front matter with errors. Without it the policy of
 *   the site applies, and the editor writes no `images:` setting.
 * @property {(ectx: EditorContext, id: string) => PublishCheck[]} [publishChecks] Added to the checks of the editor.
 *   Not async; a thrown error refuses Publish.
 * @property {{ field: string } | ((ectx: EditorContext) => { field: string } | undefined)} [cover] The field that the
 *   cover action of the deck writes. A function gives it for one instance; `undefined` for no cover.
 */

/**
 * Sends an editing address of an older form to a document of the plugin:
 * `segments` are the parts below `/__coffer/edit/`, decoded. Not async.
 *
 * @typedef {(segments: string[]) => { instance: string, kind: string, id: string } | undefined} EditorRedirect
 */

/**
 * @typedef {object} PluginDefinition
 * @property {string} name `[a-z][a-z0-9-]*`, unique among loaded plugins.
 * @property {number} apiVersion The version of this API the plugin is written for.
 * @property {'one' | 'many'} instances
 * @property {boolean} [shortForm] For `many`: the key may also be one mapping.
 * @property {readonly string[]} [keys] Site keys the plugin owns.
 * @property {readonly string[]} [urlKeys] Subkeys of `urls` it owns; built-ins only.
 * @property {'key' | 'always' | ((site: Record<string, any>, paths?: { configDir: string, contentDir: string }) => unknown)} [trigger] A function is for built-ins only.
 *   It gets the mapping of the site and, in a configuration, the folders of the site (`contentDir` may be `undefined` when the site names none that is valid).
 * @property {readonly string[]} [postKeys] Front-matter keys that it adds to posts. An external plugin names here
 *   each key it gives `posts.frontMatter.add`, so that the key gives no warning while the plugin is disabled.
 * @property {readonly string[]} [provides] Services it provides.
 * @property {readonly ServiceUse[]} [uses] Services it needs.
 * @property {Readonly<Record<string, (ctx: any, site?: { unusedPostKeys?: readonly string[] }) => object>>} [extensions] For a provided service, what makes its
 *   extension points for one instance, before `discover`; `ctx.services.extend` gives them (section 7.3).
 * @property {'*' | readonly string[]} [extendedBy] Plugins whose `discover` runs first.
 * @property {Readonly<Record<string, SurfaceOptions>>} [surfaces]
 * @property {string} [templates] Folder, relative to the module.
 * @property {string} [i18n] Folder of `{lang}.yaml`.
 * @property {string} [assets] Folder copied to `/assets/{name}/` in the output.
 * @property {Readonly<Record<string, (data: any, ctx: any) => unknown>>} [slots] A filler gives HTML. Those of `nav`
 *   and `core.feeds` give a list of entries instead, `{ rank, url, key | label }` and `{ url, title }`; they run before
 *   `discover`, and their `ctx` has `instance`, `instances`, `t` and `site` only.
 * @property {(raw: any, ctx: any) => unknown} [config]
 * @property {(entries: any, ctx: any) => unknown} [configAll]
 * @property {PluginHook} [discover]
 * @property {PluginHook} [prepare]
 * @property {PluginHook} [pages]
 * @property {PluginHook} [finish]
 * @property {Readonly<Record<string, PluginCommand>>} [commands]
 * @property {{ routes?: (router: DevRouter, ctx: import('./dev-routes.js').DevContext) => unknown }} [dev]
 * @property {(instances: readonly { id: string, options: any }[]) => import('../rebuild-needed.js').ConfiguredSource[]} [docsSources]
 *   Internal, for built-ins: the git documentation sources of one site, which `coffer rebuild-needed` compares.
 * @property {{ kinds?: Readonly<Record<string, EditorKind>>, redirect?: EditorRedirect }} [editor]
 */

/** @typedef {Readonly<PluginDefinition & Required<Pick<PluginDefinition, 'shortForm' | 'keys' | 'urlKeys' | 'trigger' | 'postKeys' | 'provides' | 'uses' | 'extensions' | 'extendedBy' | 'surfaces' | 'slots' | 'commands' | 'dev' | 'editor'>>>} Plugin */

/**
 * Checks the shape of a plugin.
 *
 * @param {PluginDefinition} definition
 * @returns {Plugin} A frozen copy, with the default of every optional field that is not a hook or a folder.
 * @throws {PluginError}
 */
export function definePlugin(definition) {
  if (!isObject(definition)) throw new PluginError('definePlugin: the definition must be an object');
  const { name, apiVersion } = /** @type {Record<string, unknown>} */ (definition);
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]*$/.test(name)) {
    throw new PluginError('definePlugin: "name" must match [a-z][a-z0-9-]*');
  }

  /** @type {(field: string, problem: string) => never} */
  const fail = (field, problem) => {
    throw new PluginError(`plugin "${name}": "${field}" ${problem}`);
  };

  // The version comes first: a plugin of another version may have other fields.
  if (!Number.isInteger(apiVersion)) fail('apiVersion', 'must be a whole number');
  if (!PLUGIN_API_VERSIONS.includes(/** @type {number} */ (apiVersion))) {
    throw new PluginError(
      `plugin "${name}" is written for plugin API ${apiVersion}; this coffer supports ${PLUGIN_API_VERSIONS.join(', ')}`,
    );
  }

  /**
   * A check takes a value and its field name, and returns what the plugin keeps.
   *
   * @typedef {(value: any, field: string) => any} Check
   */

  /** @type {Check} */
  const fn = (value, field) => (typeof value === 'function' ? value : fail(field, 'must be a function'));
  /** @type {Check} */
  const string = (value, field) => (typeof value === 'string' && value !== '' ? value : fail(field, 'must be a non-empty string'));
  /** @type {Check} */
  const boolean = (value, field) => (typeof value === 'boolean' ? value : fail(field, 'must be a boolean'));
  /** @type {(value: unknown) => boolean} */
  const isNames = (value) => Array.isArray(value) && Array.from(value).every((item) => typeof item === 'string' && item !== '');
  /** @type {Check} */
  const names = (value, field) => (isNames(value) ? Object.freeze([...value]) : fail(field, 'must be a list of names'));

  /**
   * An object whose keys are names of the plugin's own choice.
   *
   * @type {(check: Check) => Check}
   */
  const record = (check) => (value, field) => {
    if (!isObject(value)) fail(field, 'must be an object');
    return Object.freeze(Object.fromEntries(Object.entries(value).map(([key, item]) => [key, check(item, `${field}.${key}`)])));
  };

  /**
   * An object with a fixed set of fields. A field that is absent is checked
   * only when it is required, or has a default.
   *
   * @param {Record<string, Check>} checks
   * @param {{ required?: string[], defaults?: Record<string, unknown> }} [options]
   * @returns {Check}
   */
  const shape = (checks, { required = [], defaults = {} } = {}) => (value, field) => {
    if (!isObject(value)) fail(field, 'must be an object');
    const prefix = field === '' ? '' : `${field}.`;
    for (const key of Object.keys(value)) {
      if (!Object.hasOwn(checks, key)) fail(prefix + key, 'is not a field of a plugin');
    }
    /** @type {Record<string, unknown>} */
    const result = {};
    for (const [key, check] of Object.entries(checks)) {
      const given = value[key] === undefined ? defaults[key] : value[key];
      if (given !== undefined || required.includes(key)) result[key] = check(given, prefix + key);
    }
    return Object.freeze(result);
  };

  const textOptions = shape({
    viewer: boolean,
    followsPageImage: boolean,
    plain: boolean,
    notConvertible: (value, field) => (value === null ? value : typeof value === 'string' && value !== '' ? value : fail(field, 'must be a non-empty string or null')),
  });
  const noTextOptions = shape({ text: (value, field) => (value === false ? value : fail(field, 'must be false')) });
  /** @type {Check} */
  const surface = (value, field) => (isObject(value) && 'text' in value ? noTextOptions : textOptions)(value, field);

  const command = shape({ usage: string, parse: fn, run: fn }, { required: ['usage', 'parse', 'run'] });
  const kind = shape(
    {
      label: string,
      list: fn,
      locate: fn,
      fields: fn,
      create: fn,
      createFields: fn,
      suggestions: fn,
      rename: fn,
      convert: fn,
      policy: fn,
      publishChecks: fn,
      cover: (value, field) => (typeof value === 'function' ? value : shape({ field: string }, { required: ['field'] })(value, field)),
    },
    { required: ['label', 'list', 'locate', 'fields'] },
  );
  const use = shape({ name: string, optional: boolean }, { required: ['name'], defaults: { optional: false } });

  const plugin = shape(
    {
      name: string,
      apiVersion: (value) => value,
      instances: (value, field) => (value === 'one' || value === 'many' ? value : fail(field, "must be 'one' or 'many'")),
      shortForm: boolean,
      keys: names,
      urlKeys: names,
      trigger: (value, field) =>
        value === 'key' || value === 'always' || typeof value === 'function' ? value : fail(field, "must be 'key', 'always' or a function"),
      postKeys: names,
      provides: names,
      uses: (value, field) =>
        Array.isArray(value) ? Object.freeze(Array.from(value, (item, i) => use(item, `${field}[${i}]`))) : fail(field, 'must be a list'),
      extensions: record(fn),
      extendedBy: (value, field) =>
        value === '*' ? value : isNames(value) ? Object.freeze([...value]) : fail(field, "must be '*' or a list of names"),
      surfaces: record(surface),
      templates: string,
      i18n: string,
      assets: string,
      slots: record(fn),
      config: fn,
      configAll: fn,
      discover: fn,
      prepare: fn,
      pages: fn,
      finish: fn,
      commands: record(command),
      dev: shape({ routes: fn }),
      docsSources: fn,
      editor: shape({ kinds: record(kind), redirect: fn }),
    },
    {
      required: ['instances'],
      defaults: {
        shortForm: false,
        keys: [],
        urlKeys: [],
        trigger: 'key',
        postKeys: [],
        provides: [],
        uses: [],
        extensions: {},
        extendedBy: [],
        surfaces: {},
        slots: {},
        commands: {},
        dev: {},
        editor: {},
      },
    },
  )(definition, '');

  for (const id of Object.keys(plugin.surfaces)) {
    // ":" separates the name of an external plugin from the id.
    if (id === '' || id.includes(':')) fail(`surfaces.${id}`, 'is not a surface id; it must not be empty or have a ":"');
  }
  for (const slot of Object.keys(plugin.slots)) {
    if (!isSlotName(slot)) fail(`slots.${slot}`, SLOT_PROBLEM);
  }
  if (plugin.shortForm && plugin.instances !== 'many') fail('shortForm', `needs "instances" to be 'many'`);
  // The name of a kind is a segment of its addresses.
  for (const [name, { cover }] of Object.entries(plugin.editor.kinds ?? {})) {
    if (typeof cover === 'object' && !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(cover.field)) {
      fail(`editor.kinds.${name}.cover.field`, 'must match [a-zA-Z][a-zA-Z0-9_]*');
    }
    if (!/^[a-z][a-z0-9-]*$/.test(name)) fail(`editor.kinds.${name}`, 'is not a kind name; it must match [a-z][a-z0-9-]*');
  }
  for (const command of Object.keys(plugin.commands)) {
    if (!/^[a-z][a-z0-9-]*( [a-z][a-z0-9-]*)*$/.test(command)) {
      fail(`commands.${command}`, 'is not a command name; it must be words that match [a-z][a-z0-9-]*, with one space between them');
    }
  }
  // Its routes would be those of the editor.
  if (plugin.dev.routes !== undefined && name === 'edit') fail('dev.routes', 'needs another plugin name: "edit" is an address of the editor');
  // The editor serves its own routes below these two names.
  if (plugin.editor.kinds !== undefined && (name === 'api' || name === 'assets')) {
    fail('editor.kinds', `needs another plugin name: "${name}" is an address of the editor`);
  }
  for (const service of Object.keys(plugin.extensions)) {
    if (!plugin.provides.includes(service)) fail(`extensions.${service}`, 'is not a service in "provides"');
  }
  // Not enumerable: a copy of the fields is not a plugin of `definePlugin`.
  // The mark holds the address of the copy of coffer that made the plugin; `load.js` reads it.
  return Object.freeze(Object.defineProperty({ ...plugin }, Symbol.for('coffer.plugin'), { value: import.meta.url }));
}

/**
 * Whether a copy of the value's own entries loses nothing: a plain object whose
 * keys are all enumerable strings. A Map or a class instance is not one.
 *
 * @param {unknown} value
 * @returns {value is Record<string, unknown>}
 */
function isObject(value) {
  if (typeof value !== 'object' || value === null) return false;
  const prototype = Object.getPrototypeOf(value);
  return (prototype === Object.prototype || prototype === null) && Object.keys(value).length === Reflect.ownKeys(value).length;
}
