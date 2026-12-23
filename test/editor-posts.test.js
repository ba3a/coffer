import { afterEach, beforeEach, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { NotFoundError, resolvePost } from '../src/plugins/blogs/editor/posts.js';
import { UnsafePathError, assertSafeName, resolveInside } from '../src/editor/safe-path.js';

/** @type {string} */
let root;
/** @type {{ timezone: string, blogs: { id: string, dir: string }[] }} */
let site;

const POST = '---\ntitle: Dovetails\ndate: 2026-06-01\ndraft: true\n---\nText\n';

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'coffer-editor-posts-'));
  const dir = join(root, 'journal');
  mkdirSync(join(dir, 'dovetails'), { recursive: true });
  writeFileSync(join(dir, 'dovetails', 'index.md'), POST);
  site = { timezone: 'UTC', blogs: [{ id: 'journal', dir }] };
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

test('resolvePost finds a draft post by blog and slug', () => {
  const { post, file } = resolvePost(site, 'journal', 'dovetails');
  assert.equal(post.title, 'Dovetails');
  assert.equal(file, post.file);
});

test('resolvePost gives a clear error for an unknown blog or slug', () => {
  assert.throws(() => resolvePost(site, 'nope', 'dovetails'), (e) => e instanceof NotFoundError && /Blog "nope" not found/.test(e.message));
  assert.throws(() => resolvePost(site, 'journal', 'nope'), (e) => e instanceof NotFoundError && /Post "nope" not found/.test(e.message));
});

test('resolvePost refuses unsafe slugs', () => {
  for (const slug of ['..', '../x', '/etc/passwd', 'C:\\x', 'a/b', 'a\\b', '.hidden', 'a\u0000b', 'a\nb', '']) {
    assert.throws(() => resolvePost(site, 'journal', slug), UnsafePathError, JSON.stringify(slug));
  }
});

test('assertSafeName accepts plain names', () => {
  assert.equal(assertSafeName('img-1.jpg'), 'img-1.jpg');
});

test('resolveInside refuses a symbolic link that leaves the folder', (t) => {
  const folder = join(root, 'journal', 'dovetails');
  const outside = join(root, 'secret.txt');
  writeFileSync(outside, 'x');
  const outsideDir = join(root, 'elsewhere');
  mkdirSync(outsideDir);
  symlinkSync(outsideDir, join(folder, 'linkdir'), 'junction');
  assert.throws(() => resolveInside(folder, 'linkdir'), UnsafePathError);
  try {
    symlinkSync(outside, join(folder, 'link.txt'));
    assert.throws(() => resolveInside(folder, 'link.txt'), UnsafePathError);
  } catch (error) {
    const code = /** @type {NodeJS.ErrnoException} */ (error).code;
    if (error instanceof UnsafePathError || code !== 'EPERM') throw error;
  }
  writeFileSync(join(folder, 'ok.txt'), 'x');
  assert.ok(resolveInside(folder, 'ok.txt').endsWith('ok.txt'));
  assert.ok(resolveInside(folder, 'new.txt').endsWith('new.txt'));
});

test('resolvePost refuses a post whose file links out of the blog', (t) => {
  const outsideDir = join(root, 'elsewhere');
  mkdirSync(outsideDir);
  writeFileSync(join(outsideDir, 'index.md'), POST.replace('Dovetails', 'Linked'));
  try {
    symlinkSync(outsideDir, join(site.blogs[0].dir, 'linked'), 'junction');
  } catch {
    t.skip('symbolic links are not available');
    return;
  }
  assert.throws(() => resolvePost(site, 'journal', 'linked'), UnsafePathError);
});
