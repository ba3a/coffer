# Links, images and the build report

`coffer build` resolves every Markdown link and image of every text of the site before it writes a page: posts, the home page, [project pages](projects.md), landing files, guides, README sections and press kit descriptions. The checks below apply to all of them. In a text that comes from a repository (a landing file, a guide, a README section) a relative path is read from the file's folder, and `/path` from the root of the repository, as on GitHub; a link to a file that is not published becomes a link to GitHub (see [Documentation sources](docs-sources.md)). A broken link, a missing image or an unknown project reference fails the build, so a mistake never reaches the published site.

## What is checked

| Written in the post | Must be | Result |
| --- | --- | --- |
| `[x](../other/)`, `[x](../other)`, `[x](../other/index.md)`, `[x](../other.md)` | A post of the site that is part of this build. The path is read relative to the post's file, as in any Markdown editor. | Rewritten to the post's canonical URL, such as `/journal/other/`. |
| `[x](../other/#heading)` | The same, and the target post must have a heading (or any element, including raw HTML, with an `id` or `name`) of that name. | Rewritten to `/journal/other/#heading`. |
| `[x](#heading)` | A heading or `id` of the same post. `#` and `#top` always work. | Kept. |
| `[x](/journal/other/)`, `![x](/assets/pic.png)` | A page or file the built site serves, with or without the trailing slash. A link to a post may carry an anchor, which is checked. | Kept. |
| `![alt](photo.jpg)` | A file inside the content directory, usually beside the post. | Resized and published by the image pipeline (see [Images](images.md)). |
| `[x](project:slug)` | A registered project: a folder `{projects.dir}/{slug}/` that [declares a project](projects.md). | Rewritten to the project's page, such as `/made/slug/`; an anchor or a query is kept. |
| `https:`, `mailto:`, `tel:`, `//host/...`, `data:` | Not checked. | Kept. |

A root-relative link (`/path`) names a page of the built site in a post, the home page, a project page and a press kit description, and a file of the repository in a landing file, a guide and a README section (on GitHub it means the same). In both cases a target that does not exist fails the build as a broken link. `/` is the home page of the site in the first group and the root of the repository in the second.

A relative `src`, `srcset` or `poster` in raw HTML fails the build on every surface: coffer publishes no file that raw HTML names, so the address would lead nowhere. Use a Markdown image or `::video`, or write an absolute address. Absolute (`https:`), `//host`, root-relative (`/pic.png`) and `data:` addresses are not checked. The message names the file and line:

```
content/journal/foo/index.md:9:1 the relative address "small.jpg" in the src of <img> is not published: coffer publishes no file that raw HTML names. Use a Markdown image or ::video, or write an absolute address
```

Links to a draft, or to a post dated in the future, fail a normal build and pass in preview mode (`--drafts`), because in preview mode those posts are built. A relative link to another kind of file inside the content directory, such as `data.csv`, is accepted as written; a link to a Markdown file that is not a post, or to anything outside the content directory, fails. Links inside code blocks and code spans are text, not links.

## Errors

All problems are collected, then printed together, each as `file:line:column message`, and the build exits with 1:

```
content/journal/foo/index.md:12:5 broken link '../bar/'
content/journal/foo/index.md:14:1 missing image 'hill.jpg'
content/journal/foo/index.md:20:9 broken link '#nothing' (this post has no heading or id 'nothing')
content/journal/foo/index.md:21:1 unknown project 'nope' in 'project:nope' (registered: lathe)
```

The file is relative to the configuration file. The line and column point at the start of the link or image in the post file, front matter included.

## The report

Every build writes `.coffer/report.json` beside the configuration file (the `reportDir` option of `buildSites` chooses another folder). It is never inside the output, so it is not deployed. The folder is ignored by git.

```json
{
  "reportVersion": 1,
  "errors": [{ "site": "workshop", "file": "content/journal/foo/index.md", "line": 12, "column": 5, "message": "broken link '../bar/'" }],
  "warnings": [{ "site": "workshop", "message": "content/journal/foo/index.md: cover: \"x.jpg\" does not exist; using a generated card" }],
  "exactLocations": [{ "site": "workshop", "file": "content/journal/mountain-weekend.md", "images": 1 }],
  "largeAnimations": [{ "site": "workshop", "file": "content/home.md", "source": "content/spin.gif", "bytes": 6291456, "threshold": 5242880, "video": true, "reason": null }],
  "info": [{ "site": "workshop", "message": "6 post(s), 12 page(s) built" }]
}
```

`errors` fail the build, `warnings` are worth fixing, `exactLocations` lists the posts and other pages whose published images, local videos or GPX tracks carry exact positions (page file, image count and, for pages with such videos or tracks, `videos` and `tracks` counts; see [Maps and GPX tracks](maps.md#exact-locations) and [Location and camera metadata](location-policy.md#what-the-build-does-with-the-decision)), `largeAnimations` lists each use of an animation over `images.animationToVideoBytes`, converted to video or not, with the reason (see [Large animations become videos](images.md#large-animations-become-videos)), and `info` is for the record. The report is written whether the build succeeds or fails. In code, `Report`, `ReportError` and `formatIssue` from `src/report.js` are the same pieces later checks use to report their findings.
