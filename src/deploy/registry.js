// The deployment strategies that coffer knows. No other module names one.
// The first one is the default of `coffer deploy setup`.
import { cloudflarePages } from './cloudflare-pages.js';

/** @type {import('./strategy.js').StrategyRegistry} */
export const STRATEGIES = Object.freeze({
  [cloudflarePages.name]: cloudflarePages,
});
