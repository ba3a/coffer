/**
 * Server-Sent Events that tell an open editor when its document changes on disk
 * (or is gone). The editor page compares the version in the event with its
 * own, so its own saves do not show a notice.
 */

/**
 * What the disk holds for a document right now.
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
 * A document is named by the parts of its address; the stream does not read them.
 *
 * @param {(...key: any[]) => DiskState} check Reads the current state of a document.
 * @param {(...key: any[]) => import('./problems.js').Problem[]} [problemsOf] The problems of a document in the last dev build.
 */
export function createDiskEvents(check, problemsOf = () => []) {
  /** @type {Set<{ response: import('node:http').ServerResponse, key: string[], last: string, problems: string }>} */
  const clients = new Set();

  /**
   * A document that cannot be read (an unsafe path, no permission) sends no event;
   * it must never end the dev server.
   *
   * @param {string[]} key
   * @returns {string | undefined}
   */
  function safeFrame(key) {
    try {
      return frame(check(...key));
    } catch {
      return undefined;
    }
  }

  /**
   * @param {string[]} key
   * @returns {string | undefined}
   */
  function safeProblems(key) {
    try {
      return problemsFrame(problemsOf(...key));
    } catch {
      return undefined;
    }
  }

  return {
    /**
     * Opens a stream for one document and sends its state at once.
     *
     * @param {import('node:http').ServerResponse} response
     * @param {...string} key
     */
    subscribe(response, ...key) {
      response.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-store',
        Connection: 'keep-alive',
      });
      const state = safeFrame(key);
      const problems = safeProblems(key);
      response.write(`retry: 500\n${state ?? ''}${problems ?? ''}`);
      const client = { response, key, last: state ?? '', problems: problems ?? '' };
      clients.add(client);
      response.once('close', () => clients.delete(client));
    },
    /** Reads every open document again and sends the ones that changed. */
    recheck() {
      for (const client of clients) {
        const state = safeFrame(client.key);
        if (state === undefined || state === client.last) continue;
        client.last = state;
        client.response.write(state);
      }
    },
    /** Sends the problems of each open document again, where they changed (after a build). */
    sendProblems() {
      for (const client of clients) {
        const frameText = safeProblems(client.key);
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
