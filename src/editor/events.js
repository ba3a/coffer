/**
 * Server-Sent Events that tell an open editor when its post changes on disk
 * (or is gone). The editor page compares the version in the event with its
 * own, so its own saves do not show a notice.
 */

/**
 * What the disk holds for a post right now.
 *
 * @typedef {{ state: 'file', version: string } | { state: 'missing', reason: string }} DiskState
 */

/**
 * @param {DiskState} state
 * @returns {string}
 */
function frame(state) {
  return `event: disk\ndata: ${JSON.stringify(state)}\n\n`;
}

/**
 * @param {import('./problems.js').Problem[]} problems
 * @returns {string}
 */
function problemsFrame(problems) {
  return `event: problems
data: ${JSON.stringify(problems)}

`;
}

/**
 * @param {(blog: string, slug: string) => DiskState} check Reads the current state of a post.
 * @param {(blog: string, slug: string) => import('./problems.js').Problem[]} [problemsOf] The problems of a post in the last dev build.
 */
export function createDiskEvents(check, problemsOf = () => []) {
  /** @type {Set<{ response: import('node:http').ServerResponse, blog: string, slug: string, last: string, problems: string }>} */
  const clients = new Set();

  /**
   * A post that cannot be read (an unsafe path, no permission) sends no event;
   * it must never end the dev server.
   *
   * @param {string} blog
   * @param {string} slug
   * @returns {string | undefined}
   */
  function safeFrame(blog, slug) {
    try {
      return frame(check(blog, slug));
    } catch {
      return undefined;
    }
  }

  /**
   * @param {string} blog
   * @param {string} slug
   * @returns {string | undefined}
   */
  function safeProblems(blog, slug) {
    try {
      return problemsFrame(problemsOf(blog, slug));
    } catch {
      return undefined;
    }
  }

  return {
    /**
     * Opens a stream for one post and sends its state at once.
     *
     * @param {import('node:http').ServerResponse} response
     * @param {string} blog
     * @param {string} slug
     */
    subscribe(response, blog, slug) {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      const state = safeFrame(blog, slug);
      const problems = safeProblems(blog, slug);
      response.write(`retry: 500\n${state ?? ''}${problems ?? ''}`);
      const client = { response, blog, slug, last: state ?? '', problems: problems ?? '' };
      clients.add(client);
      response.once('close', () => clients.delete(client));
    },
    /** Reads every open post again and sends the ones that changed. */
    recheck() {
      for (const client of clients) {
        const state = safeFrame(client.blog, client.slug);
        if (state === undefined || state === client.last) continue;
        client.last = state;
        client.response.write(state);
      }
    },
    /** Sends the problems of each open post again, where they changed (after a build). */
    sendProblems() {
      for (const client of clients) {
        const frameText = safeProblems(client.blog, client.slug);
        if (frameText === undefined || frameText === client.problems) continue;
        client.problems = frameText;
        client.response.write(frameText);
      }
    },
    close() {
      for (const client of clients) client.response.end();
      clients.clear();
    },
  };
}
