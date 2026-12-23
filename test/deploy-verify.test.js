import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { run, USAGE } from '../src/cli.js';

const HOME = 'https://blog.example.net/';
const INFO = 'https://blog.example.net/build-info.json';
const BUILD_INFO = {
  builtAt: '2026-01-02T03:04:05.000Z',
  engineVersion: '9.8.7',
  sources: {},
  nextScheduledAt: null,
};

const BLOCK = 'deploy: { strategy: cloudflare-pages, project: my-blog }';

/** @param {string} [baseUrl] @param {string} [deploy] */
function site(baseUrl = 'https://blog.example.net', deploy = BLOCK) {
  return `sites:\n  - { id: blog, baseUrl: "${baseUrl}", title: Blog${deploy && `, ${deploy}`} }\n`;
}

const page = () => new Response('<!doctype html>', { headers: { 'content-type': 'text/html' } });

/** @param {unknown} [body] @param {string | null} [cacheControl] */
function info(body = BUILD_INFO, cacheControl = 'no-cache') {
  return () =>
    new Response(typeof body === 'string' ? body : JSON.stringify(body), {
      headers: cacheControl === null ? {} : { 'cache-control': cacheControl },
    });
}

/**
 * Runs `coffer deploy verify` against a made-up web server.
 *
 * @param {Record<string, () => Response>} routes Answers by address; any other address is a 404.
 * @param {{ config?: string, args?: string[] }} [options]
 */
async function verify(routes, { config = site(), args = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-verify-'));
  /** @type {string[]} */
  const requests = [];
  const fetchFake = /** @type {typeof fetch} */ (async (input) => {
    requests.push(String(input));
    return routes[String(input)]?.() ?? new Response('gone', { status: 404 });
  });
  let out = '';
  let err = '';
  try {
    writeFileSync(join(dir, 'coffer.yaml'), config);
    const code = await run(
      ['deploy', 'verify', '--config', join(dir, 'coffer.yaml'), ...args],
      { out: (text) => void (out += text), err: (text) => void (err += text) },
      { http: { fetch: fetchFake } },
    );
    return { code, out, err, requests };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('a site that answers passes and says when and with what it was built', async () => {
  const result = await verify({ [HOME]: page, [INFO]: info() });
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.requests.sort(), [HOME, INFO]);
  assert.match(result.out, /builtAt: 2026-01-02T03:04:05\.000Z\n/);
  assert.match(result.out, /engineVersion: 9\.8\.7\n/);
  assert.match(result.out, /blog: https:\/\/blog\.example\.net passed/);
  assert.equal(result.err, '');
});

test('a site with nothing at "/" passes without a home page', async () => {
  const result = await verify({ [INFO]: info() }, { config: site(undefined, `${BLOCK}, disable: [home]`) });
  assert.equal(result.code, 0, result.err);
  assert.deepEqual(result.requests, [INFO]);
});

test('a blog at the root keeps the home page required when "home" is disabled', async () => {
  const config = site(undefined, `${BLOCK}, disable: [home], blogs: [{ id: notes, dir: content/notes, prefix: "" }]`);
  const result = await verify({ [INFO]: info() }, { config });
  assert.equal(result.code, 1);
  assert.deepEqual(result.requests.sort(), [HOME, INFO]);
});

test('a baseUrl with a path is kept, and redirects are followed', async () => {
  const result = await verify(
    {
      'https://blog.example.net/sub/': () => new Response(null, { status: 301, headers: { location: '/new/' } }),
      'https://blog.example.net/new/': page,
      'https://blog.example.net/sub/build-info.json': info(),
    },
    { config: site('https://blog.example.net/sub/'), args: ['--site=blog'] },
  );
  assert.equal(result.code, 0, result.err);
});

test('an unreachable site fails with the reason for both requests', async () => {
  const refused = () => {
    throw new TypeError('fetch failed', { cause: { code: 'ECONNREFUSED' } });
  };
  const result = await verify({ [HOME]: refused, [INFO]: refused });
  assert.equal(result.code, 1);
  assert.match(result.err, /https:\/\/blog\.example\.net\/: ECONNREFUSED/);
  assert.match(result.err, /https:\/\/blog\.example\.net\/build-info\.json: ECONNREFUSED/);
  assert.match(result.err, /blog: https:\/\/blog\.example\.net failed/);
  assert.equal(result.out, '');
});

test('a home page that does not answer 200 fails', async () => {
  for (const status of [204, 404, 500]) {
    const result = await verify({ [HOME]: () => new Response(null, { status }), [INFO]: info() });
    assert.equal(result.code, 1);
    assert.match(result.err, new RegExp(`net/: the server answered ${status}\\n`));
    assert.doesNotMatch(result.out, /passed/);
  }
});

test('a bad build-info.json fails', async () => {
  for (const [route, reason] of /** @type {const} */ ([
    [info('<html>'), /not valid JSON/],
    [info({ ...BUILD_INFO, builtAt: 'yesterday' }), /not a build-info file: "builtAt"/],
    [info(' '.repeat(300 * 1024)), /larger than/],
    [() => new Response('gone', { status: 404 }), /answered 404/],
  ])) {
    const result = await verify({ [HOME]: page, [INFO]: route });
    assert.equal(result.code, 1);
    assert.match(result.err, reason);
    assert.doesNotMatch(result.out, /builtAt|passed/);
  }
});

test('a build-info.json without Cache-Control no-cache passes with a warning', async () => {
  for (const header of [null, 'public, max-age=14400', 'x-no-cache']) {
    const result = await verify({ [HOME]: page, [INFO]: info(BUILD_INFO, header) });
    assert.equal(result.code, 0, result.err);
    assert.match(result.err, /^warning: .*build-info\.json.*Cache-Control: no-cache/);
  }
  const among = await verify({ [HOME]: page, [INFO]: info(BUILD_INFO, 'public, No-Cache') });
  assert.equal(among.err, '');
});

test('control characters from the server do not reach the terminal', async () => {
  const result = await verify({ [HOME]: page, [INFO]: info({ ...BUILD_INFO, engineVersion: '1\u001b[2J\n2\u009b' }) });
  assert.equal(result.code, 0, result.err);
  assert.match(result.out, /engineVersion: 12\n/);
});

test('a site without a deploy block exits 1 without a request', async () => {
  for (const args of [[], ['--site', 'blog']]) {
    const result = await verify({}, { config: site(undefined, ''), args });
    assert.equal(result.code, 1);
    assert.match(result.err, /^coffer deploy verify: .*(no|a) deploy block.*nothing to verify/);
    assert.deepEqual(result.requests, []);
  }
});

test('the placeholder address is refused without a request', async () => {
  for (const address of ['https://example.org', 'https://EXAMPLE.org/']) {
    const result = await verify({}, { config: site(address) });
    assert.equal(result.code, 1);
    assert.match(result.err, /placeholder.*https:\/\/example\.org.*baseUrl/);
    assert.deepEqual(result.requests, []);
  }
});

test('usage errors exit 2 without a request', async () => {
  for (const args of [['--dry-run'], ['--out', 'dist'], ['now'], ['--site'], ['--site', 'nope']]) {
    const result = await verify({}, { args });
    assert.equal(result.code, 2, args.join(' '));
    assert.match(result.err, /^coffer/);
    assert.deepEqual(result.requests, []);
  }
  const several = await verify({}, { config: `${site()}  - { id: two, baseUrl: "https://two.example.net", title: Two, ${BLOCK} }\n` });
  assert.equal(several.code, 2);
  assert.match(several.err, /--site.*blog, two/);
});

test('the usage text and the documentation describe the command', () => {
  assert.match(USAGE, /deploy verify/);
  const docs = readFileSync(fileURLToPath(new URL('../docs/deploy.md', import.meta.url)), 'utf8');
  assert.ok(docs.includes('coffer deploy verify [--site <id>] [--config <path>]'));
});
