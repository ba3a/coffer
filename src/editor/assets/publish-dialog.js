/**
 * The Publish dialog. `createPublishFlow` is the state machine (no DOM, tested
 * with fakes); `openPublishDialog` draws its states.
 */

/** The result line after a push, as the spec words it. */
export const SITE_NOTE = 'The site rebuilds when your host has picked it up.';

/**
 * @param {string} hash
 * @returns {string} The short hash.
 */
export function shortHash(hash) {
  return hash.slice(0, 7);
}

/**
 * @param {{ commit: string, remote: string, branch: string }} result
 * @returns {string}
 */
export function resultLine(result) {
  return `Published ${shortHash(result.commit)} to ${result.remote}/${result.branch}. ${SITE_NOTE}`;
}

/**
 * @param {{ message: string, file?: string, line?: number, column?: number }} issue
 * @returns {string}
 */
export function issueText(issue) {
  const place = issue.file === undefined ? '' : issue.line === undefined ? issue.file : `${issue.file}:${issue.line}${issue.column === undefined ? '' : `:${issue.column}`}`;
  return place === '' ? issue.message : `${place}: ${issue.message}`;
}

/**
 * @param {string} iso A date in ISO 8601.
 * @returns {string} The date as `YYYY-MM-DD HH:mm` in the local time zone of the browser.
 */
export function scheduledDate(iso) {
  const date = new Date(iso);
  const two = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** @param {{ path: string, status: string }} file */
export function fileText(file) {
  return file.status === 'lock' ? `${file.path} (lock file)` : `${file.path} (${file.status})`;
}

/**
 * Splits the text of a Server-Sent Events stream into events. The part after
 * the last blank line is returned as `rest`, to be put before the next chunk.
 *
 * @param {string} buffer
 * @returns {{ events: { event: string, data: any }[], rest: string }}
 */
export function parseEvents(buffer) {
  const blocks = buffer.replace(/\r\n/g, '\n').split('\n\n');
  const rest = blocks.pop() ?? '';
  const events = [];
  for (const block of blocks) {
    let event = 'message';
    const data = [];
    for (const line of block.split('\n')) {
      if (line.startsWith('event:')) event = line.slice(6).trim();
      else if (line.startsWith('data:')) data.push(line.slice(5).replace(/^ /, ''));
    }
    if (data.length === 0) continue;
    try {
      events.push({ event, data: JSON.parse(data.join('\n')) });
    } catch {
      // A broken event is skipped.
    }
  }
  return { events, rest };
}

/**
 * @typedef {object} PublishDeps
 * @property {() => Promise<void>} flush Saves what is unsaved; rejects when it cannot.
 * @property {() => Promise<{ status: number, body: any }>} checks `GET .../publish`.
 * @property {(request: { message: string, removeDraft: boolean }, onProgress: (text: string) => void) => Promise<{ status: number, body: any }>} publish `POST .../publish`; the answer is the `result` event or the plain JSON.
 * @property {(state: any) => void} onState Called with each new state.
 * @property {() => Promise<void>} [onPublished] Called after a commit, so the editor reads the file again; the flow waits for it.
 */

/**
 * The steps of Publish: checks, one more click for warnings, the draft choice,
 * the message, progress, the result line, and Push again after a failed push.
 *
 * @param {PublishDeps} deps
 */
export function createPublishFlow(deps) {
  /** @type {any} */
  let state = { kind: 'idle' };
  let checked = /** @type {any} */ (null);
  let message = '';
  const set = (/** @type {any} */ next) => {
    state = next;
    deps.onState(state);
  };

  /** @param {{ status: number, body: any }} answer @param {boolean} removeDraft */
  async function finish(answer, removeDraft) {
    const { status, body } = answer;
    // A push that finds nothing new to commit answers HEAD; keep the hash that the failed push showed.
    if (body.commit === 'HEAD' && state.kind === 'push-failed') body.commit = state.commit;
    if (status === 200 && body.commit !== undefined) {
      await deps.onPublished?.();
      if (body.pushed === true) {
        set({ kind: 'done', line: resultLine(body), commit: body.commit });
      } else {
        // The commit stays; only the push can be tried again.
        set({ kind: 'push-failed', commit: body.commit, branch: body.branch, remote: body.remote, output: String(body.output ?? ''), message });
      }
      return;
    }
    if (removeDraft) await deps.onPublished?.();
    const text = body.error ?? `The server answered ${status}.`;
    // The build without "draft" refuses after the click; its errors are listed as those of the checks.
    if (body.refused === 'build-errors') {
      set({ kind: 'refused', code: body.refused, reason: text, errors: body.errors ?? [], warnings: body.warnings ?? [] });
      return;
    }
    set({ kind: 'error', message: text, step: body.step, output: body.output });
  }

  /** @param {boolean} removeDraft */
  async function run(removeDraft) {
    set({ kind: 'running', lines: [] });
    /** @type {string[]} */
    const lines = [];
    try {
      const answer = await deps.publish({ message, removeDraft }, (text) => {
        lines.push(text);
        set({ kind: 'running', lines: [...lines] });
      });
      await finish(answer, removeDraft);
    } catch (error) {
      set({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  }

  return {
    get state() {
      return state;
    },
    /** Saves, then runs the checks. */
    async start() {
      set({ kind: 'checking' });
      try {
        await deps.flush();
        const { status, body } = await deps.checks();
        if (status !== 200) {
          set({
            kind: 'refused',
            code: body.refused,
            reason: body.error ?? `The server answered ${status}.`,
            errors: body.errors ?? [],
            warnings: body.warnings ?? [],
          });
          return;
        }
        checked = body;
        message = body.message;
        set({
          kind: 'review',
          warnings: body.warnings,
          // Warnings need one more click.
          acknowledged: body.warnings.length === 0,
          draft: body.draft,
          scheduled: body.scheduled,
          files: body.files,
          others: body.others,
          message,
          upstream: body.upstream,
          actions: reviewActions(body.draft),
          disabledReason: null,
        });
        refresh();
      } catch (error) {
        set({ kind: 'error', message: error instanceof Error ? error.message : String(error) });
      }
    },
    /** The click that accepts the warnings. */
    acknowledge() {
      if (state.kind !== 'review') return;
      set({ ...state, acknowledged: true });
      refresh();
    },
    /** @param {string} text */
    setMessage(text) {
      message = text;
      if (state.kind === 'review') {
        state = { ...state, message: text };
        refresh();
      }
    },
    /** @param {boolean} removeDraft */
    async publish(removeDraft) {
      if (state.kind !== 'review' || state.disabledReason !== null) return;
      await run(removeDraft);
    },
    /** Tries the push again; the commit is already made. */
    async pushAgain() {
      if (state.kind !== 'push-failed') return;
      await run(false);
    },
  };

  function refresh() {
    if (state.kind !== 'review') return;
    const reason = !state.acknowledged ? 'Continue past the warnings first.' : message.trim() === '' ? 'Write a commit message.' : null;
    const changed = reason !== state.disabledReason;
    state = { ...state, disabledReason: reason };
    if (changed) deps.onState(state);
  }
}

/**
 * The buttons that publish: one, or two choices for a draft.
 *
 * @param {boolean} draft
 * @returns {{ label: string, removeDraft: boolean }[]}
 */
export function reviewActions(draft) {
  return draft
    ? [
        { label: 'Remove draft and publish', removeDraft: true },
        { label: 'Push as draft', removeDraft: false },
      ]
    : [{ label: 'Publish', removeDraft: false }];
}

/**
 * The text of the notice about the date or the draft state.
 *
 * @param {{ draft: boolean, scheduled: string | null }} state
 * @param {string} [noun] What the text calls the document.
 * @returns {string | null}
 */
export function dateNotice(state, noun = 'document') {
  if (state.draft) return `This ${noun} is a draft: it will be pushed but not shown on the site.`;
  if (state.scheduled !== null) return `Scheduled for ${scheduledDate(state.scheduled)}`;
  return null;
}

/**
 * Reads the answer of the publish request: the events of a stream, or plain JSON.
 *
 * @param {Response} response
 * @param {(text: string) => void} onProgress
 * @returns {Promise<{ status: number, body: any }>}
 */
export async function readPublishResponse(response, onProgress) {
  const type = response.headers.get('Content-Type') ?? '';
  if (!type.includes('text/event-stream') || response.body === null) {
    const body = await response.json().catch(() => ({}));
    return { status: response.status, body };
  }
  const reader = response.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  /** @type {{ status: number, body: any } | null} */
  let result = null;
  const take = (/** @type {string} */ chunk) => {
    const parsed = parseEvents((buffer += chunk));
    buffer = parsed.rest;
    for (const { event, data } of parsed.events) {
      if (event === 'progress') onProgress(String(data.text ?? ''));
      else if (event === 'result') {
        const { status, ...body } = data;
        result = { status, body };
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    take(decoder.decode(value, { stream: true }));
  }
  take(decoder.decode() + '\n\n');
  return result ?? { status: 500, body: { error: 'The server ended the stream without a result.' } };
}
