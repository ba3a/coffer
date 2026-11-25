import { test } from 'node:test';
import assert from 'node:assert/strict';

import { EditorSelection } from '@codemirror/state';
import { createSourceState } from '../src/editor/assets/source.js';
import { scanSource } from '../src/editor/assets/directives.js';
import { scanComments, toggleComment } from '../src/editor/assets/comments.js';
import { configJson, editorConfig, findEngineFile, knownDirectiveNames } from '../src/editor/page-config.js';
import { isBareVideoAddress, loneAddressText } from '../src/video/urls.js';
import { renderMarkdown } from '../src/markdown/render.js';

const config = editorConfig({});
const options = {
  known: config.directives,
  isVideoAddress: (/** @type {string} */ text) => isBareVideoAddress(text, config.videoRules),
};
const scan = (/** @type {string} */ text) => scanSource(text, options);
const names = (/** @type {string} */ text) => scan(text).directives.map((d) => [text.slice(d.from, d.to), d.known]);

test('known names come from the engine', () => {
  assert.deepEqual(
    [...knownDirectiveNames()].sort(),
    ['carousel', 'map', 'readme', 't', 'verbatim', 'video'],
  );
});

/** One valid-enough use of each directive: the engine may reject its attributes, but not its name. */
const NL = String.fromCharCode(10);
const SAMPLES = {
  carousel: [':::carousel', '![a](x.jpg)', ':::', ''].join(NL),
  video: '::video{src="a.mp4"}' + NL,
  map: '::map{tracks="a.gpx"}' + NL,
  readme: '::readme' + NL,
  t: ':t[1:00]' + NL,
  verbatim: ':verbatim[x]' + NL,
};

test('every known directive is accepted by the engine and an unknown one is not', async () => {
  const known = knownDirectiveNames();
  assert.deepEqual([...known].sort(), Object.keys(SAMPLES).sort());
  const typography = { enabled: false, locale: 'en', dashStyle: /** @type {'locale'} */ ('locale') };
  for (const name of known) {
    const message = await renderMarkdown(SAMPLES[/** @type {keyof typeof SAMPLES} */ (name)], { typography }).then(
      () => '',
      (/** @type {Error} */ error) => error.message,
    );
    assert.ok(!/unknown directive/.test(message), `${name}: ${message}`);
  }
  await assert.rejects(renderMarkdown('::bogus' + NL, { typography }), /unknown directive "bogus"/);
});

test('known directives are marked known, unknown ones are not', () => {
  const text = [
    ':::carousel[Bench]',
    '::video{src="a.mp4"}',
    '::map{src="a.gpx"}',
    ':::verbatim',
    'See :t[2:40] and :verbatim[x] and :bogus[y].',
    '::nope',
  ].join('\n');
  assert.deepEqual(names(text), [
    [':::carousel', true],
    ['::video', true],
    ['::map', true],
    [':::verbatim', true],
    [':t', true],
    [':verbatim', true],
    [':bogus', false],
    ['::nope', false],
  ]);
});

test('plain colons are not directives', () => {
  const text = 'At 10:30 note:this and https://example.org/a:b but \\:t and `:code` and x ::map';
  assert.deepEqual(names(text), []);
});

test('fenced code and comments hold no directives', () => {
  const text = '```\n:::carousel\n```\n<!-- :t[1] -->\n:t[2]';
  assert.deepEqual(names(text), [[':t', true]]);
});

test('comments follow the build rules', () => {
  const text = 'a <!-- x\ny --> b <!--> c <!---> d `<!-- in code -->` e\n```\n<!-- fenced -->\n```\n<!-- open';
  const { comments } = scanComments(text);
  assert.deepEqual(
    comments.map((c) => text.slice(c.from, c.to)),
    ['<!-- x\ny -->', '<!-->', '<!--->'],
  );
});

test('a paragraph that is only a video address gets a mark', () => {
  const text = [
    'Intro',
    '',
    'https://youtu.be/dQw4w9WgXcQ',
    '',
    '<https://www.youtube.com/watch?v=dQw4w9WgXcQ>',
    '',
    'https://example.org/page',
    '',
    'text https://youtu.be/dQw4w9WgXcQ',
    '',
    '```',
    'https://youtu.be/dQw4w9WgXcQ',
    '```',
  ].join('\n');
  const marked = scan(text).videos.map((at) => text.slice(at, text.indexOf('\n', at)));
  assert.deepEqual(marked, ['https://youtu.be/dQw4w9WgXcQ', '<https://www.youtube.com/watch?v=dQw4w9WgXcQ>']);
});

test('the build and the editor share the address test', () => {
  assert.equal(loneAddressText(' <https://a.org/x> \n'), 'https://a.org/x');
  assert.equal(loneAddressText('https://a.org/x y'), null);
  assert.equal(loneAddressText('see https://a.org/x'), null);
});

/** A minimal view over a state: enough to run commands. */
function fakeView(/** @type {string} */ doc, /** @type {import('@codemirror/state').SelectionRange[]} */ ranges) {
  const view = {
    state: createSourceState(doc).update({ selection: EditorSelection.create(ranges) }).state,
    dispatch(/** @type {any} */ spec) {
      view.state = view.state.update(spec).state;
    },
  };
  return view;
}

test('Ctrl+/ comments out and uncomments the selected lines', () => {
  const view = fakeView('one\n  two\n\nthree', [EditorSelection.range(2, 9)]);
  toggleComment(view);
  assert.equal(view.state.doc.toString(), '<!-- one -->\n  <!-- two -->\n\nthree');
  toggleComment(view);
  assert.equal(view.state.doc.toString(), 'one\n  two\n\nthree');
});

test('Ctrl+/ leaves a selection alone when a line already holds a comment end', () => {
  const view = fakeView('<!-- a -->\nb', [EditorSelection.range(0, 12)]);
  toggleComment(view);
  assert.equal(view.state.doc.toString(), '<!-- a -->\nb');
});

test('Ctrl+/ does not unwrap a line that holds two comments', () => {
  const text = '<!-- a --> text <!-- b -->';
  const view = fakeView(text, [EditorSelection.range(0, text.length)]);
  toggleComment(view);
  assert.equal(view.state.doc.toString(), text);
  const whole = fakeView(['<!-- a -->', '  <!--b-->'].join(NL), [EditorSelection.range(0, 21)]);
  toggleComment(whole);
  assert.equal(whole.state.doc.toString(), ['a', '  b'].join(NL));
});

test('Ctrl+/ keeps CRLF and leaves a selection that ends at a line start alone', () => {
  const view = fakeView('a\r\nb\r\nc', [EditorSelection.range(0, 3)]);
  toggleComment(view);
  assert.equal(view.state.doc.toString(), '<!-- a -->\r\nb\r\nc');
});

test('the page config is safe in a script tag and the engine files are allowlisted', () => {
  assert.ok(!configJson({ directives: ['</script>'], videoRules: [] }).includes('<'));
  assert.ok(findEngineFile('engine/urls.js')?.endsWith('urls.js'));
  assert.equal(findEngineFile('engine/../../package.json'), undefined);
  assert.equal(findEngineFile('engine/render.js'), undefined);
  assert.equal(findEngineFile('engine/constructor'), undefined);
});
