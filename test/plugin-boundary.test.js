/**
 * The boundary of the plugins (specs/plugins.md, section 3): a built-in plugin
 * imports only src/plugins/api.js, its own folder, `node:` modules and npm
 * packages. So whatever a built-in plugin needs, an external plugin can have.
 */

import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { isBuiltin } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { after, describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const PLUGINS_DIR = fileURLToPath(new URL('../src/plugins/', import.meta.url));

/**
 * @param {string} specifier
 * @param {string} file The importing file.
 * @param {string} folder The folder of its plugin.
 * @param {string} api
 * @returns {boolean}
 */
function allowed(specifier, file, folder, api) {
  if (specifier.startsWith('node:')) return true;
  if (/^\.\.?(\/|$)/.test(specifier)) {
    const target = resolve(dirname(file), specifier);
    return target === api || target.startsWith(folder + sep);
  }
  // `coffer` names this package: only its plugin entry is api.js.
  if (specifier === 'coffer' || specifier.startsWith('coffer/')) return specifier === 'coffer/plugin';
  // Not a package: a builtin without `node:`, a subpath import, a path or a URL.
  return !isBuiltin(specifier) && !/^(#|\/|[a-z]+:)/i.test(specifier);
}

/**
 * What a module imports, from its syntax tree: `import`, `export ... from`,
 * `import()` and `require()`. Comments, so JSDoc types, are not read.
 *
 * @param {string} file
 * @param {string} source
 * @returns {{ specifier: string, literal: boolean }[]} A specifier that is not
 *   a string literal is given as its source text.
 */
function importsOf(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  /** @type {{ specifier: string, literal: boolean }[]} */
  const found = [];
  /** @param {ts.Node | undefined} node */
  const add = (node) => {
    if (!node) return;
    const literal = ts.isStringLiteralLike(node);
    found.push({ specifier: literal ? node.text : node.getText(tree), literal });
  };
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) add(node.moduleSpecifier);
    else if (ts.isImportEqualsDeclaration(node) && ts.isExternalModuleReference(node.moduleReference)) add(node.moduleReference.expression);
    else if (ts.isCallExpression(node)) {
      const callee = node.expression;
      if (callee.kind === ts.SyntaxKind.ImportKeyword || (ts.isIdentifier(callee) && callee.text === 'require')) add(node.arguments[0]);
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

/**
 * The imports that cross the boundary, in every plugin folder of `pluginsDir`.
 *
 * @param {string} pluginsDir
 * @returns {Promise<string[]>} `{file}: {specifier}`, sorted. A specifier that
 *   is not a string literal cannot be checked, so it is always one of them.
 */
async function forbiddenImports(pluginsDir) {
  const root = resolve(pluginsDir);
  const api = join(root, 'api.js');
  const found = [];
  for (const plugin of await readdir(root, { withFileTypes: true })) {
    if (!plugin.isDirectory()) continue;
    const folder = join(root, plugin.name);
    for (const entry of await readdir(folder, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile() || !/\.[cm]?[jt]s$/.test(entry.name)) continue;
      const file = join(entry.parentPath, entry.name);
      for (const { specifier, literal } of importsOf(file, await readFile(file, 'utf8'))) {
        if (!literal || !allowed(specifier, file, folder, api)) found.push(`${relative(root, file).split(sep).join('/')}: ${specifier}`);
      }
    }
  }
  return found.sort();
}

/**
 * The ways in which the code of a module names the blogs: an import of a module
 * of the plugin, and a member or binding `blogs` of any object, so also one of
 * an aliased or destructured site.
 *
 * @param {string} file
 * @param {string} source
 * @returns {string[]}
 */
function namesOfBlogs(file, source) {
  const found = importsOf(file, source)
    .filter(({ specifier, literal }) => !literal || specifier.includes('plugins/blogs'))
    .map(({ specifier }) => specifier);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  /** @param {ts.Node | undefined} node */
  const isBlogs = (node) => node !== undefined && (ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && node.text === 'blogs';
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (
      (ts.isPropertyAccessExpression(node) && isBlogs(node.name)) ||
      (ts.isElementAccessExpression(node) && isBlogs(node.argumentExpression)) ||
      (ts.isBindingElement(node) && isBlogs(node.propertyName ?? node.name)) ||
      // A list of names that holds it, such as the plugins to run.
      (ts.isArrayLiteralExpression(node) && node.elements.some(isBlogs))
    ) {
      found.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  // JSDoc types too: a type of a blog module ties the build to it.
  if (/plugins\/blogs|site\??\.blogs/.test(source)) found.push('plugins/blogs or site.blogs in the text');
  return found;
}

describe('the build', () => {
  it('names no blog module and no site.blogs', async () => {
    const file = fileURLToPath(new URL('../src/build.js', import.meta.url));
    assert.deepEqual(namesOfBlogs(file, await readFile(file, 'utf8')), []);
  });

  it('is checked for each way to name them', () => {
    for (const source of [
      "import { postUrl } from './plugins/blogs/urls.js';",
      "const later = await import('./plugins/blogs/posts.js');",
      '/** @typedef {import("./plugins/blogs/posts.js").Post} Post */',
      'site.blogs.length;',
      'const { blogs: _blogs, ...settings } = site;',
      'const { blogs } = site;',
      "const s = site; s['blogs'];",
      "run(['blogs']);",
    ]) {
      assert.notDeepEqual(namesOfBlogs('build.js', source), [], source);
    }
    assert.deepEqual(namesOfBlogs('build.js', "import { x } from './core/x.js';\n// The blogs report it.\nsite.projects;\n"), []);
  });
});

/**
 * The ways in which the code of a module names the home page: an import of its
 * module, its file, its template and its error, and the plugin by its name.
 *
 * @param {string} file
 * @param {string} source
 * @returns {string[]}
 */
function namesOfHome(file, source) {
  const found = importsOf(file, source)
    .filter(({ specifier, literal }) => !literal || /plugins\/home|content\/home/.test(specifier))
    .map(({ specifier }) => specifier);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  /** @param {ts.Node | undefined} node */
  const isHome = (node) => node !== undefined && ts.isStringLiteralLike(node) && node.text === 'home';
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (
      // A name in a list or a call: `run(['home'])`, `disabled('home')`.
      (ts.isArrayLiteralExpression(node) && node.elements.some(isHome)) ||
      (ts.isCallExpression(node) && node.arguments.some(isHome)) ||
      (ts.isElementAccessExpression(node) && isHome(node.argumentExpression))
    ) {
      found.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  const text = source.match(/\b(?:loadHome|HomeError|HOME_FILE_NAME|DEFAULT_LATEST_POSTS|home\.md|home\.njk|home-page)\b|plugins\/home|content\/home/g);
  return [...found, ...(text ?? [])];
}

describe('the build, and the home page', () => {
  it('has no home code and names no home module', async () => {
    const file = fileURLToPath(new URL('../src/build.js', import.meta.url));
    assert.deepEqual(namesOfHome(file, await readFile(file, 'utf8')), []);
  });

  it('is checked for each way to name it', () => {
    for (const source of [
      "import { loadHome } from './plugins/home/home.js';",
      "import { x } from './content/home.js';",
      "const later = await import('./plugins/home/index.js');",
      '/** @typedef {import("./plugins/home/home.js").Home} Home */',
      "run(['home']);",
      "disabled('home');",
      "site['home'];",
      'new HomeError([]);',
      "templates.render('home.njk', {});",
      "// reads home.md",
    ]) {
      assert.notDeepEqual(namesOfHome('build.js', source), [], source);
    }
    assert.deepEqual(namesOfHome('build.js', "import { x } from './core/x.js';\n// The page of the plugin that claims the address.\nsite.projects;\nNAV_RANK.home;\n"), []);
  });
});

/**
 * What `build.js` must not say about the CV: its modules, its words and its name in a list.
 *
 * @param {string} file
 * @param {string} source
 * @returns {string[]}
 */
function namesOfCv(file, source) {
  const found = importsOf(file, source)
    .filter(({ specifier, literal }) => !literal || /plugins\/cv|content\/cv|\.\/cv\//.test(specifier))
    .map(({ specifier }) => specifier);
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  /** @param {ts.Node | undefined} node */
  const isCv = (node) => node !== undefined && ts.isStringLiteralLike(node) && node.text === 'cv';
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (
      (ts.isArrayLiteralExpression(node) && node.elements.some(isCv)) ||
      (ts.isCallExpression(node) && node.arguments.some(isCv)) ||
      (ts.isElementAccessExpression(node) && isCv(node.argumentExpression))
    ) {
      found.push(node.getText(tree));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  const text = source.match(/\b(?:loadCv|CvError|CV_SECTIONS|CV_FILE_NAME|renderCvDocx|printPdf|personJsonLd|cvFileStem|formatCvDate|formatLocation|formatPeriod|cv\.yaml|cv\.njk|cv-page|cvUrl)\b|plugins\/cv|content\/cv/g);
  return [...found, ...(text ?? [])];
}

describe('the build, and the CV', () => {
  it('has no CV code and names no CV module', async () => {
    const file = fileURLToPath(new URL('../src/build.js', import.meta.url));
    assert.deepEqual(namesOfCv(file, await readFile(file, 'utf8')), []);
  });

  it('is checked for each way to name it', () => {
    for (const source of [
      "import { loadCv } from './plugins/cv/cv.js';",
      "import { x } from './content/cv.js';",
      "import { printPdf } from './cv/pdf.js';",
      "const later = await import('./plugins/cv/index.js');",
      "run(['cv']);",
      "disabled('cv');",
      "site['cv'];",
      'new CvError([]);',
      "templates.render('cv.njk', {});",
      'const cvUrl = null;',
      '// reads cv.yaml',
    ]) {
      assert.notDeepEqual(namesOfCv('build.js', source), [], source);
    }
    assert.deepEqual(namesOfCv('build.js', "import { x } from './core/x.js';\n// The page of the plugin that claims the address.\nplugin.provides.includes('person');\n"), []);
  });
});

/**
 * What `build.js` must not take from a plugin folder: an import or a type of a module inside a folder of
 * `src/plugins/` (the files beside the folders, such as `host.js`, belong to the host).
 *
 * @param {string} file
 * @param {string} source
 * @returns {string[]}
 */
function pluginFolderUses(file, source) {
  const inFolder = /(?:^|\/)plugins\/[^/]+\/[^/]/;
  const found = importsOf(file, source)
    .filter(({ specifier, literal }) => !literal || inFolder.test(specifier))
    .map(({ specifier }) => specifier);
  // JSDoc types too: a type of a plugin module ties the build to it.
  const typed = source.match(/plugins\/[a-z][a-z0-9-]*\/[^'"\s)]*/g) ?? [];
  return [...found, ...typed];
}

describe('the build, and the folders of the plugins', () => {
  it('imports no plugin folder, and names none in a type', async () => {
    const file = fileURLToPath(new URL('../src/build.js', import.meta.url));
    assert.deepEqual(pluginFolderUses(file, await readFile(file, 'utf8')), []);
  });

  it('is checked for each way to use one', () => {
    for (const source of [
      "import { x } from './plugins/projects/projects.js';",
      "export { x } from './plugins/blogs/index.js';",
      "const later = await import('./plugins/cv/index.js');",
      "const name = './plugins/home/' + file; await import(name);",
      '/** @typedef {import("./plugins/projects/prepare.js").PreparedProject} PreparedProject */',
    ]) {
      assert.notDeepEqual(pluginFolderUses('build.js', source), [], source);
    }
    assert.deepEqual(
      pluginFolderUses('build.js', "import { createHost } from './plugins/host.js';\nimport { x } from './core/x.js';\n// The plugins of the site, such as blogs.\n"),
      [],
    );
  });
});

/**
 * The ways in which a module of the core names a plugin: an import or a type of a plugin folder, and the name of a
 * built-in plugin as a text, a member or a binding.
 *
 * @param {string} file
 * @param {string} source
 * @returns {string[]}
 */
function namesOfPlugins(file, source) {
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = pluginFolderUses(file, source);
  /** @param {ts.Node} node */
  const visit = (node) => {
    if ((ts.isIdentifier(node) || ts.isStringLiteralLike(node)) && /^(?:blogs|projects|home|cv|collections|catalogs)$/.test(node.text)) {
      found.push(node.parent.getText(tree));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('the commands, the dev server and rebuild-needed', () => {
  for (const name of ['cli.js', 'dev.js', 'rebuild-needed.js']) {
    it(`${name} imports no plugin folder and names no plugin`, async () => {
      const file = fileURLToPath(new URL(`../src/${name}`, import.meta.url));
      assert.deepEqual(namesOfPlugins(file, await readFile(file, 'utf8')), []);
    });
  }

  it('is checked for each way to name one', () => {
    for (const source of [
      "import { createPost } from './plugins/blogs/new-post.js';",
      '/** @typedef {import("./plugins/projects/projects.js").Project} Project */',
      'site.blogs.length;',
      "run(['projects']);",
      "const off = disabledNote(sites, 'cv');",
      'const { home } = site;',
    ]) {
      assert.notDeepEqual(namesOfPlugins('cli.js', source), [], source);
    }
    assert.deepEqual(namesOfPlugins('cli.js', "import { x } from './plugins/commands.js';\nconst help = 'The home page of a blog.';\n"), []);
  });
});

/**
 * The words of the content that the editor host must not know.
 *
 * @param {string} text
 * @returns {boolean}
 */
function hasContentWord(text) {
  return text
    // The HTTP method is not a name of content.
    .replace(/\bPOST\b/g, '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .split(/[^A-Za-z]+/)
    .some((word) => /^(?:posts?|blogs?|collections?)$/i.test(word));
}

/**
 * Names of the platform and of a library that hold such a word and mean something else.
 */
const FOREIGN_NAMES = new Set(['postMessage', 'isCollection', 'flowCollectionPadding']);

/**
 * The ways in which a file of the editor names posts, blogs or collections, or
 * uses a plugin folder. In a script, the names, the texts and the imports are
 * read; comments are not code. In any other file, all but the comments is read.
 *
 * @param {string} file
 * @param {string} source
 * @returns {string[]}
 */
function namesOfContent(file, source) {
  const name = file.split(/[/\\]/).at(-1) ?? file;
  const inName = hasContentWord(name) ? [`the file name ${name}`] : [];
  if (!/\.[cm]?[jt]s$/.test(name)) {
    const code = source.replace(/\/\*[\s\S]*?\*\/|<!--[\s\S]*?-->/g, '');
    return [...inName, ...code.split('\n').filter(hasContentWord).map((line) => line.trim())];
  }
  const tree = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [...inName, ...pluginFolderUses(file, source)];
  /** @param {ts.Node} node */
  const visit = (node) => {
    if (ts.isIdentifier(node) || ts.isPrivateIdentifier(node) || ts.isStringLiteralLike(node) || ts.isTemplateLiteralToken(node) || ts.isRegularExpressionLiteral(node)) {
      if (!FOREIGN_NAMES.has(node.text) && hasContentWord(node.text)) found.push(node.text.trim());
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found;
}

describe('the editor host', () => {
  it('names no posts, blogs or collections, and uses no plugin folder', async () => {
    const root = fileURLToPath(new URL('../src/editor/', import.meta.url));
    const found = [];
    for (const entry of await readdir(root, { recursive: true, withFileTypes: true })) {
      if (!entry.isFile()) continue;
      const file = join(entry.parentPath, entry.name);
      const shown = relative(root, file).split(sep).join('/');
      for (const use of namesOfContent(file, await readFile(file, 'utf8'))) found.push(`${shown}: ${use}`);
    }
    assert.deepEqual(found, []);
  });

  it('is checked for each way to name them', () => {
    for (const [file, source] of /** @type {[string, string][]} */ ([
      ['a.js', "import { x } from '../plugins/blogs/editor/posts.js';"],
      ['a.js', "const later = await import('../plugins/cv/index.js');"],
      ['a.js', '/** @typedef {import("../plugins/home/home.js").Home} Home */'],
      ['a.js', 'const isPost = 1;'],
      ['a.js', "const a = 'The post is gone.';"],
      ['a.js', 'const a = `New ${x} post`;'],
      ['a.js', "const a = plugin === 'blogs';"],
      ['a.js', 'site.blogs.length;'],
      ['a.js', 'const a = /collections/;'],
      ['post-list.js', ''],
      ['a.css', '.post-title { font-weight: 600; }'],
      ['a.html', '<h1>Posts</h1>'],
    ])) {
      assert.notDeepEqual(namesOfContent(file, source), [], source || file);
    }
    assert.deepEqual(
      namesOfContent('a.js', "// A post of a blog.\nfetch(url, { method: 'POST' });\nframe.postMessage(1);\nconst postpone = 'postal';\n"),
      [],
    );
    assert.deepEqual(namesOfContent('a.css', '/* The post list. */\n.row { margin: 0; }\n'), []);
  });
});

describe('the plugin boundary', () => {
  /** @type {string[]} */
  const temporary = [];
  after(() => Promise.all(temporary.map((dir) => rm(dir, { recursive: true, force: true }))));

  /** @param {Record<string, string>} files */
  const sample = async (files) => {
    const root = await mkdtemp(join(tmpdir(), 'coffer-boundary-'));
    temporary.push(root);
    for (const [name, source] of Object.entries(files)) {
      await mkdir(dirname(join(root, name)), { recursive: true });
      await writeFile(join(root, name), source);
    }
    return root;
  };

  it('holds for every built-in plugin', async () => {
    assert.ok(existsSync(join(PLUGINS_DIR, 'api.js')));
    assert.deepEqual(await forbiddenImports(PLUGINS_DIR), []);
  });

  it('allows the API, the own folder, node: modules and npm packages', async () => {
    const root = await sample({
      'books/index.js': [
        "import { definePlugin } from '../api.js';",
        "import { pages } from './pages.js';",
        "import { readFile } from 'node:fs/promises';",
        "import { parse } from 'yaml';",
        "import { unified } from '@scope/package/sub';",
        "import 'coffer/plugin';",
        "/** @typedef {import('../../build.js').Site} Site */",
        "// import '../../config.js';",
      ].join('\n'),
      'books/editor/kind.js': "import { definePlugin } from '../../api.js';\nimport { books } from '../index.js';\n",
      // A file beside the folders belongs to the host, not to a plugin.
      'host.js': "import { build } from '../build.js';\n",
    });
    assert.deepEqual(await forbiddenImports(root), []);
  });

  it('fails on each forbidden import', async () => {
    const root = await sample({
      'books/index.js': [
        "import { build } from '../../build.js';",
        "import '../host.js';",
        "export { other } from '../shelf/index.js';",
        "export * from '../books-extra/index.js';",
        "const later = await import('../../config.js');",
        "import { run } from 'coffer';",
        "import { readFile } from 'fs';",
        "import '#core';",
        "export * as other from '../shelf/other.js';",
        'const named = await import(name);',
        "const joined = require('../' + name);",
      ].join('\n'),
      'books/editor/kind.js': "import { escape } from '../../../editor/guard.js';\n",
    });
    assert.deepEqual(await forbiddenImports(root), [
      'books/editor/kind.js: ../../../editor/guard.js',
      'books/index.js: #core',
      "books/index.js: '../' + name",
      'books/index.js: ../../build.js',
      'books/index.js: ../../config.js',
      'books/index.js: ../books-extra/index.js',
      'books/index.js: ../host.js',
      'books/index.js: ../shelf/index.js',
      'books/index.js: ../shelf/other.js',
      'books/index.js: coffer',
      'books/index.js: fs',
      'books/index.js: name',
    ]);
  });
});
