import { test } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, sep } from 'node:path';

import { findRefusals } from '../src/init/safety.js';

const TARGETS = ['.gitignore', 'coffer.yaml', 'content/blog/start-here/index.md', 'content/home.md', 'package.json'];

/**
 * @param {(root: string) => void | Promise<void>} body
 */
async function inTempDir(body) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-safety-'));
  try {
    await body(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

/**
 * @param {string} root
 * @param {...string} paths Files to make; a trailing slash makes a directory.
 */
function make(root, ...paths) {
  for (const path of paths) {
    const target = join(root, ...path.split('/'));
    if (path.endsWith('/')) {
      mkdirSync(target, { recursive: true });
    } else {
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, 'x\n');
    }
  }
}

/**
 * A directory link that needs no privilege: a junction on Windows.
 *
 * @param {string} target
 * @param {string} path
 */
function linkDirectory(target, path) {
  symlinkSync(target, path, process.platform === 'win32' ? 'junction' : 'dir');
}

/**
 * @param {string} root
 * @param {string} dir
 * @returns {Record<string, string[]>} Paths relative to root, by refusal code.
 */
function refused(root, dir, targets = TARGETS) {
  return Object.fromEntries(
    findRefusals(dir, targets).map((refusal) => {
      assert.ok(refusal.reason, `${refusal.code} has no reason`);
      return [refusal.code, refusal.paths.map((path) => relative(root, path).split(sep).join('/'))];
    }),
  );
}

test('a missing directory, an empty one and one with unrelated files pass', async () => {
  await inTempDir((root) => {
    assert.deepEqual(findRefusals(join(root, 'missing', 'deeper'), TARGETS), []);
    assert.deepEqual(findRefusals(root, TARGETS), []);
    make(root, 'notes.txt', 'content/other.md', 'content/blog/', 'src/index.js', 'coffer.yaml.bak');
    assert.deepEqual(findRefusals(root, TARGETS), []);
  });
});

test('a coffer.yaml in the directory is refused, in any letter case', async () => {
  await inTempDir((root) => {
    make(root, 'site/Coffer.YAML');
    const found = findRefusals(join(root, 'site'), ['package.json']);
    assert.deepEqual(found, [
      { code: 'inside-project', reason: found[0]?.reason, paths: [join(root, 'site', 'Coffer.YAML')] },
    ]);
    assert.match(found[0].reason, /coffer\.yaml/);
  });
});

test('a coffer.yaml in a parent is refused, also for a directory that does not exist', async () => {
  await inTempDir((root) => {
    make(root, 'coffer.yaml', 'a/COFFER.yaml', 'a/b/');
    const expected = { 'inside-project': ['a/COFFER.yaml', 'coffer.yaml'] };
    assert.deepEqual(refused(root, join(root, 'a', 'b')), expected);
    assert.deepEqual(refused(root, join(root, 'a', 'new', 'site')), expected);
  });
});

test('a coffer.yaml in a directory below is refused, in any letter case', async () => {
  await inTempDir((root) => {
    make(root, 'one/coffer.yaml', 'two/deep/er/Coffer.Yaml');
    assert.deepEqual(refused(root, root), { 'contains-project': ['one/coffer.yaml', 'two/deep/er/Coffer.Yaml'] });
  });
});

test('a coffer.yaml inside node_modules or .git causes no refusal', async () => {
  await inTempDir((root) => {
    make(root, 'node_modules/pkg/coffer.yaml', '.git/coffer.yaml', 'tools/node_modules/coffer.yaml', 'tools/.git/x/coffer.yaml');
    assert.deepEqual(findRefusals(root, TARGETS), []);
  });
});

test('the search below does not follow a directory link', async () => {
  await inTempDir((root) => {
    make(root, 'elsewhere/coffer.yaml', 'site/');
    linkDirectory(join(root, 'elsewhere'), join(root, 'site', 'linked'));
    linkDirectory(join(root, 'site'), join(root, 'site', 'loop'));
    assert.deepEqual(findRefusals(join(root, 'site'), TARGETS), []);
  });
});

test('a file that would be written is refused, an existing directory is not', async () => {
  await inTempDir((root) => {
    make(root, '.gitignore', 'content/home.md', 'content/blog/start-here/');
    assert.deepEqual(refused(root, root), { 'file-exists': ['.gitignore', 'content/home.md'] });
  });
});

test('a collision that differs only in letter case is reported', async () => {
  await inTempDir((root) => {
    make(root, 'Package.JSON', 'Content/Blog/Start-Here/INDEX.md');
    assert.deepEqual(refused(root, root), { 'file-exists': ['Content/Blog/Start-Here/INDEX.md', 'Package.JSON'] });
  });
});

test('a file where a directory is needed is reported once', async () => {
  await inTempDir((root) => {
    make(root, 'Content');
    assert.deepEqual(refused(root, root), { 'file-exists': ['Content'] });
  });
});

test('a directory where a file would be written is reported', async () => {
  await inTempDir((root) => {
    make(root, 'package.json/');
    assert.deepEqual(refused(root, root), { 'file-exists': ['package.json'] });
  });
});

test('a directory that is a file is refused', async () => {
  await inTempDir((root) => {
    make(root, 'site');
    assert.deepEqual(refused(root, join(root, 'site')), { 'not-a-directory': ['site'] });
  });
});

test('a directory below a file is refused', async () => {
  await inTempDir((root) => {
    make(root, 'file');
    assert.deepEqual(refused(root, join(root, 'file', 'a', 'b')), { 'not-a-directory': ['file'] });
  });
});

test('a directory that is a link is refused, and its files still count', async () => {
  await inTempDir((root) => {
    make(root, 'real/package.json', 'real/sub/coffer.yaml');
    linkDirectory(join(root, 'real'), join(root, 'site'));
    assert.deepEqual(refused(root, join(root, 'site')), {
      'file-exists': ['site/package.json'],
      'symbolic-link': ['site'],
    });
    assert.deepEqual(refused(root, `${join(root, 'site')}${sep}`)['symbolic-link'], ['site']);
  });
});

test('a link on a path to be written is refused and not followed', async () => {
  await inTempDir((root) => {
    make(root, 'elsewhere/home.md', 'site/content/');
    linkDirectory(join(root, 'elsewhere'), join(root, 'site', 'content', 'blog'));
    assert.deepEqual(refused(root, join(root, 'site')), { 'symbolic-link': ['site/content/blog'] });
  });
});

test('a link whose name differs only in letter case is refused', async () => {
  await inTempDir((root) => {
    make(root, 'elsewhere/', 'site/');
    linkDirectory(join(root, 'elsewhere'), join(root, 'site', 'Content'));
    assert.deepEqual(refused(root, join(root, 'site')), { 'symbolic-link': ['site/Content'] });
  });
});

test('a dangling link as the directory is refused', async () => {
  await inTempDir((root) => {
    linkDirectory(join(root, 'gone'), join(root, 'site'));
    assert.deepEqual(refused(root, join(root, 'site')), { 'symbolic-link': ['site'] });
  });
});

test('a link that no written path goes through, or above the directory, passes', async () => {
  await inTempDir((root) => {
    make(root, 'elsewhere/', 'real/site/');
    linkDirectory(join(root, 'elsewhere'), join(root, 'real', 'site', 'assets'));
    linkDirectory(join(root, 'real'), join(root, 'link'));
    assert.deepEqual(findRefusals(join(root, 'link', 'site'), TARGETS), []);
    assert.deepEqual(findRefusals(join(root, 'link', 'new'), TARGETS), []);
  });
});

test('a file link on a path to be written is refused', async (t) => {
  await inTempDir((root) => {
    make(root, 'elsewhere.json', 'site/');
    try {
      symlinkSync(join(root, 'elsewhere.json'), join(root, 'site', 'package.json'), 'file');
    } catch (error) {
      if (/** @type {NodeJS.ErrnoException} */ (error).code !== 'EPERM') throw error;
      t.skip('the system refuses to create a file link');
      return;
    }
    assert.deepEqual(refused(root, join(root, 'site')), {
      'file-exists': ['site/package.json'],
      'symbolic-link': ['site/package.json'],
    });
  });
});

test('a parent that cannot be listed is still probed for coffer.yaml', async (t) => {
  if (process.platform === 'win32' || process.getuid?.() === 0) {
    t.skip('needs a directory that this user cannot list');
    return;
  }
  await inTempDir((root) => {
    make(root, 'locked/coffer.yaml', 'locked/site/');
    chmodSync(join(root, 'locked'), 0o111);
    try {
      assert.deepEqual(refused(root, join(root, 'locked', 'site')), { 'inside-project': ['locked/coffer.yaml'] });
    } finally {
      chmodSync(join(root, 'locked'), 0o755);
    }
  });
});

test('a directory with several problems yields all of them, and nothing is written', async () => {
  await inTempDir((root) => {
    make(root, 'coffer.yaml', 'elsewhere/', 'site/coffer.yaml', 'site/old/coffer.yaml', 'site/.gitignore', 'site/package.json');
    linkDirectory(join(root, 'elsewhere'), join(root, 'site', 'content'));
    const before = readdirSync(root, { recursive: true }).sort();
    assert.deepEqual(refused(root, join(root, 'site')), {
      'inside-project': ['coffer.yaml', 'site/coffer.yaml'],
      'contains-project': ['site/old/coffer.yaml'],
      'file-exists': ['site/.gitignore', 'site/coffer.yaml', 'site/package.json'],
      'symbolic-link': ['site/content'],
    });
    assert.deepEqual(readdirSync(root, { recursive: true }).sort(), before);
  });
});

test('a relative directory is resolved against the working directory', () => {
  const found = findRefusals('.', ['package.json']);
  const collision = found.find((refusal) => refusal.code === 'file-exists');
  assert.deepEqual(collision?.paths, [join(process.cwd(), 'package.json')]);
});
