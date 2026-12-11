# Checking a finished build

`coffer build` stops on mistakes it can see in the sources (see [Links, images and the build report](links.md)). `coffer check` looks at what the build wrote, the way a visitor or a crawler would meet it, and fails when something is off.

```
coffer check --config example/coffer.yaml --out example/dist
```

| Option            | Meaning                                                                                                                              |
| ----------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `--config <path>` | The [configuration](configuration.md) that was built. Without it coffer looks for `coffer.yaml` in the working directory and its parents. |
| `--out <dir>`     | The output root given to `coffer build`. Default `dist`. Each site is read from `{out}/{siteId}`.                                   |
| `--w3c`           | Also post every feed to the W3C feed validator (see below).                                                                          |

The command prints one line per site, then one line per problem as `{out}/{siteId}/{file}: {message}`, and exits 1 when there was any problem (or 0 when there was none). Warnings, which do not change the exit code, start with `warning:`. A site whose directory has no build manifest fails with a pointer to `coffer build`.

## What is checked

A tool's link to its documentation is written only when the build rendered its documentation pages, so the checks never meet a link to a page that does not exist (see [Where a project's documentation comes from](docs-sources.md#the-link-to-the-documentation)). The documentation pages are ordinary pages of the output, so the checks read them like the rest: links, anchors, images, preview metadata, and their place in the sitemap. The documentation sources are fetched by `coffer build` (and `coffer docs fetch`), not by `coffer check`, which reads only the output.

The build writes a manifest (`.coffer-manifest.json`) into each site's output; the checks use it to know which pages, feeds and sitemap entries to expect.

- **Links.** Every `href`, `src`, `srcset` (each candidate) and `poster` in every HTML file, every link in every feed, and every link, image and `srcset` inside the HTML content of feed entries must lead to a file in the output. A host such as Cloudflare Pages decides what is served, so the check uses the same rules as [`coffer serve`](urls.md): `/a/` is `a/index.html`, `/a` is the file `a`, `a.html` or a redirect to `/a/`, and a rule in `_redirects` is followed (up to five hops) to the page it ends at. Absolute URLs on the site's own host are checked like relative ones; when `baseUrl` has a [path](urls.md#a-site-below-a-path), a link to that host outside the path fails. URLs on other hosts, `mailto:` and `tel:` are not.
- **Anchors.** A `#fragment` must be the `id` or `name` of an element in the page it leads to. `#` and `#top` always work.
- **Preview metadata.** Every HTML page except the redirect stubs for old slugs has a non-empty `<title>`, `description`, canonical link, `og:title`, `og:image` and `twitter:card`. The canonical link of a page the manifest lists must be that page's address on `baseUrl`, and the `og:image` must be served by the output when it is on the site. See [SEO and link previews](seo.md). The pages of a generated [reference](project-docs.md#the-reference) are exempt: the theme did not make them, and their links are checked all the same.
- **Feeds.** Every feed in the manifest exists and passes the [local validator](feeds.md) (well-formed Atom with the elements and dates RFC 4287 requires, absolute URLs and a correct self link).
- **Feed icons.** The `<icon>` and `<logo>` of a feed must be absolute `http` or `https` URLs. When one is on the site (`baseUrl`), its path must be below the path of `baseUrl` and lead to a file in the output, and the file must be an image: PNG, ICO, JPEG or SVG, judged by its first bytes. A relative value, a missing file and a file of another kind each fail and name the feed file. A picture on another host is not fetched. See [Feeds](feeds.md).
- **Root icons.** Every file the manifest lists under `files` (`/favicon.ico`, `/apple-touch-icon.png`) exists and has the bytes of the file the setting names. See [SEO and link previews](seo.md#root-icons).
- **Video files.** Every local video file the manifest lists under `videoFiles` (posts, the home page, projects, guides and trailers) must exist, have the `sha256` the manifest records, and start as MP4 (an `ftyp` box) or WebM (an EBML header). Its location data must be what its [location policy](location-policy.md#videos) allows, and its position must be the one the manifest records. A file that is missing, was replaced or carries more location data than its policy allows fails and names the file; the message never shows coordinates. A manifest entry without `policy` is not checked for location data. A manifest without `videoFiles` (a build made by an older coffer) is not checked for videos.
- **Sitemap.** `sitemap.xml` lists exactly the addresses the manifest says it should, and each of them is served.
- **Image metadata.** Every image the manifest lists is read back (the viewer file, a JPEG or a WebP, with exifr; the WebP variants and stills with sharp) and compared with the [location and camera policy](location-policy.md) the manifest records for it: with `location: strip` no position anywhere; with `coarse` the viewer file's position is the original's rounded to two decimals; with `keep` it is the original's; with `camera: strip` no camera fields; with `camera: keep` the fields the manifest lists; no EXIF, XMP or IPTC data in a WebP variant or a still, and no XMP or IPTC in the viewer file. The original is found through the configuration and is the reference when it is unchanged since the build (same hash); otherwise the check holds the files to what the manifest says. The full-resolution downloads of a game's [press kit](projects.md#the-press-kit), which the manifest lists under each project's `downloads`, are read back the same way: the policy and position as for the viewer file, the file type, and the pixel size, which must be the manifest's and, when the original is at hand, the original's (a download is never resized). An SVG logo, which is published as it is, must still have the hash of its source and pass the same safety check as at build time (no script, no event handlers, no `javascript:` address). Frames are read too, from the container of each published file (GIF, APNG and WebP), not from a decoder. A WebP variant, the viewer file and a download must have the frame count and the total frame delay (`frames` and `durationMs`) that the manifest lists for the image or download; a still (`-still.webp`) and the `og:image` of a page, when the output serves it, must be one frame. A published animation that was replaced by a still, one that lost a frame, or one whose total delay changed fails and names the file. When the original is at hand and unchanged, the manifest values must be the original's, and each frame delay of the published file must be the original's. A manifest that lacks `frames` or `durationMs` (a build made by an older coffer) fails the check; rebuild the site. An animation that became a [video](images.md#large-animations-become-videos) has outputs of the type `video/webm`: the check reads the WebM file and fails when it is not a VP9 video, or its size, frame count or duration differ from the manifest (or from the original, when it is at hand), and when the manifest says the image became a video but lists an animated WebP for it. A failure names the file and what is wrong, and never prints a coordinate, so the log of a check does not give away what the policy hides.

## The W3C feed validator

The local validator finds the same kinds of problem without a network. `--w3c` adds the opinion of the W3C feed validator: each feed is posted to `https://validator.w3.org/feed/check.cgi` as `rawdata` with `output=soap12`, one request per second. A feed the service calls invalid is a failure that names the feed file and the validator's message; the validator's warnings are printed as warnings.

If the service cannot be reached (no network, an error status, a timeout, an answer that is not the validator's), `coffer check` prints one warning, skips the remaining feeds and does not fail because of it. Failures from the local checks still fail the command.

Do not use `--w3c` in a test suite that must run offline; the engine's own tests run `coffer check` against the example site without it, and with a stand-in for the service.

## From code

```js
import { loadConfig, checkOutput } from 'coffer';

const result = await checkOutput(loadConfig({ configPath: 'coffer.yaml' }), { out: 'dist', w3c: false });
for (const failure of result.failures) console.error(`${failure.site}/${failure.file}: ${failure.message}`);
```

`checkOutput` resolves to `{ sites, failures, warnings }`; every finding has a `site`, a `file` relative to the site's output directory and a `message`. `checkSite(outDir, siteId, { rootDir })` checks one directory without a configuration and returns a promise; `rootDir` is where the originals are (the directory of the configuration file) and may be left out.
