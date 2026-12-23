import { test } from 'node:test';
import assert from 'node:assert/strict';

import { createPublishFlow, dateNotice, parseEvents, readPublishResponse, resultLine, reviewActions } from '../src/editor/assets/publish-dialog.js';

const CHECKS = {
  branch: 'main',
  upstream: 'origin/main',
  remote: 'origin',
  files: [{ path: 'content/j/a/index.md', status: 'changed' }],
  others: [{ path: 'coffer.yaml', status: 'changed' }],
  prefix: 'Update',
  message: 'Update: A',
  warnings: [],
  draft: false,
  scheduled: null,
};

const PUSHED = { commit: 'abcdef1234567', branch: 'main', remote: 'origin', pushed: true, output: '' };

/** @param {object} over */
function setup(over = {}) {
  /** @type {string[]} */
  const states = [];
  /** @type {any[]} */
  const requests = [];
  const flow = createPublishFlow({
    flush: async () => {},
    checks: async () => ({ status: 200, body: CHECKS }),
    publish: async (request, onProgress) => {
      requests.push(request);
      onProgress('Committing.');
      return { status: 200, body: PUSHED };
    },
    onState: (state) => states.push(state.kind),
    ...over,
  });
  return { flow, states, requests };
}

test('the result line follows the spec', () => {
  assert.equal(resultLine(PUSHED), 'Published abcdef1 to origin/main. The site rebuilds when your host has picked it up.');
});

test('server events are parsed and a partial event waits', () => {
  const first = parseEvents('event: progress\ndata: {"text":"a"}\n\nevent: result\ndata: {"sta');
  assert.deepEqual(first.events, [{ event: 'progress', data: { text: 'a' } }]);
  const next = parseEvents(first.rest + 'tus":200}\n\n');
  assert.deepEqual(next.events, [{ event: 'result', data: { status: 200 } }]);
});

test('a draft offers the two choices of the spec, other posts one button', () => {
  assert.deepEqual(reviewActions(true).map((a) => [a.label, a.removeDraft]), [['Remove draft and publish', true], ['Push as draft', false]]);
  assert.deepEqual(reviewActions(false).map((a) => a.label), ['Publish']);
  assert.equal(dateNotice({ draft: true, scheduled: null }, 'post'), 'This post is a draft: it will be pushed but not shown on the site.');
  assert.match(String(dateNotice({ draft: false, scheduled: '2031-01-02T03:04:00.000Z' })), /^Scheduled for 20\d\d-/);
  assert.equal(dateNotice({ draft: false, scheduled: null }), null);
});

test('the review shows files, other changes and the editable message', async () => {
  const { flow, states } = setup();
  await flow.start();
  assert.deepEqual(states.slice(0, 2), ['checking', 'review']);
  const state = flow.state;
  assert.equal(state.kind, 'review');
  assert.equal(state.message, 'Update: A');
  assert.equal(state.files.length, 1);
  assert.equal(state.others.length, 1);
  assert.equal(state.disabledReason, null);
  flow.setMessage('   ');
  assert.equal(flow.state.disabledReason, 'Write a commit message.');
  flow.setMessage('Mine');
  assert.equal(flow.state.disabledReason, null);
});

test('a refusal disables Publish and gives the reason', async () => {
  const { flow, requests } = setup({ checks: async () => ({ status: 409, body: { refused: 'behind', error: 'Pull first; the editor never merges' } }) });
  await flow.start();
  assert.equal(flow.state.kind, 'refused');
  assert.equal(flow.state.reason, 'Pull first; the editor never merges');
  await flow.publish(false);
  assert.equal(flow.state.kind, 'refused');
  assert.equal(requests.length, 0);
});

test('build errors are listed with the refusal', async () => {
  const { flow } = setup({ checks: async () => ({ status: 409, body: { refused: 'build-errors', error: 'The build has 1 error(s).', errors: [{ message: 'bad' }] } }) });
  await flow.start();
  assert.deepEqual(flow.state.errors, [{ message: 'bad' }]);
});

test('build errors of the publish itself are listed too', async () => {
  const body = { refused: 'build-errors', error: 'The build has 1 error(s).', errors: [{ message: 'bad' }] };
  const { flow } = setup({ publish: async () => ({ status: 409, body }) });
  await flow.start();
  await flow.publish(true);
  assert.equal(flow.state.kind, 'refused');
  assert.deepEqual(flow.state.errors, [{ message: 'bad' }]);
});

test('warnings need one more click before anything is published', async () => {
  const { flow, requests } = setup({ checks: async () => ({ status: 200, body: { ...CHECKS, warnings: [{ message: 'no alt' }] } }) });
  await flow.start();
  assert.equal(flow.state.acknowledged, false);
  assert.ok(flow.state.disabledReason);
  await flow.publish(false);
  assert.equal(requests.length, 0);
  flow.acknowledge();
  assert.equal(flow.state.disabledReason, null);
  await flow.publish(false);
  assert.equal(requests.length, 1);
  assert.equal(flow.state.kind, 'done');
});

test('the draft choice decides removeDraft and progress is shown', async () => {
  const { flow, requests, states } = setup({ checks: async () => ({ status: 200, body: { ...CHECKS, draft: true } }) });
  await flow.start();
  await flow.publish(true);
  assert.deepEqual(requests, [{ message: 'Update: A', removeDraft: true }]);
  assert.ok(states.includes('running'));
  assert.equal(flow.state.kind, 'done');
  assert.match(flow.state.line, /^Published abcdef1 to origin\/main\./);
});

test('a failed push shows the git message and Push again, and keeps the commit', async () => {
  let calls = 0;
  const { flow } = setup({
    publish: async () => {
      calls += 1;
      if (calls === 1) return { status: 200, body: { ...PUSHED, pushed: false, output: 'fatal: could not read Username' } };
      return { status: 200, body: PUSHED };
    },
  });
  await flow.start();
  await flow.publish(true);
  assert.equal(flow.state.kind, 'push-failed');
  assert.equal(flow.state.output, 'fatal: could not read Username');
  assert.equal(flow.state.commit, 'abcdef1234567');
  await flow.pushAgain();
  assert.equal(flow.state.kind, 'done');
  assert.equal(calls, 2);
});

test('Push again does not remove the draft a second time', async () => {
  /** @type {boolean[]} */
  const seen = [];
  const { flow } = setup({
    checks: async () => ({ status: 200, body: { ...CHECKS, draft: true } }),
    publish: async (/** @type {any} */ request) => {
      seen.push(request.removeDraft);
      return { status: 200, body: { ...PUSHED, pushed: seen.length > 1, output: 'x' } };
    },
  });
  await flow.start();
  await flow.publish(true);
  await flow.pushAgain();
  assert.deepEqual(seen, [true, false]);
});

test('a failed commit shows the error and offers no Push again', async () => {
  const { flow } = setup({ publish: async () => ({ status: 500, body: { step: 'commit', error: 'git commit failed: hook' } }) });
  await flow.start();
  await flow.publish(false);
  assert.equal(flow.state.kind, 'error');
  assert.equal(flow.state.message, 'git commit failed: hook');
  await flow.pushAgain();
  assert.equal(flow.state.kind, 'error');
});

/** @param {string[]} chunks */
function streamResponse(chunks) {
  const encoder = new TextEncoder();
  const body = new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk));
      controller.close();
    },
  });
  return new Response(body, { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
}

test('the stream gives progress calls and the result, split mid-event', async () => {
  const text = 'event: progress\ndata: {"text":"Committing."}\n\nevent: progress\ndata: {"text":"Pushing."}\n\nevent: result\ndata: {"status":200,"commit":"abc","pushed":true}\n\n';
  const cut = text.indexOf('"Pushing') + 3;
  /** @type {string[]} */
  const progress = [];
  const answer = await readPublishResponse(streamResponse([text.slice(0, 20), text.slice(20, cut), text.slice(cut)]), (t) => progress.push(t));
  assert.deepEqual(progress, ['Committing.', 'Pushing.']);
  assert.deepEqual(answer, { status: 200, body: { commit: 'abc', pushed: true } });
});

test('a stream that ends without a result answers 500', async () => {
  const answer = await readPublishResponse(streamResponse(['event: progress\ndata: {"text":"x"}\n\n']), () => {});
  assert.equal(answer.status, 500);
  assert.match(answer.body.error, /without a result/);
});

test('a plain JSON answer is passed on with its status', async () => {
  const response = new Response(JSON.stringify({ error: 'conflict' }), { status: 409, headers: { 'Content-Type': 'application/json' } });
  assert.deepEqual(await readPublishResponse(response, () => {}), { status: 409, body: { error: 'conflict' } });
});

test('the editor reads the file again before Push again is offered', async () => {
  /** @type {string[]} */
  const order = [];
  const { flow } = setup({
    publish: async () => ({ status: 200, body: { ...PUSHED, pushed: false, output: 'no' } }),
    onPublished: async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      order.push('reloaded');
    },
    onState: (/** @type {any} */ state) => order.push(state.kind),
  });
  await flow.start();
  await flow.publish(true);
  assert.deepEqual(order.slice(-3), ['running', 'reloaded', 'push-failed']);
});

test('a save that fails stops before the checks', async () => {
  const { flow } = setup({ flush: async () => { throw new Error('The file changed on disk.'); } });
  await flow.start();
  assert.equal(flow.state.kind, 'error');
});
