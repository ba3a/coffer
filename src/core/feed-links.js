/**
 * The feeds that the pages of a site advertise in their head.
 */

/**
 * A feed as templates see it: the address and a text for people and readers.
 *
 * @typedef {object} FeedLink
 * @property {string} url Site-relative address of the feed.
 * @property {string} title
 */

export function createFeedLinks() {
  /** @type {Map<string, FeedLink[]>} */
  const feeds = new Map();
  return {
    /** Registers one more site-wide feed of an owner, such as a blog. @param {string} owner @param {FeedLink} link */
    add(owner, link) {
      feeds.set(owner, [...(feeds.get(owner) ?? []), link]);
    },
    /**
     * The feeds a page advertises: those of its owner first, then the ones that
     * belong to the page itself, then those of the other owners.
     *
     * @param {string | null} owner
     * @param {FeedLink[]} [specific]
     * @returns {FeedLink[]}
     */
    linksFor(owner, specific = []) {
      const own = owner === null ? [] : (feeds.get(owner) ?? []);
      const others = [...feeds].filter(([id]) => id !== owner).flatMap(([, links]) => links);
      return [...own, ...specific, ...others];
    },
  };
}
