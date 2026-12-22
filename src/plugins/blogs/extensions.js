/**
 * The extension points of the service `posts` (specs/plugins.md, section 7.3),
 * one set for each blog: `frontMatter.add` for a key of every post, and
 * `page.add` for more of a post's page. A value that would be ignored is
 * refused.
 */

import { PROJECTS_POST_FIELD, PluginError, isMapping } from '../api.js';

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
 * A key that another plugin adds to the front matter of posts.
 *
 * @typedef {object} PostField
 * @property {string} key
 * @property {string} type
 * @property {string} [of]
 * @property {string} [label]
 * @property {FrontMatterValidator} [validate]
 */

/**
 * What one `page.add` gives for the page of a post.
 *
 * @typedef {object} PageAddition
 * @property {Record<string, unknown>} [data] Variables of the template.
 * @property {{ url: string, title: string }[]} [feedLinks] Feeds that the page advertises.
 */

/** @typedef {(post: any) => PageAddition | undefined} PageAdder */

const TYPES = ['string', 'text', 'markdown', 'date', 'datetime', 'number', 'boolean', 'url', 'image', 'file', 'enum', 'list'];

/** The front-matter keys that the blogs read themselves. */
const OWN_KEYS = ['title', 'date', 'tags', 'summary', 'cover', 'index', 'series', 'seriesPosition', 'location', 'camera', 'images', 'draft', 'map', 'tracks', 'lang', 'typography', 'aliases'];

/** The variables of `post.njk` that the blogs and the core give. */
const OWN_VARIABLES = ['site', 'nav', 'blog', 'feedLinks', 'meta', 'post', 'series', 'toc', 'scripts', 'styles', 'viewerData', 'share', 'page'];

/**
 * The fields that every post has, whichever plugins run: a post may name projects whether or not the plugin
 * `projects` runs, and the build fails for a name that no project has.
 *
 * @type {readonly PostField[]}
 */
const OWN_FIELDS = Object.freeze([PROJECTS_POST_FIELD]);

/** @type {WeakMap<object, { fields: PostField[], adders: PageAdder[] }>} By the context of the instance. */
const added = new WeakMap();

/**
 * The same fields by the options of the instance, for the editor, which has no context of a build.
 *
 * @type {WeakMap<object, PostField[]>}
 */
const byOptions = new WeakMap();

/** @param {object} ctx The context of a blog. */
export function addedTo(ctx) {
  let found = added.get(ctx);
  if (found === undefined) {
    added.set(ctx, (found = { fields: [...OWN_FIELDS], adders: [] }));
    const options = /** @type {any} */ (ctx).instance?.options;
    if (typeof options === 'object' && options !== null) byOptions.set(options, found.fields);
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
  return byOptions.get(options) ?? OWN_FIELDS;
}

/** @param {string} member @param {string} problem @returns {never} */
const fail = (member, problem) => {
  throw new PluginError(`posts.${member}: ${problem}`);
};

/** @param {unknown} spec @returns {PostField} A frozen copy. */
function readField(spec) {
  const refuse = (/** @type {string} */ problem) => fail('frontMatter.add', problem);
  if (!isMapping(spec)) refuse('the field must be an object');
  const field = /** @type {Record<string, unknown>} */ (spec);
  for (const name of Object.keys(field)) {
    if (['required', 'default', 'values'].includes(name)) refuse(`"${name}" is not supported yet`);
    if (!['key', 'type', 'of', 'label', 'validate'].includes(name)) refuse(`unknown field "${name}"`);
  }
  const { key, type, of, label, validate } = field;
  if (typeof key !== 'string' || !/^[a-zA-Z][a-zA-Z0-9_]*$/.test(key)) refuse('"key" must match [a-zA-Z][a-zA-Z0-9_]*');
  if (typeof type !== 'string' || !TYPES.includes(type)) refuse(`"type" of "${key}" must be one of ${TYPES.join(', ')}`);
  if (of !== undefined && (type !== 'list' || typeof of !== 'string' || !TYPES.includes(of) || ['list', 'markdown', 'image'].includes(of))) {
    refuse(`"of" of "${key}" is for a list, and names a type that is not list, markdown or image`);
  }
  if (label !== undefined && (typeof label !== 'string' || label === '')) refuse(`"label" of "${key}" must be a non-empty string`);
  if (validate !== undefined && typeof validate !== 'function') refuse(`"validate" of "${key}" must be a function`);
  return /** @type {PostField} */ (Object.freeze({ ...field }));
}

/**
 * The extension points of one blog.
 *
 * @param {object} ctx
 */
export function postExtensions(ctx) {
  const { fields, adders } = addedTo(ctx);
  return {
    frontMatter: {
      /** @param {unknown} spec */
      add(spec) {
        const field = readField(spec);
        if (field.key === 'more') fail('frontMatter.add', 'the key "more" is the name of the YAML box of the editor form');
        if (OWN_KEYS.includes(field.key)) fail('frontMatter.add', `the key "${field.key}" is a key of the blogs`);
        if (fields.some((other) => other.key === field.key)) fail('frontMatter.add', `the key "${field.key}" is added twice`);
        fields.push(field);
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
 * The problems that the validators of the added keys find in one post.
 *
 * @param {readonly PostField[]} fields
 * @param {Record<string, unknown>} frontMatter
 * @param {ValidatedPost} post
 * @returns {{ key: string, message: string }[]} Each message names its key.
 */
export function fieldProblems(fields, frontMatter, post) {
  return fields.flatMap(({ key, validate }) => {
    const value = Object.hasOwn(frontMatter, key) ? frontMatter[key] : undefined;
    if (validate === undefined || value === undefined || value === null) return [];
    const found = /** @type {unknown} */ (validate(structuredClone(value), post));
    if (found === undefined || found === null) return [];
    const problems = Array.isArray(found) ? found : [found];
    if (!problems.every((problem) => typeof problem === 'string' && problem !== '')) {
      // A promise that rejects would else end the process after this error.
      Promise.resolve(found).catch(() => {});
      fail('frontMatter.add', `"validate" of "${key}" must return nothing, a message or a list of messages`);
    }
    return problems.map((problem) => ({ key, message: problem.startsWith('[') ? `${key}${problem}` : `${key}: ${problem}` }));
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
