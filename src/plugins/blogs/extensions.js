/**
 * The extension points of the service `posts` (specs/plugins.md, section 7.3),
 * one set for each blog: `frontMatter.add` for a key of every post,
 * `frontMatter.suggest` for what the editor offers for it, and `page.add` for more of a post's page. A value that would be ignored is
 * refused.
 */

import { PROJECTS_POST_FIELD, PluginError, checkFieldSpec, fieldMessage, isMapping, validateFieldValue } from '../api.js';
import { POST_KEYS } from './fields.js';

/**
 * Says what is wrong with a value of an added front-matter key: nothing
 * (`undefined` or `null`), or one message or several. It is not async. The
 * report names the key before a message: `mood: must be a word`. A message that
 * starts with `[` names a place inside the value, and follows the key without
 * the colon: `[1]: must be a string` is reported as `mood[1]: must be a string`.
 *
 * @typedef {(value: any, post: ValidatedPost) => string | string[] | null | undefined} FrontMatterValidator
 */

/**
 * The post that a validator sees.
 *
 * @typedef {object} ValidatedPost
 * @property {string} blog Id of the blog.
 * @property {string} slug
 * @property {string} url
 * @property {string} file Absolute path of the Markdown file.
 * @property {string} title
 * @property {string} date ISO 8601 moment of publication.
 * @property {readonly string[]} tags
 * @property {boolean} draft
 */

/**
 * A key that another plugin adds to the front matter of posts: a field spec,
 * with its own check of a value if it needs one. A message of `validate` is
 * reported instead of the one of the type.
 *
 * @typedef {import('../api.js').FieldSpec & { validate?: FrontMatterValidator }} PostField
 */

/**
 * What one `page.add` gives for the page of a post.
 *
 * @typedef {object} PageAddition
 * @property {Record<string, unknown>} [data] Variables of the template.
 * @property {{ url: string, title: string }[]} [feedLinks] Feeds that the page advertises.
 */

/** @typedef {(post: any) => PageAddition | undefined} PageAdder */

/** The variables of `post.njk` that the blogs and the core give. */
const OWN_VARIABLES = ['site', 'nav', 'blog', 'feedLinks', 'meta', 'post', 'series', 'toc', 'scripts', 'styles', 'viewerData', 'share', 'page'];

/**
 * The fields that every post has, whichever plugins run: a post may name projects whether or not the plugin
 * `projects` runs, and the build fails for a name that no project has.
 *
 * @type {readonly PostField[]}
 */
const OWN_FIELDS = Object.freeze([PROJECTS_POST_FIELD]);

/** @typedef {() => readonly import('../api.js').Suggestion[]} Suggester */

/** @typedef {{ fields: PostField[], adders: PageAdder[], unused: readonly string[], suggesters: Map<string, Suggester> }} Added */

/** @type {WeakMap<object, Added>} By the context of the instance. */
const added = new WeakMap();

/**
 * The same by the options of the instance, for the editor, which has no context of a build.
 *
 * @type {WeakMap<object, Added>}
 */
const byOptions = new WeakMap();

/** @param {object} ctx The context of a blog. */
export function addedTo(ctx) {
  let found = added.get(ctx);
  if (found === undefined) {
    added.set(ctx, (found = { fields: [...OWN_FIELDS], adders: [], unused: [], suggesters: new Map() }));
    const options = /** @type {any} */ (ctx).instance?.options;
    if (typeof options === 'object' && options !== null) byOptions.set(options, found);
  }
  return found;
}

/**
 * The added fields of a blog, as the last build of this configuration registered them.
 *
 * @param {object} options The options of the instance.
 * @returns {readonly PostField[]}
 */
export function addedFields(options) {
  return byOptions.get(options)?.fields ?? OWN_FIELDS;
}

/**
 * What the editor offers for the added fields of a blog, by key, from the last build.
 *
 * @param {object} options The options of the instance.
 * @returns {Record<string, readonly import('../api.js').Suggestion[]>}
 */
export function addedSuggestions(options) {
  return Object.fromEntries([...(byOptions.get(options)?.suggesters ?? [])].map(([key, suggester]) => [key, suggester()]));
}

/** @param {string} member @param {string} problem @returns {never} */
const fail = (member, problem) => {
  throw new PluginError(`posts.${member}: ${problem}`);
};

/** @param {unknown} spec @returns {PostField} A frozen copy. */
function readField(spec) {
  const { validate, ...field } = isMapping(spec) ? /** @type {Record<string, unknown>} */ (spec) : {};
  const problem = checkFieldSpec(isMapping(spec) ? field : spec);
  if (problem !== undefined) fail('frontMatter.add', problem.message);
  if (validate !== undefined && typeof validate !== 'function') fail('frontMatter.add', `"validate" of "${field.key}" must be a function`);
  return /** @type {PostField} */ (Object.freeze({ .../** @type {object} */ (spec) }));
}

/**
 * The extension points of one blog.
 *
 * @param {object} ctx
 * @param {{ unusedPostKeys?: readonly string[] }} [site] `unusedPostKeys` are the keys of the disabled plugins.
 */
export function postExtensions(ctx, { unusedPostKeys = [] } = {}) {
  const found = addedTo(ctx);
  found.unused = unusedPostKeys;
  const { fields, adders, suggesters } = found;
  return {
    frontMatter: {
      /** @param {unknown} spec */
      add(spec) {
        const field = readField(spec);
        if (field.key === 'more') fail('frontMatter.add', 'the key "more" is the name of the YAML box of the editor form');
        if (POST_KEYS.includes(field.key)) fail('frontMatter.add', `the key "${field.key}" is a key of the blogs`);
        if (fields.some((other) => other.key === field.key)) fail('frontMatter.add', `the key "${field.key}" is added twice`);
        fields.push(field);
      },
      /**
       * @param {string} key An added key, or `projects`.
       * @param {Suggester} suggester Runs when the editor makes a page, after the build.
       */
      suggest(key, suggester) {
        if (typeof suggester !== 'function') fail('frontMatter.suggest', 'needs a function');
        if (!fields.some((field) => field.key === key)) fail('frontMatter.suggest', `"${key}" is not an added key`);
        if (suggesters.has(key)) fail('frontMatter.suggest', `the key "${key}" has suggestions already`);
        suggesters.set(key, suggester);
      },
    },
    page: {
      /** @param {PageAdder} adder */
      add(adder) {
        if (typeof adder !== 'function') fail('page.add', 'needs a function');
        adders.push(adder);
      },
    },
  };
}

/**
 * The problems of the added keys of one post: a required key without a value,
 * what the validator of a key says, or else a value that is not of its type.
 *
 * @param {readonly PostField[]} fields
 * @param {Record<string, unknown>} frontMatter
 * @param {ValidatedPost} post
 * @param {string} [timezone]
 * @returns {{ key: string, message: string }[]} Each message names its key.
 */
export function fieldProblems(fields, frontMatter, post, timezone) {
  return fields.flatMap((field) => {
    const { key, required, validate } = field;
    const value = Object.hasOwn(frontMatter, key) ? frontMatter[key] : undefined;
    const blank = (typeof value === 'string' && value.trim() === '') || (Array.isArray(value) && value.length === 0);
    const missing = value === undefined || value === null;
    if (required === true && field.default === undefined && (missing || blank)) return [{ key, message: fieldMessage(key, 'is required') }];
    if (missing) return [];
    const found = /** @type {unknown} */ (validate?.(structuredClone(value), post));
    let problems = found === undefined || found === null ? [] : Array.isArray(found) ? found : [found];
    if (!problems.every((problem) => typeof problem === 'string' && problem !== '')) {
      // A promise that rejects would else end the process after this error.
      Promise.resolve(found).catch(() => {});
      fail('frontMatter.add', `"validate" of "${key}" must return nothing, a message or a list of messages`);
    }
    if (problems.length === 0) problems = validateFieldValue(field, value, { timezone });
    return problems.map((problem) => ({ key, message: fieldMessage(key, problem) }));
  });
}

/**
 * What the `page.add` functions of a blog give for one post.
 *
 * @param {readonly PageAdder[]} adders
 * @param {object} post The `PostView` of the post.
 * @returns {Required<PageAddition>}
 */
export function pageAdditions(adders, post) {
  /** @type {Record<string, unknown>} */
  const data = {};
  /** @type {{ url: string, title: string }[]} */
  const feedLinks = [];
  const refuse = (/** @type {string} */ problem) => fail('page.add', problem);
  for (const adder of adders) {
    const made = /** @type {unknown} */ (adder(post));
    if (made === undefined) continue;
    if (!isMapping(made) || Object.keys(made).some((key) => key !== 'data' && key !== 'feedLinks') || made instanceof Promise) {
      refuse('the function must return nothing, or an object of "data" and "feedLinks"');
    }
    const { data: variables = {}, feedLinks: links = [] } = /** @type {Record<string, unknown>} */ (made);
    if (!isMapping(variables)) refuse('"data" must be an object');
    for (const [key, value] of Object.entries(/** @type {Record<string, unknown>} */ (variables))) {
      if (OWN_VARIABLES.includes(key)) refuse(`"data.${key}" is a variable that the blogs give`);
      if (Object.hasOwn(data, key)) refuse(`"data.${key}" is given twice`);
      data[key] = value;
    }
    if (!Array.isArray(links)) refuse('"feedLinks" must be a list');
    for (const link of /** @type {unknown[]} */ (links)) {
      if (!isMapping(link) || typeof link.url !== 'string' || typeof link.title !== 'string') refuse('a feed link needs a "url" and a "title"');
      feedLinks.push({ .../** @type {{ url: string, title: string }} */ (link) });
    }
  }
  return { data, feedLinks };
}
