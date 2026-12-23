/**
 * What one instance of the plugin keeps between its phases: the projects read in `prepare`, with their
 * documentation, for the pages. The state is of the instance, so that instances never share it. The host makes the
 * instance objects for each build, so no build gets the state of another one.
 */

/**
 * @typedef {object} State
 * @property {any} ctx The context of the instance, kept in `discover` for the blocks of the posts, which one instance
 * adds for all.
 * @property {import('./projects.js').Project[] | null} loaded The projects of the folder, read for every section by the
 * first one.
 * @property {import('./prepare.js').PreparedProject[]} prepared
 * @property {ReadonlyMap<string, import('../../core/sources.js').FetchedDocs>} docsFetched
 * @property {ReadonlyMap<string, import('./prepare-docs.js').PreparedDocs>} docsPrepared
 * @property {ReadonlyMap<string, import('./prepare-docs.js').PreparedReference>} referencePrepared
 * @property {import('./views.js').Views | null} views Made once, by the first page of a post or the pages of the projects.
 */

/** @type {WeakMap<object, State>} */
const states = new WeakMap();

/**
 * @param {object} instance
 * @returns {State}
 */
export function stateOfInstance(instance) {
  let state = states.get(instance);
  if (state === undefined) {
    state = { ctx: null, loaded: null, prepared: [], docsFetched: new Map(), docsPrepared: new Map(), referencePrepared: new Map(), views: null };
    states.set(instance, state);
  }
  return state;
}

/**
 * @param {any} ctx The context of the instance.
 * @returns {State}
 */
export const stateOf = (ctx) => stateOfInstance(ctx.instance);
