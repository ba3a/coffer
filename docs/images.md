# Images

Drop the originals next to the post and refer to them in Markdown. coffer resizes every image a post uses, publishes the small versions and never the original. This page describes what the build makes, what the pages look like and how to tune it. Which location and camera metadata an image may publish is decided by a policy described in [Location and camera metadata](location-policy.md); [What the files carry](#what-the-files-carry) below says what the build then writes.

## Using images

```markdown
![A marking gauge and a knife line scribed across a pale board.](marking-gauge.jpg)

![Two boards joined by three dovetails.](dovetail-joint.jpg "The sixth attempt, unglued, on the bench.")
```

- The text in the brackets is the **alt text**. Write it for someone who cannot see the picture. An image without alt text still builds and appears in the build report as a warning with the file, line and column; an image that is purely decoration can keep its empty alt text and its warning.
- The optional quoted text after the address is the **caption**. An image that stands alone in its paragraph becomes a `<figure>` with the caption in a `<figcaption>`; without a caption there is no `<figcaption>`. The caption is inline Markdown: `_emphasis_`, `**strong text**`, `` `code` `` and `~~strikethrough~~` keep their markup in the `<figcaption>` and in feeds. A link, an image or raw HTML in a caption is shown as its text, and the image viewer, the list of images and the title of a carousel slide use the caption as plain text.
- The address is relative to the Markdown file and must stay inside the content directory, so a folder post can keep its pictures beside `index.md`, and several posts can share a folder such as `content/journal/photos/`. An address that starts with `/` (a file of the site's assets) or is a URL (`https://...`) is not an original; it is left exactly as written, without a size.
- Accepted inputs are **JPEG, PNG (also an animated PNG, APNG), WebP, GIF and HEIC**. The extension must be that of an image coffer reads, and the content of the file decides its format; see [HEIC photos from phones](#heic-photos-from-phones). Another format, such as TIFF or SVG, fails the build with the file, line and column; a file that cannot be decoded does too.
- An animated GIF, APNG or WebP stays an animation, see [Animations](#animations).

A post's `cover` (front matter) is processed the same way; its 1200 pixel WebP variant is the preview image of the post (see [SEO and link previews](seo.md)). For an animated cover it is the still of the first frame.

## HEIC photos from phones

iPhones and many Android phones save photos as HEIC (`.heic` or `.heif`). You can drop those files next to a post and refer to them like any other image. The published files are the same WebP variants and JPEG viewer image as for a JPEG, and the original is not published:

```markdown
![The bench at dusk.](IMG_4021.HEIC)
```

sharp's prebuilt binaries cannot read HEIC, so coffer detects the format by the first bytes of the file (an `ftyp` box with a HEVC brand such as `heic`, whatever the file is called) and decodes it with [heic-decode](https://github.com/catdad-experiments/heic-decode), which is [libheif](https://github.com/strukturag/libheif) compiled to WebAssembly. The raw pixels are then handed to sharp. Nothing has to be installed on your machine.

- **Orientation.** The rotation and mirroring that a phone stores in the file (the `irot` and `imir` properties) are applied by the decoder, so the published files are upright. When a file has neither property but an Exif orientation, [exifr](https://github.com/MikeKovarik/exifr) reads it and coffer turns the pixels accordingly. When the file has such a property the Exif orientation is ignored, as the HEIF standard says, so a picture is never turned twice.
- **Metadata.** As for every image, the position and the camera fields are read from the Exif item (with exifr) and published only as the metadata policy allows; see [What the files carry](#what-the-files-carry).
- **Errors.** A HEIC file that cannot be decoded (damaged, cut short, or using a HEIF feature that libheif-js lacks) fails the build. The message names the file and says what to do, for example `image 'IMG_4021.HEIC': cannot decode the HEIC image "IMG_4021.HEIC": Could not parse HEIF file ...; convert the file to JPEG or PNG (for example by exporting it from your photo app) and use that instead`. A file called `.heic` that is not HEIC at all fails the same way. As with other formats, a damaged `cover` is a warning, and the post gets a generated card instead.
- **Limits.**
  - Only the first (primary) picture of a file is used, also of an image sequence (an animated HEIC): no burst sequences, Live Photo videos, depth maps or HDR gain maps.
  - Pictures are decoded to 8 bits per channel and the colour profile is not converted: a Display P3 photo is treated as sRGB, so very saturated colours look slightly duller than on the phone.
  - The whole decoded picture is held in memory (4 bytes per pixel while decoding, 3 afterwards), so a 48 megapixel photo needs a few hundred megabytes while it is processed. It counts as one of the images processed at the same time, see [The cache](#the-cache).
  - Decoding in WebAssembly is noticeably slower than sharp's own decoders. The result is cached like any other, so that cost is paid once per photo.
  - libheif prints a line to the console for a file it cannot parse, in addition to the build error.
  - AVIF, which is also a HEIF file, is not supported.
  - libheif is licensed under the LGPL-3.0, heic-decode under the ISC license and exifr under the MIT license.

## What the build makes

For every image, in the `img/{key}/` folder of the site's output (the `{key}` is a hash of the original and of the settings, so a changed photo gets a new address and old addresses can be cached for ever):

| File                    | What                                                                                                                  |
| ----------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `{name}-{width}.webp`   | A WebP variant, one for each configured width that is **narrower than the original**. When the original is not wider than the widest configured width, its own width is a variant too, so the full picture is always offered and nothing is ever enlarged. |
| `{name}-full.jpg`       | One JPEG for the viewer: the full picture, its long edge capped at `viewerMaxEdge`. |

`{name}` comes from the file name of the original, in lower case with anything but letters and digits turned into hyphens. The original is never copied to the output.

- The **EXIF orientation** is applied: a photo that a phone stored sideways with orientation 6 is published upright, and the size recorded for it (and written into the page) is the upright size.
- This table is for still images; see [Animations](#animations) for the files of an animation.
- **The WebP variants never carry metadata**: no EXIF, no GPS position, no camera fields, no colour profile (pixels are converted to sRGB first). The viewer JPEG carries only what the metadata policy allows, see below.
- Transparency in a PNG is kept in the WebP variants; the viewer JPEG has a white background.

The default widths are 480, 800, 1200, 1600 and 2400 pixels and the viewer image is capped at 3200 pixels; see [`images`](configuration.md#images) to change them. An original of 3000 by 2000 pixels gets variants at 480, 800, 1200, 1600 and 2400 and a viewer JPEG at 3000 by 2000; one of 700 by 500 gets 480 and 700 and a viewer JPEG at 700 by 500.

## Animations

An animated GIF, APNG or WebP is published as an animation. coffer reads every frame, the delay of each frame, the loop count and the transparency, and turns the frames upright by an EXIF orientation. The size of the image, in the page and in the manifest, is that of one frame.

| File                  | What                                                                                                 |
| --------------------- | ---------------------------------------------------------------------------------------------------- |
| `{name}-{width}.webp` | One animated WebP variant at the width of the original. An animation is never resized, also when it is wider than the widest configured width. |
| `{name}-full.webp`    | The file for the viewer: the same animation, with the Exif data that the [metadata policy](#what-the-files-carry) allows. |
| `{name}-still.webp`   | A still of the first frame, without metadata. It is the picture in link previews (`og:image`) and other places that cannot move. |

- A GIF, an APNG and a lossless WebP original give **lossless** files: every visible pixel of every frame stays. (As for every image, the pixels of a WebP with a colour profile are converted to sRGB.) A lossy WebP original is encoded at `webpQuality`.
- If WebP cannot keep a property, the build fails and names it: for example a frame side over 16383 pixels. A GIF with a plain text block fails too.
- [`images.maxAnimationPixels`](configuration.md#images) limits width x height x number of frames (default 200 million). A larger original fails the build before its frames are decoded, and the message gives both numbers.
- A GIF, APNG or WebP with one frame is a still image and gets the files of a still image. An APNG whose first picture is not a frame shows its frame, not that picture.
- The picture of a project (card, logo, key art) and a press kit thumbnail use the animated variant.
- A visitor who asks for [reduced motion](#reduced-motion) sees the still instead.
- The poster of a video (`poster`, or `trailerPoster` of a local trailer) is a still picture. An animated one fails the build. The preview that coffer fetches from a video host shows its first frame.
- A large animation in a text becomes a video, see [Large animations become videos](#large-animations-become-videos).

### Large animations become videos

An animated WebP can be many times larger than a video of the same frames. When the animated WebP variant of an animation is larger than [`images.animationToVideoBytes`](configuration.md#images) (default 5 MiB), coffer converts the animation to a VP9 WebM video with [ffmpeg](https://ffmpeg.org/):

| Condition | Result |
| --- | --- |
| The variant is not larger than the setting | Animated WebP. |
| Larger, ffmpeg is usable, the animation is convertible | `{name}.webm`, a VP9 video. |
| Larger, no usable ffmpeg | Animated WebP and a warning that gives the size, the setting and the reason. |
| Larger, not convertible | Animated WebP and a warning that gives the reason. |

- **ffmpeg is optional.** It is usable when `ffmpeg` on the `PATH` runs and has the `libvpx-vp9` encoder. coffer runs it without a shell and gives it only the frames that coffer decoded, as PNG files, with the delay of each frame. See [ffmpeg in CI](deploy.md#ffmpeg-in-ci): a build with ffmpeg publishes other files than one without.
- **Not convertible:** an animation with transparency (transparent VP9 video does not play in every browser), one that plays a number of times other than once or for ever, and one with a frame delay of 0 ms. A picture of the page template cannot be a video with controls, so these stay animated WebP too: a post cover, the picture of a project (card, logo, key art), a press kit thumbnail, the photo of a CV, and an image inside a link. The warning gives the reason.
- **What stays:** the frame count, the delay of each frame, the size of one frame and the orientation. An animation that plays for ever gets `loop`; one that plays once does not. Colour detail can change, because the video is lossy (4:2:0). This is an exception to the lossless rule above: a site that needs exact pixels raises the setting or sets it to `null`.
- **The page** shows `<video muted playsinline controls>` with the still of the first frame as `poster` and the alt text as its name (`aria-label`). The video script starts it only when the visitor does not ask for reduced motion; without the script it does not play by itself. The video replaces the variant and the viewer file. A small link below the video (**Open in the viewer**) opens it as a video slide of the [viewer](viewer.md#videos-of-animations); a README section and a press kit description have no viewer and no link. The still, the `og:image` and the press kit download are as above. A [feed](#feeds) shows the still, linked to the video.
- The [media size limit](configuration.md#size-limit-of-media-files) applies to the video.
- **The build fails** when ffmpeg is usable but fails, or writes a video that does not have the frames and the duration of the animation. The message names the image.
- **The build report** lists each animation over the setting in `largeAnimations`, converted or not, with the reason; `coffer build` prints them under "Large animations".
- The setting, whether ffmpeg is usable and its version are part of the cache key.

### Reduced motion

The `<picture>` of an animation, in a text and in a project picture or a press kit thumbnail, starts with a source for visitors who ask for reduced motion in their system or browser. It shows the still of the first frame. No script is needed.

```html
<picture>
  <source media="(prefers-reduced-motion: reduce)" type="image/webp" srcset="/img/3223a574853e9d3b/spin-still.webp">
  <source type="image/webp" srcset="/img/3223a574853e9d3b/spin-480.webp 480w" sizes="(min-width: 44rem) 41rem, calc(100vw - 2rem)">
  <img src="/img/3223a574853e9d3b/spin-480.webp" alt="A turning joint." width="480" height="320">
</picture>
```

The link of the picture still leads to the animated full-size file, so the viewer shows the animation. A [feed](#feeds) has no `<source>`: it shows the animation. A theme that replaces `project-picture.njk` must write this source itself, from `picture.still`.

## Full-resolution downloads

A picture that people are meant to download at its full size, such as a screenshot in the [press kit](projects.md#the-press-kit) of a game, does not use the viewer JPEG, whose size is capped. `pipeline.download(file, policy)` makes a file of the **pixel size of the upright original** instead, and `publishDownload(download, outDir, address)` copies it to an address the caller chose from checked text. The picture is upright and never reduced, and the metadata policy applies to it exactly as it does to the viewer JPEG (`strip`, `coarse` or `keep` for the position, `strip` or `keep` for the camera; nothing else is ever copied):

| Original                    | Download                                                              |
| --------------------------- | --------------------------------------------------------------------- |
| PNG                         | PNG, with its transparency                                            |
| Animated GIF                | Animated GIF with every frame, delay and the loop count (see below)  |
| Still GIF                   | PNG, with its transparency                                            |
| APNG (`.png` or `.apng`)    | APNG with every frame, delay and the loop count: a PNG file (see below) |
| Animated WebP               | Animated WebP with every frame, delay and the loop count (see below) |
| Still WebP with transparency | PNG                                                                  |
| JPEG, HEIC, opaque still WebP | JPEG at quality 95 (the pipeline option `downloadJpegQuality`, not a site setting; 4:4:4), on a white background where there was transparency |

An animated GIF is not encoded again: coffer copies its frames, its loop count and its colour profile, and removes comments, XMP and other blocks. A GIF download carries no Exif data.

An APNG is not encoded again: coffer copies its frames, frame controls and colour chunks, removes text, time, Exif and unknown chunks, and adds the Exif data that the policy allows. The file stays a PNG and keeps the name `.png`, and every viewer that shows a PNG shows its first picture at least. A file with an Exif orientation other than 1 is the exception: it is written again, upright and without loss, with every frame as a whole picture. A damaged APNG (a wrong CRC, a missing frame, a frame outside the picture, a bit depth of 16) fails the build, and the message names the file and the reason.

An animated WebP is not encoded again: coffer copies its frames and its colour profile, removes EXIF, XMP and unknown chunks, and adds the Exif data that the policy allows. A file with an Exif orientation other than 1 is the exception: it is encoded again, upright and without loss; its pixel values and colour profile stay as they are.

Downloads are kept in the cache beside the other images (`dl-{key}/`, keyed by the hash of the original, the policy and the quality), so an unchanged file is made once.

## What the files carry

Before an image is processed, coffer decides its policy (see [Location and camera metadata](location-policy.md)): a `location` of `strip`, `coarse` or `keep`, and a `camera` of `strip` or `keep`. The WebP variants always carry nothing. The full-size viewer JPEG carries:

| Policy               | What the viewer JPEG has                                                                                                                  |
| -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| `location: strip`  | No position.                                                                                                                              |
| `location: coarse` | The position rounded to two decimals of a degree, about a kilometre (for example 47.0123, 11.0456 becomes 47.01, 11.05).                  |
| `location: keep`   | The exact position.                                                                                                                       |
| `camera: strip`    | No camera fields.                                                                                                                         |
| `camera: keep`     | Make, model, lens make and model, exposure time, f-number, ISO and focal length (also on a 35 mm scale), for the fields the original has. |

Only these fields are ever copied, and only as the policy says. The time the picture was taken, the altitude, serial numbers, the name of the owner, thumbnails, maker notes, XMP and IPTC data are never published. The orientation is applied to the pixels and is not written, so the file needs no turning.

A file can have an Exif block that no reader can open. coffer then cannot tell whether the file had a position or camera fields. The build still publishes the picture, without those fields, and warns once for each picture: `the picture "..." has damaged Exif data that cannot be read, so no position or camera field is published for it`. The warning is made for JPEG, PNG and WebP originals, and only when the policy asks for the position or the camera (`coarse` or `keep`, or `camera: keep`); with `strip` for both the Exif data is not read.

The position is read from the Exif of the original with [exifr](https://github.com/MikeKovarik/exifr) and written as the Exif GPS fields with sharp, so any program that reads Exif (including exifr) reads back what the policy allows. This works for JPEG, PNG (also an APNG, from its `eXIf` chunk), WebP (from its `EXIF` chunk) and HEIC; a GIF has no place for Exif data. For an animation the viewer file is `{name}-full.webp`, and what this section says of the viewer JPEG applies to it. A picture that has no position in its Exif data publishes none whatever the policy says. The policy is part of the cache key, so the same photo used in two posts with different policies is published twice, in two folders, and a change of policy gives the files new addresses.

`coffer check` reads back every image that the manifest lists under `images`, and every press kit download. It fails if what it finds does not match the policy recorded in the manifest, see [Checking a finished build](checks.md). It does not read back the pictures of the `file` fields of a [collection](collections.md#media) or the files of a project's brand folder, which are published unchanged.

## What the page looks like

```html
<figure>
  <picture>
    <source type="image/webp"
            srcset="/img/3223a574853e9d3b/dovetail-joint-480.webp 480w, /img/3223a574853e9d3b/dovetail-joint-800.webp 800w, /img/3223a574853e9d3b/dovetail-joint-1200.webp 1200w"
            sizes="(min-width: 44rem) 41rem, calc(100vw - 2rem)">
    <img src="/img/3223a574853e9d3b/dovetail-joint-1200.webp" alt="Two boards joined by three dovetails."
         width="1200" height="800" loading="lazy" decoding="async">
  </picture>
  <figcaption>The sixth attempt, unglued, on the bench.</figcaption>
</figure>
```

- Every `<img>` has `width` and `height`, so the browser reserves the space before the file arrives and the page does not jump. The stylesheet scales it (`max-width: 100%; height: auto`).
- The `src` is the variant closest to 1200 pixels without exceeding it (else the narrowest), for readers that ignore `srcset`.
- **All images of a page but the first** have `loading="lazy"` and `decoding="async"`. The first image, which is likely to be on screen when the page opens, loads at once. "First" means the first `<img>` of the page's Markdown, whether or not coffer could process it.
- An image inside a sentence, or inside a link, is a `<picture>` without a `<figure>`, and a title is kept as a tooltip.
- Several images on lines of their own in one paragraph become one figure each.
- Every image is a link to its full-size file (a JPEG, or an animated WebP for an [animation](#animations)) and opens in a fullscreen viewer when scripts are on: see [The image viewer](viewer.md).
- Images can also be shown one at a time in a row that scrolls sideways: see [Carousels](carousels.md). Slides are lazy like any other image: only the first image of the page, which is the first slide when a page starts with a carousel, loads at once.
- The `sizes` attribute says how wide the image is shown. The default fits the text column of the default theme; a theme with another layout sets [`images.sizes`](configuration.md#images).

## Feeds

Feed readers rarely understand `<picture>`, so in a feed every picture is a plain `<img>` with the **1200 pixel variant** as an absolute address, with its `width` and `height` and without `srcset`, `loading` and `decoding`. The picture of an animation is that `<img>` too, without the [still for reduced motion](#reduced-motion). See [Feeds](feeds.md).

## The cache

Processing a large photo takes a moment, so results are kept in `.cache/images/` beside the configuration file (or in the `cacheDir` option of `buildSites`, see [Building a site](build.md)). The folder name is a hash of the original's content, its name, the settings and the versions of the image libraries; a photo whose bytes and settings are unchanged is not processed again, so the second build of a site is much faster than the first. Deleting `.cache/` is always safe: the next build makes everything again. A cache folder that is incomplete is made again.

Images are processed at the same time, a few at once (at most four or the number of CPU cores, whichever is lower), so a post with a hundred photos does not exhaust the memory of the machine.

## The manifest

Each image a page uses is listed in `.coffer-manifest.json` under `images`, so checks can compare what was published with what was intended:

```json
{
  "source": "content/journal/first-dovetail/dovetail-joint.jpg",
  "post": "/journal/first-dovetail/",
  "use": "body",
  "sha256": "...",
  "width": 1200,
  "height": 800,
  "frames": 1,
  "durationMs": 0,
  "outputs": [
    { "role": "variant", "url": "/img/3223a574853e9d3b/dovetail-joint-480.webp", "file": "img/3223a574853e9d3b/dovetail-joint-480.webp", "type": "image/webp", "width": 480, "height": 320 },
    { "role": "viewer", "url": "/img/3223a574853e9d3b/dovetail-joint-full.jpg", "file": "img/3223a574853e9d3b/dovetail-joint-full.jpg", "type": "image/jpeg", "width": 1200, "height": 800 }
  ]
}
```

`source` is relative to the configuration file, `post` is the address of the page that uses the image (`/` for the home page) and `use` is `body` for a Markdown image, `cover` for a post's cover, `card` for a picture of a project or for the picture on the card of an item, and `press-kit` for the thumbnail of a logo or a screenshot in a press kit. `width` and `height` are the upright size of the original. `frames` is its number of frames and `durationMs` the sum of their delays in milliseconds: 1 and 0 for a still image. The `role` of an output is `variant`, `viewer` or `still`, a still WebP of the first frame of an animation. An image used by two pages has two entries.

An animation over [`images.animationToVideoBytes`](#large-animations-become-videos) has a `conversion` entry: `video` (true when it became a video), `bytes` (the size of the animated WebP variant), `threshold` (the setting) and `reason` (why it stays an animated WebP, or null). The video is then its `variant` and its `viewer` output, with the type `video/webm`. `coffer check` reads the video and fails when it is not a VP9 WebM file of the listed size, frame count and duration.

Each entry also says what was published of the image's metadata, so that maps and checks need not open the files:

```json
{
  "policy": {
    "location": { "value": "keep", "source": { "level": "tag", "origin": "trips/mountains" } },
    "camera": { "value": "keep", "source": { "level": "tag", "origin": "trips/mountains" } }
  },
  "gps": { "latitude": 47.012305, "longitude": 11.045611, "precision": "exact" },
  "camera": { "make": "Examplecam", "model": "Made-up 1" }
}
```

- `policy` is the effective policy and where each setting came from (`level` is `site`, `tag`, `post` or `image`; `origin` is the tag path, the post file relative to the configuration file, or the key in the `images` map).
- `gps` is the position the viewer JPEG carries: `"precision": "exact"`, or `"coarse"` with the rounded coordinates, or `null`. It is never more precise than the policy allows, so a map may show it.
- `camera` lists the camera fields the viewer JPEG carries, or is `null`.

## The example photos

The example site's photographs are made up and generated, so nothing copyrighted ships with coffer. `example/scripts/make-photos.js` draws them with [sharp](https://sharp.pixelplumbing.com/) and writes small JPEGs below `example/content/`; they are committed, so you only run the script (`node example/scripts/make-photos.js` in the coffer directory) to change them. One of them, `journal/photos/ridge.jpg`, is stored sideways with EXIF orientation 6 and carries a made-up GPS position and camera, to show what the pipeline does with a phone photo: its tag `trips/mountains` says `location: keep` and `camera: keep`, so its viewer JPEG carries both. `journal/first-dovetail/dovetail-joint.jpg` has a made-up position too, and its post says `location: coarse`, so only the rounded position is published.

The post `journal/photo-notes` of the example site shows its three photos in a carousel (and again as a list). It reuses the photos of the other posts, which are therefore published once more under the settings of that post.

## From JavaScript

```js
import { createImagePipeline } from 'coffer';

const pipeline = createImagePipeline({ cacheDir: '.cache/images', widths: [480, 960] });
const image = await pipeline.process('/abs/path/photo.jpg', { location: 'coarse', camera: 'strip' }); // throws ImageError for a bad file
pipeline.publish(image, 'dist/site');                        // copies variants and viewer image to dist/site/img/{key}/
```

`process` takes the metadata policy as its second argument (both settings default to `strip`) and returns the upright `width` and `height`, the `variants` and the `viewer` file (each with `file`, `width`, `height` and `bytes`), the `policy`, the published `gps` (`{ latitude, longitude, precision }` or `null`) and `camera` fields, the cache folder `dir`, the published folder `url` and whether the files were `cached`. `pipeline.stats` counts images `generated` and `reused`.

The third argument names the files: `process(source, policy, { name: 'youtube-preview' })`. The name replaces the one derived from the file, so the files are `{name}-{width}.webp` and `{name}-full.jpg`. It must match `^[a-z0-9]+(?:-[a-z0-9]+)*$` (lower-case letters and digits separated by single hyphens) and be at most 60 characters; anything else throws a `TypeError`. A given name is part of the cache key, so the same file processed with and without a name gives two results.
