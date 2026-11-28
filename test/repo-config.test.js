// Guards repository settings that other files rely on.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('..', import.meta.url));
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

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
