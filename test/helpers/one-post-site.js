import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

import { geotaggedPhoto } from './images.js';

/**
 * Writes a made-up site with one journal post. The post shows one geotagged
 * photo and has a tag that publishes its location and camera. Use it where a
 * test needs a real build but nothing else of the example site.
 *
 * @param {string} root An empty directory.
 * @returns {Promise<string>} Path of the configuration. The site id is `workshop`.
 */
export async function writeOnePostSite(root) {
  /** @type {Record<string, string | Buffer>} */
  const files = {
    'coffer.yaml': [
      'sites:',
      '  - id: workshop',
      '    baseUrl: https://demo.example',
      '    lang: en',
      '    title: Demo',
      '    description: A demo site.',
      '    blogs:',
      '      - { id: journal, dir: content/journal, prefix: journal, title: Journal }',
      '',
    ].join('\n'),
    'content/home.md': '---\ntitle: Demo\n---\n\nAbout.\n',
    'content/journal/tags.yaml': 'trips/mountains:\n  name: Mountains\n  location: keep\n  camera: keep\n',
    'content/journal/mountain-weekend.md':
      '---\ntitle: A weekend\ndate: 2025-02-20\ntags: [trips/mountains]\nsummary: Two days of walking.\n---\n\n![A ridge.](photos/ridge.jpg)\n',
    'content/journal/photos/ridge.jpg': await geotaggedPhoto({ width: 64, height: 48 }),
  };
  for (const [name, content] of Object.entries(files)) {
    const target = join(root, ...name.split('/'));
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, content);
  }
  return join(root, 'coffer.yaml');
}
