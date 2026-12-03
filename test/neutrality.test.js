// Contamination guard: the code and defaults that ship and run have no behaviour
// or default tied to the author's sites or projects.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const coffer = fileURLToPath(new URL('..', import.meta.url));
const SHIPPED_DIRS = ['bin', 'src', 'theme', 'i18n', 'templates'];

/**
 * Forbidden words, matched case-insensitively. "roto" must not directly follow
 * a letter, so that words such as "protocol" and "prototype" are not flagged.
 */
const FORBIDDEN = ['ba3a', 'specloop', '(?<![a-z])roto', 'faultory'];
const FORBIDDEN_RE = new RegExp(FORBIDDEN.join('|'), 'i');

const IGNORED_DIRS = new Set(['node_modules', '.git', 'dist', '.cache', '.coffer']);

/**
 * Files in `dirs` that are tracked or untracked-but-not-ignored, as
 * forward-slash paths relative to `root`. Falls back to walking the directories
 * when git is unavailable or `root` is not in a repository.
 *
 * @param {string} root
 * @param {string[]} dirs Directories relative to `root`.
 * @param {boolean} useGit
 * @returns {string[]}
 */
function listFiles(root, dirs, useGit) {
  if (useGit) {
    try {
      const out = execFileSync(
        'git',
        ['ls-files', '--cached', '--others', '--exclude-standard', '-z', '--', ...dirs],
        { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] },
      );
      return [...new Set(out.split('\0').filter(Boolean))].filter((file) =>
        existsSync(join(root, file)),
      );
    } catch {
      // fall through to the directory walk
    }
  }
  /** @type {string[]} */
  const files = [];
  /** @param {string} dir */
  const walk = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const full = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!IGNORED_DIRS.has(entry.name)) walk(full);
      } else if (entry.isFile()) {
        files.push(relative(root, full).split(sep).join('/'));
      }
    }
  };
  for (const dir of dirs) {
    if (existsSync(join(root, dir))) walk(join(root, dir));
  }
  return files;
}

/**
 * Scans the text files in `dirs` and returns one message per offending line.
 *
 * @param {string} root
 * @param {string[]} dirs Directories relative to `root`.
 * @param {{ useGit?: boolean }} [options]
 * @returns {string[]}
 */
function findViolations(root, dirs, { useGit = true } = {}) {
  /** @type {string[]} */
  const violations = [];
  for (const file of listFiles(root, dirs, useGit)) {
    const buffer = readFileSync(join(root, file));
    if (buffer.includes(0)) continue;
    buffer
      .toString('utf8')
      .split(/\r?\n/)
      .forEach((line, index) => {
        if (FORBIDDEN_RE.test(line)) {
          violations.push(`${file}:${index + 1}: ${line.trim()}`);
        }
      });
  }
  return violations;
}

/**
 * @param {Record<string, string>} files
 * @param {(root: string) => void} check
 */
function withTree(files, check) {
  const root = mkdtempSync(join(tmpdir(), 'coffer-neutrality-'));
  try {
    for (const [name, content] of Object.entries(files)) {
      const target = join(root, ...name.split('/'));
      mkdirSync(join(target, '..'), { recursive: true });
      writeFileSync(target, content);
    }
    check(root);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('the shipped code and defaults name no project or site of the author', () => {
  const violations = findViolations(coffer, SHIPPED_DIRS);
  assert.deepEqual(violations, [], `forbidden words found:\n${violations.join('\n')}`);
});

test('a forbidden word in src/ is reported with file and line', () => {
  withTree(
    {
      'src/page.js': 'const a = 1;\n// see BA3A.dev\n',
      'README.md': 'ba3a\n',
      'test/page.test.js': 'ba3a\n',
    },
    (root) => {
      assert.deepEqual(findViolations(root, SHIPPED_DIRS, { useGit: false }), [
        'src/page.js:2: // see BA3A.dev',
      ]);
    },
  );
});

test('"protocol" is not flagged', () => {
  withTree({ 'src/a.js': '// the protocol\n' }, (root) => {
    assert.deepEqual(findViolations(root, SHIPPED_DIRS, { useGit: false }), []);
  });
});
