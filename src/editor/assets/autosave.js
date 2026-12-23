/**
 * Autosave of one post for the editor page. It has no DOM and no globals, so
 * node tests can drive it with fake timers and a fake server.
 */

/** Seconds of quiet after the last change before a save. */
export const AUTOSAVE_DELAY = 1000;

/**
 * @param {Date} date
 * @returns {string} Local time as `HH:mm`.
 */
export function formatTime(date) {
  const two = (/** @type {number} */ value) => String(value).padStart(2, '0');
  return `${two(date.getHours())}:${two(date.getMinutes())}`;
}

/**
 * The words of the save status.
 *
 * @param {AutosaveState} state
 * @returns {string}
 */
export function statusText(state) {
  switch (state.kind) {
    case 'saving':
      return 'Saving…';
    case 'saved':
      return `Saved ${formatTime(state.time)}`;
    case 'error':
      return `Not saved: ${state.reason}`;
    case 'conflict':
      return 'Not saved: the file changed on disk';
    case 'missing':
      return `Not saved: ${state.reason}`;
    default:
      return '';
  }
}

/**
 * The text of the side panel after the user loads the disk version. Text that
 * is already there is kept, so a second conflict never replaces it.
 *
 * @param {string} previous Text now in the side panel (empty when none).
 * @param {string} mine The editor text that the disk version replaces.
 * @returns {string}
 */
export function keepMine(previous, mine) {
  if (previous === '' || previous === mine) return mine;
  if (mine === '') return previous;
  return `${previous}

----- Text from a later conflict -----

${mine}`;
}

/**
 * @typedef {{ kind: 'idle' } | { kind: 'saving' } | { kind: 'saved', time: Date } | { kind: 'error', reason: string } | { kind: 'conflict' } | { kind: 'missing', reason: string }} AutosaveState
 */

/**
 * @typedef {object} AutosaveDeps
 * @property {(text: string, baseVersion: string, options: { keepalive: boolean }) => Promise<{ status: number, version?: string, problems?: string[], error?: string }>} save
 *   Sends a save. A rejected promise is a network error.
 * @property {() => Promise<{ text: string, version: string }>} load Reads the version on disk.
 * @property {(text: string) => Promise<{ status: number, version?: string, error?: string }>} [restore]
 *   Writes the text as a new file when the post is gone from disk.
 * @property {(state: AutosaveState) => void} onState
 * @property {number} [delay]
 * @property {() => Date} [now]
 * @property {typeof setTimeout} [setTimer]
 * @property {typeof clearTimeout} [clearTimer]
 */

/**
 * @param {AutosaveDeps} deps
 * @param {{ text: string, version: string }} initial The loaded post.
 */
export function createAutosave(deps, initial) {
  const delay = deps.delay ?? AUTOSAVE_DELAY;
  const now = deps.now ?? (() => new Date());
  const setTimer = deps.setTimer ?? setTimeout;
  const clearTimer = deps.clearTimer ?? clearTimeout;

  let version = initial.version;
  let text = initial.text;
  let savedText = initial.text;
  /** @type {ReturnType<typeof setTimeout> | undefined} */
  let timer;
  /** @type {Promise<void> | undefined} */
  let running;
  let stopped = false;
  /** True once a flush asked for keepalive: later requests of the running save use it. */
  let keepaliveWanted = false;
  /** @type {AutosaveState} */
  let last = { kind: 'idle' };

  /** @param {AutosaveState} state */
  const emit = (state) => {
    last = state;
    deps.onState(state);
  };

  function cancelTimer() {
    if (timer !== undefined) clearTimer(timer);
    timer = undefined;
  }

  /**
   * Stops autosave and shows why. Only a call that sets `stopped` to false
   * starts it again, and the notice stays until then.
   *
   * @param {AutosaveState} state
   */
  function stop(state) {
    stopped = true;
    cancelTimer();
    emit(state);
  }

  /** Shows the conflict notice when the disk holds a version that the editor text is not based on. */
  async function recheck() {
    let disk;
    let seen;
    do {
      await running?.catch(() => {});
      seen = version;
      try {
        disk = await deps.load();
      } catch {
        return;
      }
      // A save of this page during the read makes the answer old: read again.
      await running?.catch(() => {});
    } while (!stopped && version !== seen);
    if (!stopped && disk.version !== version) stop({ kind: 'conflict' });
  }

  /** @returns {Promise<void>} */
  async function run() {
    while (!stopped && text !== savedText) {
      const sending = text;
      emit({ kind: 'saving' });
      let result;
      try {
        try {
          result = await deps.save(sending, version, { keepalive: keepaliveWanted });
        } catch (error) {
          // A keepalive request fails at once for a body over about 64 KB: send a normal one.
          if (!keepaliveWanted) throw error;
          result = await deps.save(sending, version, { keepalive: false });
        }
      } catch (error) {
        // A notice that stopped autosave during the request stays up.
        if (!stopped) emit({ kind: 'error', reason: error instanceof Error ? error.message : String(error) });
        return;
      }
      if (stopped) {
        if (result.status === 200 && result.version !== undefined) {
          version = result.version;
          savedText = sending;
        }
        return;
      }
      if (result.status === 409) {
        stop({ kind: 'conflict' });
        return;
      }
      if (result.status !== 200 || result.version === undefined) {
        emit({ kind: 'error', reason: result.error ?? `the server answered ${result.status}` });
        return;
      }
      version = result.version;
      savedText = sending;
      if (text === savedText) emit({ kind: 'saved', time: now() });
    }
  }

  /**
   * Saves now, after any save already running.
   *
   * @param {{ keepalive?: boolean }} [options]
   * @returns {Promise<void>}
   */
  function flush(options = {}) {
    cancelTimer();
    if (options.keepalive === true) keepaliveWanted = true;
    if (stopped) return running ?? Promise.resolve();
    if (running === undefined) {
      running = run().finally(() => {
        running = undefined;
        keepaliveWanted = false;
      });
    }
    return running;
  }

  return {
    /** @param {string} next The text after a change. */
    change(next) {
      text = next;
      if (stopped) return;
      cancelTimer();
      if (text === savedText) return;
      timer = setTimer(() => {
        timer = undefined;
        void flush();
      }, delay);
    },
    flush,
    /**
     * Saves before an action that reads or replaces the file. It refuses when
     * the text is not on disk, so the action cannot drop it.
     *
     * @returns {Promise<void>}
     */
    async saveNow() {
      await flush();
      if (stopped || text !== savedText) throw new Error(`${statusText(last).replace(/\.$/, '')}. Resolve that first.`);
    },
    /**
     * Handles a report from the disk watcher. The editor's own save gives the
     * version it already knows and shows nothing; any other version shows the
     * conflict notice at once, and a gone file keeps the text.
     *
     * @param {{ state: 'file', version: string } | { state: 'missing', reason: string }} report
     * @returns {Promise<void>}
     */
    async diskChanged(report) {
      // Let a save in flight finish: its answer may be the version of this report.
      await running?.catch(() => {});
      // A deleted file replaces a conflict notice: only "Save as new file" can help then.
      if (report.state === 'missing') {
        stop({ kind: 'missing', reason: report.reason });
        return;
      }
      // The report may be older than our last save: ask the disk before the notice.
      if (!stopped && report.version !== version) await recheck();
    },
    /**
     * Writes the editor text as a new file after the post was deleted.
     *
     * @returns {Promise<void>}
     */
    async saveAsNew() {
      if (deps.restore === undefined) throw new Error('This page cannot restore the file.');
      const sending = text;
      const result = await deps.restore(sending);
      if (result.status === 409) {
        // The file is back with other content: let the user choose.
        emit({ kind: 'conflict' });
        return;
      }
      if (result.status !== 200 || result.version === undefined) {
        throw new Error(result.error ?? `the server answered ${result.status}`);
      }
      version = result.version;
      savedText = sending;
      stopped = false;
      emit({ kind: 'saved', time: now() });
      if (text !== savedText) void flush();
    },
    /** The version of the file that the editor text is based on. */
    get version() {
      return version;
    },
    /**
     * Takes a text that the server saved as part of another request (a rename,
     * a publish) as the saved state, so the next autosave builds on it. That
     * request changed the file, so a notice that came during it is old: autosave
     * starts again, and the disk is read once more for a change of another program.
     *
     * @param {string} nextText
     * @param {string} nextVersion
     * @returns {Promise<void>} Settles after the disk is read.
     */
    adopt(nextText, nextVersion) {
      cancelTimer();
      text = nextText;
      savedText = nextText;
      version = nextVersion;
      stopped = false;
      emit({ kind: 'saved', time: now() });
      return recheck();
    },
    /** True while the conflict notice is up and autosave is stopped. */
    get stopped() {
      return stopped;
    },
    /**
     * Takes the version on disk as the new base and the new text. The text
     * that was in the editor is returned so the page can keep it.
     *
     * @returns {Promise<{ mine: string, disk: string }>}
     */
    async loadDisk() {
      const disk = await deps.load();
      const mine = text;
      version = disk.version;
      text = disk.text;
      savedText = disk.text;
      stopped = false;
      emit({ kind: 'saved', time: now() });
      return { mine, disk: disk.text };
    },
    /** Saves the editor text over the version on disk and resumes autosave. */
    async overwrite() {
      const disk = await deps.load();
      version = disk.version;
      stopped = false;
      savedText = disk.text;
      if (text === savedText) {
        emit({ kind: 'saved', time: now() });
        return;
      }
      await flush();
    },
  };
}
