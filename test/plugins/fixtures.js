/**
 * The fixture sites of the same-output test (`specs/plugins.md` section 15.1).
 * With the example site, they cover the features that the build tests use.
 *
 * Every byte that reaches the output comes from here, from the example site or
 * from a committed fixture. No picture is encoded here by sharp, so that the
 * originals, and the names made from them, are the same on every platform.
 */

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { apngBytes, gifBytes, mp4Bytes, pngBytes, webmBytes } from '../helpers/media.js';

const root = fileURLToPath(new URL('../..', import.meta.url));

/** @param {string} path A committed file, from the root of the repository. */
const committed = (path) => readFileSync(join(root, ...path.split('/')));

const RIDGE = committed('example/content/journal/photos/ridge.jpg');
const GAUGE = committed('example/content/journal/first-dovetail/marking-gauge.jpg');
const JOINT = committed('example/content/journal/first-dovetail/dovetail-joint.jpg');
const HEIC = committed('test/fixtures/sideways.heic');
const DOKKA_PAGES = committed('test/fixtures/dokka/pages.json');
const FONT = committed('theme/fonts/Inter-Regular.ttf');

/**
 * A square or rectangle of one colour with a darker diagonal.
 *
 * @param {number} width
 * @param {number} height
 * @param {number[]} colour Red, green and blue.
 */
function pixels(width, height, [red, green, blue]) {
  const data = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const shade = x === y ? 0.5 : 1;
      data.set([red * shade, green * shade, blue * shade, 255], (y * width + x) * 4);
    }
  }
  return data;
}

/** @param {number} width @param {number} [height] */
const png = (width, height = width) => pngBytes(pixels(width, height, [106, 140, 175]), width, height);

/** @param {number} plays 0 for ever. */
const animation = (plays) => ({
  width: 64,
  height: 48,
  frames: [pixels(64, 48, [200, 40, 40]), pixels(64, 48, [40, 200, 40]), pixels(64, 48, [40, 40, 200])],
  delays: [100, 150, 200],
  plays,
});

const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 120 60"><rect width="120" height="60" fill="#c33"/></svg>\n';

const GPX = `<?xml version="1.0" encoding="UTF-8"?>
<gpx version="1.1" creator="fixture" xmlns="http://www.topografix.com/GPX/1/1">
  <trk><name>Loop</name><trkseg>
    <trkpt lat="47.0000" lon="11.0000"><ele>1200</ele></trkpt>
    <trkpt lat="47.0050" lon="11.0040"><ele>1280</ele></trkpt>
    <trkpt lat="47.0100" lon="11.0010"><ele>1350</ele></trkpt>
    <trkpt lat="47.0060" lon="10.9950"><ele>1260</ele></trkpt>
    <trkpt lat="47.0000" lon="11.0000"><ele>1200</ele></trkpt>
  </trkseg></trk>
</gpx>
`;

/**
 * @param {string} title
 * @param {string} date
 * @param {string[]} [fields] More lines of front matter.
 * @param {string} [body]
 */
function post(title, date, fields = [], body = `The text of "${title}".\n`) {
  return ['---', `title: ${title}`, `date: ${date}`, ...fields, '---', '', body].join('\n');
}

const RICH = `Words about the walk, with a "quote" - and a dash.

## A table and a list

| Wood | Weight |
| ---- | -----: |
| Oak  |    720 |

- [x] done
- [ ] open

A note[^1] and <span class="raw">raw HTML</span>. <!-- a comment -->

[^1]: The note.

\`\`\`js
export const answer = 42;
\`\`\`

## Pictures

![A dark ridge.](photos/ridge.jpg "A caption")

![Sideways.](photos/sideways.heic)

![A turning block.](photos/turning.png)

![A block that stops.](photos/stops.gif)

:::carousel[Two photos]
![The gauge.](photos/gauge.jpg "First")
![The joint.](photos/joint.jpg)
:::

## Videos

:::video[A local clip]{src="photos/clip.mp4" id="clip"}
- 0:01 Start
- 0:05 End
:::

See :t[0:03]{video="clip"} again.

::video[A loop]{src="photos/clip.webm" loop}

https://youtu.be/aBcD3fGh1_-

::video[Vimeo]{src="https://vimeo.com/123456" start="1:00"}

::video[Own host]{src="https://tube.example/v/abcd1234" load="click"}

::video[PeerTube]{src="https://video.example.org/w/9c9de5e8-0a1e-484a-b099-e80766180a6d"}

## The map

::map

## One more heading

A [link to the top](#top) and [another post](/first-note/).
`;

/** @returns {Record<string, string | Buffer>} A blog at the root, more blogs, and every feature of a post. */
function blogs() {
  return {
    'coffer.yaml': `sites:
  - id: field
    baseUrl: https://field.example
    lang: en
    timezone: Europe/Berlin
    title: Field notes
    description: Notes from the field.
    author: { name: Ada Field, email: ada@field.example, url: "https://ada.example" }
    feeds: { limit: 3 }
    theme: theme
    contentLicense: CC0
    links:
      - { label: Mail, url: "mailto:ada@field.example" }
    analytics: { provider: cloudflare, token: 0123456789abcdef0123456789abcdef }
    urls: { tags: labels, series: runs }
    location: { default: coarse, camera: keep }
    images: { widths: [120, 320], viewerMaxEdge: 800, animationToVideoBytes: 1 }
    tracks: { tolerance: 0 }
    video:
      peertubeHosts: [video.example.org]
      rules:
        - pattern: 'https://tube\\.example/v/(?<id>[a-z0-9]+)'
          provider: generic
          name: Tube
          embed: 'https://tube.example/embed/{id}'
          watch: 'https://tube.example/v/{id}'
          thumbnail: 'https://img.tube.example/{id}/cover.jpg'
    typography: { hangLines: true }
    blogs:
      - { id: notes, dir: content/notes, prefix: "", title: Notes, shareSummary: true, shareHashtags: true }
      - { id: long, dir: content/long, prefix: long, title: Long reads, index: { type: full, pageSize: 2 } }
      - { id: zametki, dir: content/zametki, prefix: ru, title: Заметки, lang: ru, shareSummary: true }
`,
    'theme/theme.yaml': 'accent: "#c9a0ff"\ncard:\n  background: "#101014"\n',
    'theme/assets/extra.css': 'body { color: black; }\n',
    'content/home.md': '---\ntitle: Not written\n---\n\nThe blog at the root wins.\n',
    'content/notes/first-note.md': post('First note', '2025-01-10', ['tags: [trips/hills, tools]', 'aliases: [old-note, older-note]', 'summary: The first one.']),
    'content/notes/walk/index.md': post('A walk', '2025-02-11 08:30', ['tags: [trips/hills]', 'tracks: [{ file: loop.gpx, title: Loop }]', 'series: hills', 'location: keep'], RICH),
    'content/notes/walk/loop.gpx': GPX,
    'content/notes/walk/photos/ridge.jpg': RIDGE,
    'content/notes/walk/photos/gauge.jpg': GAUGE,
    'content/notes/walk/photos/joint.jpg': JOINT,
    'content/notes/walk/photos/sideways.heic': HEIC,
    'content/notes/walk/photos/turning.png': apngBytes(animation(0)),
    'content/notes/walk/photos/stops.gif': gifBytes(animation(3)),
    'content/notes/walk/photos/clip.mp4': mp4Bytes('clip'),
    'content/notes/walk/photos/clip.webm': webmBytes('loop'),
    'content/notes/covered/index.md': post('Covered', '2025-03-01', ['cover: cover.jpg', 'series: hills', 'seriesPosition: 1', 'tags: [tools]']),
    'content/notes/covered/cover.jpg': JOINT,
    'content/notes/draft.md': post('A draft', '2025-03-02', ['draft: true', 'tags: [tools]']),
    'content/notes/later.md': post('Later', '2099-01-01'),
    'content/notes/tags.yaml': 'trips/hills: { name: Hills, description: Walking days., location: keep }\ntools: { name: Tools }\n',
    'content/notes/series.yaml': 'hills: { name: In the hills, description: Two parts. }\n',
    'content/long/one.md': post('One', '2025-04-01', ['series: many', 'tags: [big]', 'lang: de'], '## Teil\n\n"Ein Text."\n\n![The gauge.](gauge.jpg)\n'),
    'content/long/two.md': post('Two', '2025-04-02', ['series: many', 'tags: [big]']),
    'content/long/three.md': post('Three', '2025-04-03', ['series: many', 'tags: [big]', 'index: summary', 'summary: Short.']),
    'content/long/four.md': post('Four', '2025-04-04', ['tags: [big]']),
    'content/long/five.md': post('Five', '2025-04-05', ['tags: [big]']),
    'content/long/gauge.jpg': GAUGE,
    'content/zametki/rubanok.md': post('Заметки о рубанке', '2025-01-05', ['tags: [инструменты]', 'summary: Как я точу нож.'], '## Нож\n\n"Не спеши" - говорил А. И. Громов, т. е. дед.\n'),
  };
}

const TOOL_REFERENCE = `
const { writeFileSync } = require('node:fs');
writeFileSync(process.argv[2], JSON.stringify({ sections: [{ title: 'Commands', items: [
  { name: 'turn', kind: 'command', signature: 'lathe turn <file>', description: 'Turns a file.', anchor: 'cmd-turn' },
  { name: 'polish', kind: 'command', signature: 'lathe polish', undocumented: true },
] }] }));
`;

const HTML_REFERENCE = `
const { mkdirSync, readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const out = process.argv[2];
mkdirSync(join(out, 'scripts'), { recursive: true });
writeFileSync(join(out, 'index.html'), '<!doctype html>\\n<html><head><title>API</title></head><body><h1>API</h1></body></html>\\n');
writeFileSync(join(out, 'scripts', 'pages.json'), readFileSync('pages.json'));
`;

/** @returns {Record<string, string | Buffer>} A site below a base path: projects of both kinds, a CV and a theme. */
function projects() {
  return {
    'coffer.yaml': `sites:
  - id: shop
    baseUrl: https://shop.example/base
    title: The shop
    description: Things for sale.
    theme: theme
    icon: assets/brand/icon.png
    logo: assets/brand/logo.png
    favicon: assets/brand/favicon.png
    appleTouchIcon: assets/brand/touch.png
    images: { widths: [120, 320] }
    urls: { projects: work, docs: manual, cv: about/cv }
    deploy: { strategy: cloudflare-pages, project: shop }
    links:
      - { label: Elsewhere, url: "https://elsewhere.example" }
    blogs:
      - { id: devlog, dir: content/devlog, prefix: log, title: Devlog }
    projects: { dir: content/projects, latestPosts: 2 }
`,
    'theme/assets/brand/icon.png': png(192),
    'theme/assets/brand/logo.png': png(160, 60),
    'theme/assets/brand/favicon.png': png(32),
    'theme/assets/brand/touch.png': png(180),
    'theme/templates/project.njk': '{% extends "coffer:project.njk" %}\n{% block project_footer %}<p id="themed">Themed</p>{{ super() }}{% endblock %}\n',
    'theme/i18n/en.yaml': 'nav:\n  projects: Workbench\n',
    'content/home.md': '---\ntitle: The shop\nlatestPosts: 2\nsecondaryLinks:\n  - { label: Sketches, url: "/log/" }\n---\n\nWe make [a lathe](project:lathe).\n',
    'content/cv.yaml': `downloads: [docx]
basics:
  name: Ada Field
  label: Maker
  image: portrait.jpg
  email: ada@field.example
  phone: "+49 30 1234567"
  url: https://ada.example
  summary: |
    I make **small things**. See [the work](#experience).
  availability: Open to work
  location: { city: Bremen, region: Bremen, countryCode: DE }
  profiles:
    - { network: GitHub, url: "https://github.example/ada", username: ada }
work:
  - { name: Shop, position: Owner, startDate: 2020-01, location: Bremen, url: "https://shop.example", description: A shop., summary: Work., highlights: ["Built *boxes*."], keywords: [wood] }
  - { name: Mill, position: Hand, startDate: "2015", endDate: 2019-12-31 }
projects:
  - { name: Lathe, url: /work/lathe/, type: tool, roles: [Author], startDate: 2024-01, description: A lathe., highlights: [Turns.], keywords: [cli] }
education:
  - { institution: School, area: Joinery, studyType: Diploma, url: "https://school.example", startDate: 2010, endDate: 2014 }
skills:
  - { name: Wood, keywords: [Dovetails, Veneer] }
languages:
  - { language: German, fluency: Native }
certificates:
  - { name: Safety, issuer: Guild, date: 2019-05, url: "https://guild.example" }
`,
    'content/portrait.jpg': GAUGE,
    'content/devlog/first.md': post('First log', '2025-01-01', ['tags: [work/lathe]']),
    'content/devlog/second.md': post('Second log', '2025-02-01', ['projects: [lathe, tumble]', 'summary: Both.']),
    'content/devlog/third.md': post('Third log', '2025-03-01', ['tags: [work/lathe/release]'], 'See [the game](project:tumble#press-kit).\n'),

    'content/projects/lathe/project.yaml': `name: Lathe
pitch: Turns wood.
kind: tool
status: maintained
featured: true
order: 1
card: card.png
cardAlt: A lathe.
tag: work/lathe
license: MIT
repo: https://github.example/ada/lathe
docs:
  source: { path: ../../../lathe }
  github: ada/lathe
  guides:
    - { dir: docs, order: [usage.md] }
  reference:
    command: [node, scripts/reference.js, "{out}/reference.json"]
    format: json
    output: "{out}/reference.json"
    title: Lathe reference
`,
    'content/projects/lathe/index.md': 'The page of the lathe.\n\n## Quick start\n\n::readme{section="Quick start"}\n\n![The joint.](joint.jpg)\n',
    'content/projects/lathe/card.png': png(320, 200),
    'content/projects/lathe/joint.jpg': JOINT,
    'lathe/README.md': '# Lathe\n\n## Quick start\n\nRun `turn`. Read [usage](docs/usage.md).\n\n## Other\n\nNo.\n',
    'lathe/LICENSE': 'MIT\n',
    'lathe/docs/index.md': '# Lathe manual\n\nStart with [usage](usage.md) and the [license](../LICENSE).\n',
    'lathe/docs/usage.md': '# Usage\n\n## Turning\n\nUse [turn](ref:turn) or `polish`.\n\n![A picture.](ridge.jpg)\n',
    'lathe/docs/ridge.jpg': RIDGE,
    'lathe/scripts/reference.js': TOOL_REFERENCE,

    'content/projects/library/project.yaml': `name: Library
pitch: A library.
kind: tool
status: idea
order: 3
card: card.png
repo: https://github.example/ada/library
docs:
  source: { path: ../../../library }
  github: ada/library
  guides:
    - { dir: docs }
  reference:
    command: [node, scripts/reference.js, "{out}"]
    format: html
    output: "{out}"
    index: dokka
    title: Library API
`,
    'content/projects/library/index.md': 'A library.\n',
    'content/projects/library/card.png': png(160, 100),
    'library/docs/start.md': '# Start\n\nBegin.\n',
    'library/pages.json': DOKKA_PAGES,
    'library/scripts/reference.js': HTML_REFERENCE,

    'content/projects/landed/project.yaml': `name: Landed
pitch: Its page comes from its repository.
kind: tool
status: released
featured: true
order: 2
card: repo:site/brand/card.png
repo: https://github.example/ada/landed
landing: { file: site/landing.md }
brand: { dir: site/brand }
docs:
  source: { path: ../../../landed }
  github: ada/landed
`,
    'landed/site/landing.md': '---\nlayout: landing\n---\n\nThe landing text.\n\n![The logo.](brand/logo.png)\n\n[License](../LICENSE)\n',
    'landed/site/brand/card.png': png(320, 200),
    'landed/site/brand/logo.png': png(128),
    'landed/site/brand/mark.svg': SVG,
    'landed/LICENSE': 'MIT\n',

    'content/projects/tumble/project.yaml': `name: Tumble
pitch: Falling joints.
kind: game
status: in-development
card: card.png
featured: true
order: 4
platforms: [Linux, Web]
price: Free
accent: "#dd6b4d"
displayFont: Own Face
displayFontFile: face.ttf
logo: logo.png
keyArt: art.jpg
keyArtAlt: Blocks.
trailer: trailer.mp4
trailerPoster: art.jpg
features: [Falls., Fits.]
stores: { itch: "https://itch.example/tumble", steam: }
pressKit:
  developer: Ada Field
  releaseStatus: Soon
  shortDescription: A *short* one.
  longDescription: |
    A long one.

    - Point.
  logos:
    - { file: logo.png, alt: The logo. }
    - logo.svg
  screenshots:
    - { file: art.jpg, alt: Blocks. }
    - turning.png
`,
    'content/projects/tumble/index.md': 'A game.\n\n:::carousel[Shots]\n![One.](art.jpg)\n![Two.](logo.png)\n:::\n',
    'content/projects/tumble/card.png': png(320, 200),
    'content/projects/tumble/logo.png': png(200, 100),
    'content/projects/tumble/logo.svg': SVG,
    'content/projects/tumble/art.jpg': RIDGE,
    'content/projects/tumble/turning.png': apngBytes(animation(0)),
    'content/projects/tumble/trailer.mp4': mp4Bytes('trailer'),
    'content/projects/tumble/face.ttf': FONT,

    'content/projects/online/project.yaml': `name: Online
pitch: A trailer elsewhere.
kind: game
status: archived
card: card.png
trailer: https://youtu.be/aBcD3fGh1_-
`,
    'content/projects/online/index.md': 'Another game.\n',
    'content/projects/online/card.png': png(320, 200),
  };
}

/** @returns {Record<string, string | Buffer>} Projects without blogs: a home page and a tool with its documentation. */
function bench() {
  return {
    'coffer.yaml': `sites:
  - id: bench
    baseUrl: https://bench.example
    title: The bench
    projects: { dir: content/projects }
`,
    'content/home.md': '---\ntitle: The bench\n---\n\nSee [the jig](project:jig).\n',
    'content/projects/jig/project.yaml': `name: Jig
pitch: Holds work.
kind: tool
status: released
featured: true
card: card.png
repo: https://github.example/ada/jig
docs:
  source: { path: ../../../jig }
  github: ada/jig
  guides:
    - { dir: docs }
  reference:
    command: [node, scripts/reference.js, "{out}/reference.json"]
    format: json
    output: "{out}/reference.json"
    title: Jig reference
`,
    'content/projects/jig/index.md': 'The jig.\n\n::readme{section="Use"}\n',
    'content/projects/jig/card.png': png(320, 200),
    'jig/README.md': '# Jig\n\n## Use\n\nClamp it. Read [the guide](docs/clamping.md).\n',
    'jig/docs/clamping.md': '# Clamping\n\nUse [turn](ref:turn).\n',
    'jig/scripts/reference.js': TOOL_REFERENCE,
  };
}

/** @returns {Record<string, string | Buffer>} A home page in another language, without blogs. */
function plain() {
  return {
    'coffer.yaml': `sites:
  - id: plain
    baseUrl: https://plain.example/a/b
    lang: de
    title: Schlicht
    theme: theme
    analytics: { provider: custom, html: "<script data-own></script>" }
`,
    'theme/i18n/de.yaml': 'nav:\n  home: Start\n',
    'content/home.md': '---\ntitle: Schlicht\n---\n\n"Nur" eine Seite - ohne Blog.\n\n![Der Grat.](ridge.jpg)\n\n::video[Film]{src="film.mp4"}\n',
    'content/ridge.jpg': RIDGE,
    'content/film.mp4': mp4Bytes('film'),
  };
}

/**
 * Writes the fixture sites, each into its own folder of `directory`.
 *
 * @param {string} directory An empty folder.
 * @returns {{ id: string, configPath: string, drafts?: boolean }[]} The builds to make.
 */
export function writeFixtures(directory) {
  /** @type {[string, Record<string, string | Buffer>][]} */
  const sites = [['blogs', blogs()], ['projects', projects()], ['bench', bench()], ['plain', plain()]];
  for (const [name, files] of sites) {
    for (const [path, content] of Object.entries(files)) {
      const target = join(directory, name, ...path.split('/'));
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, content);
    }
  }
  const example = join(root, 'example', 'coffer.yaml');
  const config = (/** @type {string} */ name) => join(directory, name, 'coffer.yaml');
  return [
    { id: 'example', configPath: example },
    { id: 'example-drafts', configPath: example, drafts: true },
    { id: 'blogs', configPath: config('blogs') },
    { id: 'blogs-drafts', configPath: config('blogs'), drafts: true },
    { id: 'projects', configPath: config('projects') },
    { id: 'bench', configPath: config('bench') },
    { id: 'plain', configPath: config('plain') },
  ];
}
