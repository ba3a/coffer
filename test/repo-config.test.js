// Guards repository settings that other files rely on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';

import { INSTALL_COMMAND } from './installer/run.js';

const root = fileURLToPath(new URL('..', import.meta.url));
/** @param {string} path */
const read = (path) => readFileSync(join(root, ...path.split('/')), 'utf8').replace(/\r\n/g, '\n');
const pkg = JSON.parse(read('package.json'));

test('.nvmrc names a Node.js version the package supports', () => {
  const nvmrc = readFileSync(join(root, '.nvmrc'), 'utf8');
  assert.match(nvmrc, /^\d+(\.\d+){0,2}\n$/);
  const minimum = Number(/(\d+)/.exec(pkg.engines.node)?.[1]);
  assert.ok(Number(nvmrc.split('.')[0]) >= minimum, `${nvmrc.trim()} is older than engines.node ${pkg.engines.node}`);
});

test('nunjucks takes the chokidar the package depends on', () => {
  // A fresh install fails without this: nunjucks lists chokidar 3 as an optional
  // peer, so `npm install` without a lock file fails with ERESOLVE when the
  // package depends on chokidar 5.
  assert.ok(pkg.dependencies.chokidar);
  assert.equal(pkg.overrides.nunjucks.chokidar, '$chokidar');
});

test('the release tag job runs the installer command of docs/init.md', () => {
  const documented = read('docs/init.md')
    .split('\n')
    .filter((line) => line.startsWith('npx --yes '));
  assert.deepEqual(documented, [INSTALL_COMMAND]);
});

test('ci.yml tests the documented installer only on v* tags, on both systems', () => {
  const workflow = parse(read('.github/workflows/ci.yml'));
  assert.deepEqual(workflow.on.push.tags, ['**'], 'a push of a tag starts the workflow');
  const job = workflow.jobs['installer-tag'];
  assert.equal(job.if, "startsWith(github.ref, 'refs/tags/v')");
  assert.equal(job['runs-on'], '${{ matrix.os }}');
  assert.deepEqual(job.strategy.matrix.os, ['ubuntu-latest', 'windows-latest']);
  /** @type {{ uses?: string, run?: string, with?: Record<string, string> }[]} */
  const steps = job.steps;
  const node = steps.find((step) => step.uses?.startsWith('actions/setup-node@'));
  assert.equal(node?.with?.['node-version-file'], '.nvmrc');
  assert.equal(node?.with?.cache, undefined, 'a user has no npm cache from an earlier run');
  assert.deepEqual(
    steps.flatMap((step) => step.run ?? []),
    ['npm ci', 'node test/installer/run.js tag'],
  );
});

test('specloop.yml covers the jobs of ci.yml on the branches that ci.yml ignores', () => {
  const ci = parse(read('.github/workflows/ci.yml'));
  const specloop = parse(read('.github/workflows/specloop.yml'));
  assert.deepEqual(specloop.on, { push: { branches: ci.on.push['branches-ignore'] } });
  assert.deepEqual(specloop.jobs.installer, ci.jobs.installer);
  assert.deepEqual(Object.keys(specloop.jobs), Object.keys(ci.jobs).filter((name) => name !== 'installer-tag'));

  const { os, shard } = specloop.jobs.test.strategy.matrix;
  assert.deepEqual(os, ci.jobs.test.strategy.matrix.os);
  assert.deepEqual(shard, [1, 2, 3], 'every shard of 3 runs');
  /** @type {{ run?: string }[]} */
  const steps = specloop.jobs.test.steps;
  // The commands of `npm test`, with the shard added.
  const [tests, types] = pkg.scripts.test.split(' && ');
  assert.deepEqual(
    steps.flatMap((step) => step.run ?? []),
    ['npm ci', tests.replace('--test ', '--test --test-shard=${{ matrix.shard }}/3 '), types],
  );
});

test('CONTRIBUTING.md says what to do when the release tag job fails', () => {
  const versions = /\n## Versions\n([\s\S]*?)\n## /.exec(read('CONTRIBUTING.md'))?.[1] ?? '';
  assert.match(versions, /`installer-tag`/);
  assert.match(versions, /release is broken/);
  assert.match(versions, /new patch release/);
});
