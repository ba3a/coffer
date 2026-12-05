import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { inflateRawSync } from 'node:zlib';

import { buildSites } from '../src/build.js';
import { checkOutput } from '../src/check/index.js';
import { loadConfig } from '../src/config.js';
import { parseCvSource } from '../src/content/cv.js';
import { findBrowser } from '../src/cv/pdf.js';

const root = mkdtempSync(join(tmpdir(), 'coffer-cv-'));
after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5 }));

const CV = `basics:
  name: Tove Marlowe
  label: "Joiner </script>"
  email: tove@example.org
  summary: I make **boxes**.
  location: { city: Bremen, region: "Germany (UTC+1)", countryCode: DE }
  profiles:
    - { network: GitHub, url: "https://github.example/tove" }
work:
  - name: Marlowe Workshop
    position: Joiner
    startDate: 2021-04
    description: A shop
    keywords: [Chisels]
    highlights: ["Wrote [a tool](/about/), see [below](#projects)."]
  - { name: Hansa, position: Maker, startDate: 2016, endDate: 2021-03 }
skills:
  - { name: Wood, keywords: [Veneer] }
projects:
  - { name: Kerf, type: open source, roles: [Author], keywords: [Sawdust] }
meta: { version: "1.0.0" }
`;

/** @param {{ cv?: string, lang?: string, extra?: string }} [options] */
async function site({ cv = CV, lang = 'en', extra = '' } = {}) {
  const dir = mkdtempSync(join(root, 'site-'));
  mkdirSync(join(dir, 'content'));
  writeFileSync(join(dir, 'coffer.yaml'), `sites:\n  - id: main\n    baseUrl: https://tove.example\n    lang: ${lang}\n    title: Tove\n${extra}`);
  writeFileSync(join(dir, 'content', 'cv.yaml'), cv);
  const config = loadConfig({ configPath: join(dir, 'coffer.yaml') });
  const build = () => buildSites(config, { out: join(dir, 'dist') });
  const read = (/** @type {string} */ file) => readFileSync(join(dir, 'dist', 'main', file));
  return { dir, config, build, read };
}

/** The text of one file of a ZIP archive. @param {Buffer} zip @param {string} name */
function unzip(zip, name) {
  for (let at = zip.indexOf('PK\x01\x02'); at >= 0; at = zip.indexOf('PK\x01\x02', at + 4)) {
    const nameLength = zip.readUInt16LE(at + 28);
    if (zip.toString('utf8', at + 46, at + 46 + nameLength) !== name) continue;
    const local = zip.readUInt32LE(at + 42);
    const start = local + 30 + zip.readUInt16LE(local + 26) + zip.readUInt16LE(local + 28);
    const data = zip.subarray(start, start + zip.readUInt32LE(at + 20));
    return (zip.readUInt16LE(at + 10) === 0 ? data : inflateRawSync(data)).toString('utf8');
  }
  throw new Error(`${name} is not in the archive`);
}

test('a cv.yaml gives a page, a DOCX file, a profile and a Person', async () => {
  const built = await site();
  await built.build();
  const page = built.read('cv/index.html').toString();
  const home = built.read('index.html').toString();
  assert.match(page, /<h3>Joiner, Marlowe Workshop<\/h3>/);
  assert.match(page, /Apr 2021 – Present/);
  assert.match(page, /2016 – Mar 2021/);
  assert.match(page, /Bremen, Germany \(UTC\+1\)</);
  assert.match(page, /href="#projects"/);
  assert.match(page, /id="projects"/);
  for (const word of ['A shop', 'Chisels', 'Author · open source', 'Sawdust']) assert.ok(page.includes(word), word);
  assert.match(page, /href="\/cv\/tove-marlowe-cv\.docx" download/);
  assert.match(home, /<h1 class="profile-name">Tove Marlowe<\/h1>/);
  assert.match(home, /<a href="\/cv\/">CV<\/a>/);
  const json = /<script type="application\/ld\+json">(.*?)<\/script>/s.exec(home)?.[1] ?? '';
  const person = JSON.parse(json);
  assert.equal(person['@type'], 'Person');
  assert.equal(person.jobTitle, 'Joiner </script>');
  assert.equal(person.description, 'I make boxes.');
  assert.deepEqual(person.worksFor, [{ '@type': 'Organization', name: 'Marlowe Workshop' }]);
  assert.match(built.read('sitemap.xml').toString(), /https:\/\/tove\.example\/cv\//);

  const docx = built.read('cv/tove-marlowe-cv.docx');
  const text = unzip(docx, 'word/document.xml');
  assert.match(text, /w:anchor="projects"/);
  for (const word of ['Tove Marlowe', 'Experience', 'Marlowe Workshop', 'boxes', 'Veneer', 'A shop', 'Chisels', 'open source', 'Sawdust']) assert.ok(text.includes(word), word);
  assert.match(unzip(docx, 'word/_rels/document.xml.rels'), /https:\/\/tove\.example\/about\//);
});

test('a typography warning names the field of cv.yaml', async () => {
  const built = await site({ cv: CV.replace('description: A shop', `description: A shop of the makers' "x"`) });
  const result = await built.build();
  assert.match(JSON.stringify(result), /cv\.yaml: work\[0\]\.description: unpaired quote/);
});

test('the words and the address follow the site', async () => {
  const built = await site({ lang: 'ru', extra: '    urls: { cv: resume }\n' });
  await built.build();
  assert.match(built.read('resume/index.html').toString(), /Опыт работы/);
});

test('coffer check fails when a download is missing', async () => {
  const built = await site();
  await built.build();
  rmSync(join(built.dir, 'dist', 'main', 'cv', 'tove-marlowe-cv.docx'));
  const result = await checkOutput(built.config, { out: join(built.dir, 'dist') });
  assert.match(JSON.stringify(result), /CV download .* missing/);
});

test('a mistake in cv.yaml names the file and the field', () => {
  const source = `downloads: [odt]
basics: { nmae: Tove }
work:
  - { name: A, position: B, startDate: April, summary: "1. one", highlights: ["![x](y.png)"] }
hobbies: []
`;
  assert.throws(
    () => parseCvSource('cv.yaml', source, root),
    (/** @type {Error} */ error) => {
      for (const part of ['basics.nmae: unknown key', 'basics.name: is required', 'startDate: must be a date', 'numbered lists', 'image is not supported', 'hobbies: unknown key', '"odt" is not a format']) {
        assert.ok(error.message.includes(part), `${part}\n${error.message}`);
      }
      return true;
    },
  );
});

test('a CV page cannot take the address of a blog', async () => {
  const built = await site({ extra: '    blogs:\n      - { id: cv, dir: content/cv, prefix: cv, title: CV }\n' });
  await assert.rejects(built.build(), /the CV page \/cv\/ is at/);
});

test('a missing browser is an error that says what to do', () => {
  assert.throws(() => findBrowser({ CHROME_PATH: join(root, 'none') }), /does not exist.*CHROME_PATH/s);
  assert.throws(() => findBrowser({ PATH: root }, 'linux'), /no browser was found/);
});

let browser = true;
try {
  findBrowser(process.env);
} catch {
  browser = false;
}

test('the PDF is a print of the page with links to the live site', { skip: !browser && 'no browser on this computer' }, async () => {
  const built = await site({ cv: `downloads: [pdf]\n${CV}` });
  await built.build();
  const pdf = built.read('cv/tove-marlowe-cv.pdf').toString('latin1');
  assert.ok(pdf.startsWith('%PDF-'));
  assert.match(pdf, /\(https:\/\/tove\.example\/about\/\)/);
  assert.doesNotMatch(pdf, /localhost|127\.0\.0\.1/);
});
