#!/usr/bin/env node
// Generates the made-up photographs of the example site, so that nothing
// copyrighted ships with the engine. Run it from the coffer directory:
//
//   node example/scripts/make-photos.js
//
// It overwrites the small JPEG files below `example/content`; they are committed,
// so a fresh clone does not need to run it.
//
// - dovetail-joint.jpg: a landscape picture with a made-up GPS position, the
//   workshop. Its post says `location: coarse`, so the published file carries
//   the position only rounded to about a kilometre.
// - marking-gauge.jpg: a plain landscape picture.
// - dry-fit.jpg: a 16:9 picture, the poster of the made-up video in the same
//   post, so that the example build fetches no preview from the host.
// - screenshot-1.jpg, screenshot-2.jpg: made-up screenshots of the example
//   game Tenon Tumble, for the gallery on its page.
// - press-kit/logo.png and press-kit/logo.svg: the made-up logo of the game
//   (wooden blocks) for its press kit, the PNG with a transparent background
//   and the SVG as hand-written text.
// - press-kit/on-the-bench.jpg: a made-up photograph of the game on a screen,
//   taken with a made-up camera at a made-up position. The press kit offers it
//   as a download, and the site's policy strips both, so the published file
//   has neither.
// - ridge.jpg: a portrait picture stored sideways with the EXIF orientation 6,
//   as phones do, with a made-up GPS position and a made-up camera. Its post
//   is tagged `trips/mountains`, which says `location: keep` and
//   `camera: keep`, so the viewer JPEG carries both. The places are invented;
//   they point at no real location of interest.
// - lid-click.webp: a small animated WebP (a lid closing on a box, four frames),
//   shown in the walnut box post, so the example build shows an animation.
// - gallery/*/lid.jpg, spoon.jpg, stool.jpg: the pictures of the gallery
//   collection, one item folder each. They carry no metadata.
// - shop/*/*.jpg: the pictures of the shop, a catalog. They carry no metadata.

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import sharp from 'sharp';

const contentDir = fileURLToPath(new URL('../content/', import.meta.url));

/** Quality of the committed files: small, and good enough for a made-up photo. */
const JPEG_QUALITY = 72;

/**
 * Wood grain: wavy, slightly different brown lines over a brown base.
 *
 * @param {number} width
 * @param {number} height
 * @param {string} base
 * @param {number} seed
 * @returns {string} SVG elements.
 */
function grain(width, height, base, seed) {
  const lines = [`<rect width="${width}" height="${height}" fill="${base}"/>`];
  for (let row = 0; row < height; row += 14) {
    const shift = Math.sin((row + seed) * 0.05) * 10;
    const tone = 70 + Math.round(Math.sin((row + seed) * 0.13) * 18);
    lines.push(
      `<path d="M0 ${row} C ${width * 0.3} ${row + shift}, ${width * 0.6} ${row - shift}, ${width} ${row + shift / 2}" stroke="rgb(${tone + 90},${tone + 40},${tone})" stroke-opacity="0.35" stroke-width="3" fill="none"/>`,
    );
  }
  return lines.join('');
}

/**
 * Two boards joined by a dovetail, on a workbench.
 *
 * @returns {string}
 */
function dovetailSvg() {
  const width = 1200;
  const height = 800;
  const tails = [0, 1, 2]
    .map((index) => {
      const x = 260 + index * 230;
      return `<polygon points="${x},330 ${x + 150},330 ${x + 190},470 ${x - 40},470" fill="#d8b27a" stroke="#6e4a22" stroke-width="4"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    ${grain(width, height, '#7a5230', 3)}
    <rect x="160" y="150" width="880" height="180" rx="6" fill="#e6c590" stroke="#6e4a22" stroke-width="4"/>
    <rect x="160" y="470" width="880" height="180" rx="6" fill="#e6c590" stroke="#6e4a22" stroke-width="4"/>
    ${tails}
    <rect x="0" y="700" width="${width}" height="100" fill="#2b2118" fill-opacity="0.55"/>
  </svg>`;
}

/**
 * A board with a knife line scribed across it and a marking gauge beside it.
 *
 * @returns {string}
 */
function gaugeSvg() {
  const width = 1200;
  const height = 800;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    ${grain(width, height, '#5e7a8a', 40)}
    <rect x="120" y="260" width="960" height="280" rx="8" fill="#ead3a4" stroke="#4b3b21" stroke-width="4"/>
    <line x1="120" y1="400" x2="1080" y2="400" stroke="#1d1a14" stroke-width="3"/>
    <rect x="300" y="580" width="520" height="34" fill="#9c6b34" stroke="#4b3b21" stroke-width="4"/>
    <rect x="520" y="540" width="80" height="114" rx="8" fill="#7a5230" stroke="#4b3b21" stroke-width="4"/>
    <circle cx="920" cy="640" r="46" fill="#c9ced3" stroke="#4b3b21" stroke-width="4"/>
  </svg>`;
}

/**
 * The poster of the example video: the dry-fitted corner of two boards, seen
 * from the end, 16:9 like a video frame.
 *
 * @returns {string}
 */
function dryFitSvg() {
  const width = 1280;
  const height = 720;
  const tails = [0, 1, 2]
    .map((index) => {
      const y = 170 + index * 140;
      return `<polygon points="560,${y} 700,${y - 20} 700,${y + 100} 560,${y + 80}" fill="#d8b27a" stroke="#6e4a22" stroke-width="4"/>`;
    })
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    ${grain(width, height, '#3f5a4a', 21)}
    <rect x="300" y="120" width="260" height="480" rx="6" fill="#e6c590" stroke="#6e4a22" stroke-width="4"/>
    <rect x="700" y="120" width="260" height="480" rx="6" fill="#e6c590" stroke="#6e4a22" stroke-width="4"/>
    ${tails}
    <rect x="0" y="630" width="${width}" height="90" fill="#1d1710" fill-opacity="0.6"/>
  </svg>`;
}

/**
 * A ridge at dusk, upright (800 by 1200).
 *
 * @returns {string}
 */
function ridgeSvg() {
  const width = 800;
  const height = 1200;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    <defs>
      <linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
        <stop offset="0" stop-color="#1c2442"/>
        <stop offset="0.55" stop-color="#7b5a86"/>
        <stop offset="1" stop-color="#f0a368"/>
      </linearGradient>
    </defs>
    <rect width="${width}" height="${height}" fill="url(#sky)"/>
    <circle cx="560" cy="300" r="70" fill="#f7e9c8"/>
    <polygon points="0,820 160,640 300,760 470,540 640,730 800,620 800,1200 0,1200" fill="#3b3550"/>
    <polygon points="0,980 200,820 360,930 560,780 800,940 800,1200 0,1200" fill="#221f33"/>
    <polygon points="0,1100 260,1000 520,1090 800,1020 800,1200 0,1200" fill="#12101c"/>
  </svg>`;
}

/**
 * A made-up screenshot of the example game: wooden blocks on a grid, one of
 * them falling. Two variants, so that the game's page has a gallery.
 *
 * @param {1 | 2} variant
 * @returns {string}
 */
function tumbleSvg(variant) {
  const width = 1280;
  const height = 720;
  const cell = 80;
  const colours = ['#dd6b4d', '#e0b04a', '#6a994e', '#4d7ea8'];
  const blocks = (variant === 1
    ? [[3, 8, 0], [4, 8, 1], [5, 8, 2], [4, 7, 3], [6, 8, 1]]
    : [[2, 8, 2], [3, 8, 0], [4, 8, 1], [3, 7, 3], [3, 6, 0], [4, 7, 2], [5, 8, 3]]
  )
    .map(([column, row, tone]) => `<rect x="${160 + column * cell}" y="${row * cell - 80}" width="${cell - 6}" height="${cell - 6}" rx="6" fill="${colours[tone]}" stroke="#3a2a18" stroke-width="4"/>`)
    .join('');
  const falling = variant === 1 ? [[4, 2, 0]] : [[3, 1, 1]];
  const dropping = falling
    .map(([column, row, tone]) => `<rect x="${160 + column * cell}" y="${row * cell}" width="${cell - 6}" height="${cell - 6}" rx="6" fill="${colours[tone]}" stroke="#3a2a18" stroke-width="4"/>`)
    .join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}">
    ${grain(width, height, '#4a3623', variant * 17)}
    <rect x="160" y="0" width="${cell * 8}" height="${height}" fill="#1d1710" fill-opacity="0.55"/>
    ${blocks}
    ${dropping}
  </svg>`;
}

/**
 * The logo of the example game: blocks on a staircase. No background, so that
 * the PNG made from it has a transparent one.
 *
 * @returns {string}
 */
function logoSvg() {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <title>Tenon Tumble</title>
  <rect x="48" y="304" width="144" height="144" rx="14" fill="#dd6b4d" stroke="#3a2a18" stroke-width="10"/>
  <rect x="184" y="304" width="144" height="144" rx="14" fill="#e0b04a" stroke="#3a2a18" stroke-width="10"/>
  <rect x="320" y="304" width="144" height="144" rx="14" fill="#6a994e" stroke="#3a2a18" stroke-width="10"/>
  <rect x="116" y="160" width="144" height="144" rx="14" fill="#4d7ea8" stroke="#3a2a18" stroke-width="10"/>
  <rect x="252" y="40" width="144" height="120" rx="14" fill="#dd6b4d" stroke="#3a2a18" stroke-width="10" transform="rotate(12 324 100)"/>
</svg>
`;
}

/**
 * A small thing on the workbench, seen from above, for the gallery.
 *
 * @param {string} base Colour of the bench.
 * @param {number} seed
 * @param {string} shapes SVG elements of the thing.
 * @returns {string}
 */
function benchSvg(base, seed, shapes) {
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="800">
    ${grain(1200, 800, base, seed)}
    <g stroke="#4b3b21" stroke-width="5">${shapes}</g>
  </svg>`;
}

/** The pictures of the gallery, by path below the content directory. */
const galleryPictures = {
  'gallery/walnut-box-lid/lid.jpg': benchSvg('#8a6a48', 11, `
    <rect x="310" y="180" width="580" height="440" rx="24" fill="#5a3a26"/>
    <rect x="370" y="240" width="460" height="320" rx="12" fill="#6b4630"/>
    <circle cx="600" cy="400" r="34" fill="#c9a24b"/>`),
  'gallery/crooked-spoon/spoon.jpg': benchSvg('#4f6b5c', 29, `
    <path d="M520 420 C 660 380, 780 470, 1010 380 L 1025 430 C 800 540, 660 440, 540 490 Z" fill="#d8b27a"/>
    <ellipse cx="390" cy="450" rx="180" ry="125" fill="#e6c590" transform="rotate(-14 390 450)"/>
    <ellipse cx="385" cy="447" rx="125" ry="80" fill="#d8b27a" transform="rotate(-14 385 447)"/>`),
  'gallery/three-legged-stool/stool.jpg': benchSvg('#6d6a86', 57, `
    <polygon points="450,330 500,330 420,700 360,700" fill="#9c6b34"/>
    <polygon points="575,340 625,340 625,720 575,720" fill="#7a5230"/>
    <polygon points="700,330 750,330 840,700 780,700" fill="#9c6b34"/>
    <ellipse cx="600" cy="300" rx="260" ry="90" fill="#e6c590"/>`),
};

/** A bottle of oil and a round tin of wax, seen from the front. */
const BOTTLE = `
    <rect x="330" y="150" width="70" height="70" fill="#3b2a1d"/>
    <path d="M320 220 H 410 V 290 Q 470 310 470 370 V 660 H 260 V 370 Q 260 310 320 290 Z" fill="#c98f2e"/>
    <rect x="280" y="420" width="170" height="150" rx="6" fill="#f3e7cb"/>`;
const TIN = `
    <rect x="640" y="470" width="320" height="190" rx="14" fill="#b9bfc4"/>
    <ellipse cx="800" cy="470" rx="160" ry="46" fill="#f0d58a"/>`;

/** The pictures of the shop, by path below the content directory. */
const shopPictures = {
  'shop/keepsake-box/closed.jpg': benchSvg('#4f6b5c', 7, `
    <rect x="280" y="330" width="640" height="300" rx="10" fill="#6b4630"/>
    <rect x="260" y="270" width="680" height="80" rx="10" fill="#5a3a26"/>
    <circle cx="600" cy="310" r="20" fill="#c9a24b"/>`),
  'shop/keepsake-box/open.jpg': benchSvg('#4f6b5c', 7, `
    <polygon points="280,330 920,330 960,150 320,150" fill="#7d5539"/>
    <rect x="280" y="330" width="640" height="60" fill="#2f1f15"/>
    <rect x="280" y="390" width="640" height="240" rx="10" fill="#6b4630"/>`),
  'shop/pencil-box/pencils.jpg': benchSvg('#6d6a86', 19, `
    <rect x="180" y="300" width="840" height="230" rx="14" fill="#d8b27a"/>
    <rect x="220" y="340" width="760" height="150" rx="6" fill="#8a6a48"/>
    <rect x="250" y="365" width="560" height="34" fill="#dd6b4d"/>
    <rect x="300" y="430" width="620" height="34" fill="#e0b04a"/>`),
  'shop/spoon/spoon.jpg': benchSvg('#8a6a48', 33, `
    <path d="M480 370 H 1010 V 430 H 480 Z" fill="#9c6b34"/>
    <ellipse cx="360" cy="400" rx="170" ry="115" fill="#a8743a"/>
    <ellipse cx="355" cy="400" rx="120" ry="74" fill="#7a5230"/>`),
  'shop/spoon/pair.jpg': benchSvg('#8a6a48', 33, `
    <path d="M480 250 H 1010 V 310 H 480 Z" fill="#9c6b34"/>
    <ellipse cx="360" cy="280" rx="150" ry="95" fill="#a8743a"/>
    <path d="M190 520 H 720 V 580 H 190 Z" fill="#d8b27a"/>
    <ellipse cx="840" cy="550" rx="150" ry="95" fill="#e6c590"/>`),
  'shop/oil/bottle.jpg': benchSvg('#5e7a8a', 45, `<g transform="translate(235 0)">${BOTTLE}</g>`),
  'shop/wax/tin.jpg': benchSvg('#5e7a8a', 52, `<g transform="translate(-200 -90)">${TIN}</g>`),
  'shop/care-kit/kit.jpg': benchSvg('#5e7a8a', 60, `${BOTTLE}${TIN}`),
  'shop/candle-holder/candles.jpg': benchSvg('#33405c', 71, `
    <rect x="200" y="540" width="800" height="110" rx="16" fill="#9c6b34"/>
    <rect x="290" y="330" width="60" height="210" fill="#f3e7cb"/>
    <rect x="480" y="330" width="60" height="210" fill="#f3e7cb"/>
    <rect x="670" y="330" width="60" height="210" fill="#f3e7cb"/>
    <rect x="860" y="330" width="60" height="210" fill="#f3e7cb"/>
    <path d="M320 230 Q 352 290 320 325 Q 288 290 320 230 Z" fill="#f0a368"/>`),
};

/**
 * @param {string} relativePath Path below the content directory.
 * @param {Buffer} data
 */
function save(relativePath, data) {
  const target = join(contentDir, ...relativePath.split('/'));
  mkdirSync(dirname(target), { recursive: true });
  writeFileSync(target, data);
  console.log(`${relativePath}: ${data.length} bytes`);
}

/**
 * @param {string} svg
 * @returns {Promise<Buffer>}
 */
function jpegOf(svg) {
  return sharp(Buffer.from(svg)).jpeg({ quality: JPEG_QUALITY, mozjpeg: true }).toBuffer();
}

save('projects/tenon-tumble/screenshot-1.jpg', await jpegOf(tumbleSvg(1)));
save('projects/tenon-tumble/screenshot-2.jpg', await jpegOf(tumbleSvg(2)));

// The press kit of the example game: a logo as SVG and, rendered from it, as a
// PNG with transparency, and a photograph with a made-up position and camera.
save('projects/tenon-tumble/press-kit/logo.svg', Buffer.from(logoSvg()));
save(
  'projects/tenon-tumble/press-kit/logo.png',
  await sharp(Buffer.from(logoSvg())).png({ palette: true, colours: 32, compressionLevel: 9 }).toBuffer(),
);
// The made-up position is 52 deg 23' 33.0" N, 9 deg 43' 40.0" E.
save(
  'projects/tenon-tumble/press-kit/on-the-bench.jpg',
  await sharp(Buffer.from(gaugeSvg()))
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .withExif({
      IFD0: { Make: 'Examplecam', Model: 'Made-up 1' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '52/1 23/1 33/1',
        GPSLongitudeRef: 'E',
        GPSLongitude: '9/1 43/1 40/1',
      },
    })
    .toBuffer(),
);

// The made-up position of the workshop is 52 deg 23' 31.7" N, 9 deg 43' 37.4" E.
save(
  'journal/first-dovetail/dovetail-joint.jpg',
  await sharp(Buffer.from(dovetailSvg()))
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .withExif({
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '52/1 23/1 317/10',
        GPSLongitudeRef: 'E',
        GPSLongitude: '9/1 43/1 374/10',
      },
    })
    .toBuffer(),
);
save('journal/first-dovetail/marking-gauge.jpg', await jpegOf(gaugeSvg()));
save('journal/first-dovetail/dry-fit.jpg', await jpegOf(dryFitSvg()));

// A phone holds the camera upright, stores the sensor's landscape picture and
// notes in the EXIF orientation (6: turn a quarter clockwise) how to show it.
// The made-up position is 47 deg 0' 44.3" N, 11 deg 2' 44.2" E.
const upright = await sharp(Buffer.from(ridgeSvg())).png().toBuffer();
const sideways = await sharp(upright).rotate(-90).toBuffer();
save(
  'journal/photos/ridge.jpg',
  await sharp(sideways)
    .jpeg({ quality: JPEG_QUALITY, mozjpeg: true })
    .withMetadata({ orientation: 6 })
    .withExif({
      IFD0: { Make: 'Examplecam', Model: 'Made-up 1' },
      IFD3: {
        GPSLatitudeRef: 'N',
        GPSLatitude: '47/1 0/1 443/10',
        GPSLongitudeRef: 'E',
        GPSLongitude: '11/1 2/1 442/10',
      },
    })
    .toBuffer(),
);

// A lid that closes: four frames of 160 x 100 pixels, stacked for one animated
// WebP. Lossless, so every frame stays exact; the last frame lasts longer; it
// loops for ever.
const lidFrames = await Promise.all(
  [0, 1, 2, 3].map((step) => {
    const lift = (3 - step) * 18;
    return sharp(
      Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg" width="160" height="100">
        <rect width="160" height="100" fill="#7a5230"/>
        <rect x="30" y="50" width="100" height="36" rx="4" fill="#e6c590" stroke="#6e4a22" stroke-width="3"/>
        <rect x="26" y="${40 - lift}" width="108" height="12" rx="4" fill="#d8b27a" stroke="#6e4a22" stroke-width="3"/>
      </svg>`),
    )
      .raw()
      .ensureAlpha()
      .toBuffer({ resolveWithObject: true });
  }),
);
save(
  'journal/lid-click.webp',
  await sharp(Buffer.concat(lidFrames.map((frame) => frame.data)), {
    raw: { width: 160, height: 400, channels: 4, pageHeight: 100 },
  })
    .webp({ lossless: true, delay: [200, 200, 200, 600], loop: 0 })
    .toBuffer(),
);

for (const [path, svg] of Object.entries({ ...galleryPictures, ...shopPictures })) save(path, await jpegOf(svg));
