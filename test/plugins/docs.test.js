/**
 * docs/plugins.md against the code: it names every export of the plugin API, its
 * samples are those of the bookshelf sample, and its example configuration loads.
 */

import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';

import ts from 'typescript';

import { loadConfig } from '../../src/config.js';
import * as api from '../../src/plugins/api.js';

const ENGINE = fileURLToPath(new URL('../..', import.meta.url));
const SAMPLE = join(ENGINE, 'test', 'fixtures', 'plugins', 'bookshelf');
/** @param {string} path */
const read = (path) => readFileSync(path, 'utf8').replace(/\r\n/g, '\n');
const DOC = read(join(ENGINE, 'docs', 'plugins.md'));

/** @type {string[]} */
const made = [];
/** @type {string[]} */
const links = [];
after(() => {
  // The link goes first, and alone: a recursive removal must never reach this repository.
  for (const link of links) unlinkSync(link);
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

/**
 * The names of the values and of the types that `coffer/plugin` exports, as the
 * TypeScript compiler reports them: it knows every form of export.
 */
function exportedNames() {
  const file = join(ENGINE, 'src', 'plugins', 'api.js');
  const program = ts.createProgram([file], { allowJs: true, noEmit: true, module: ts.ModuleKind.NodeNext, types: [], noLib: true });
  const checker = program.getTypeChecker();
  const source = program.getSourceFile(file);
  const module = source && checker.getSymbolAtLocation(source);
  assert.ok(module, 'the compiler does not read api.js as a module');
  return checker.getExportsOfModule(module).map((symbol) => symbol.name);
}

/** Whether a code span of the text starts with the name. @param {string} text @param {string} name */
const names = (text, name) => new RegExp(`\`(new )?${name}[\`(]`).test(text);

/** The samples of the document, each with the file it is from. */
const SAMPLES = [...DOC.matchAll(/^<!-- bookshelf: (\S+) -->\n```\w+\n([\s\S]*?)^```$/gm)].map(([, file, body]) => ({ file, body }));

describe('docs/plugins.md', () => {
  it('names every export of the plugin API', () => {
    const exported = exportedNames();
    // Values as the module has them, and types: re-exported, of one line and of more.
    const expected = [...Object.keys(api), 'FieldSpec', 'EditorKind', 'DevRouter'];
    assert.deepEqual(expected.filter((name) => !exported.includes(name)), []);
    assert.deepEqual(exported.filter((name) => !names(DOC, name)), []);
  });

  it('would fail for an export that it does not name', () => {
    assert.ok(!names(DOC, 'definePlugi'));
    assert.ok(!names(DOC, 'notAnExport'));
  });

  it('shows code of the bookshelf sample as the sample has it', () => {
    const code = SAMPLES.filter(({ file }) => file !== 'site');
    assert.ok(code.length >= 5);
    for (const { file, body } of code) assert.ok(read(join(SAMPLE, file)).includes(body), `not in ${file}:\n${body}`);
  });

  it('has an example configuration that loads the sample', () => {
    const [example] = SAMPLES.filter(({ file }) => file === 'site');
    assert.ok(example);
    const dir = mkdtempSync(join(tmpdir(), 'coffer-plugin-docs-'));
    made.push(dir);
    cpSync(SAMPLE, join(dir, 'plugins', 'bookshelf'), { recursive: true });
    for (const folder of ['content/notes', 'content/books', 'node_modules']) mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, 'coffer.yaml'), example.body);
    const link = join(dir, 'node_modules', 'coffer');
    // A junction needs no privilege on Windows; elsewhere the type is ignored.
    symlinkSync(ENGINE, link, 'junction');
    links.push(link);
    const [site] = loadConfig({ cwd: dir }).sites;
    assert.ok(site.instances?.some((instance) => instance.plugin === 'bookshelf'));
  });
});
