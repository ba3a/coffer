/**
 * What one instance of the plugin keeps between its phases: the projects read in `prepare`, with their
 * documentation, for the pages. The state is of the instance, so that instances never share it.
 */

/**
 * @typedef {object} State
 * @property {import('./prepare.js').PreparedProject[]} prepared
 * @property {ReadonlyMap<string, import('../../core/sources.js').FetchedDocs>} docsFetched
 * @property {ReadonlyMap<string, import('./prepare-docs.js').PreparedDocs>} docsPrepared
 * @property {ReadonlyMap<string, import('./prepare-docs.js').PreparedReference>} referencePrepared
 * @property {import('./views.js').Views | null} views Made once, by the first page of a post or the pages of the projects.
 */

/** @type {WeakMap<object, State>} */
const states = new WeakMap();

/**
 * @param {any} ctx The context of the instance.
 * @returns {State}
 */
export function stateOf(ctx) {
  let state = states.get(ctx.instance);
  if (state === undefined) {
    state = { prepared: [], docsFetched: new Map(), docsPrepared: new Map(), referencePrepared: new Map(), views: null };
    states.set(ctx.instance, state);
  }
  return state;
}
