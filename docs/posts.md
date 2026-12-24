# Posts

A blog is a directory of posts (the `dir` of a blog in [`coffer.yaml`](configuration.md)). coffer finds the posts, reads their front matter and decides which of them are published.

## Where posts live

A post is either a folder or a single file:

```
blog/
  first-walk/          a folder post: text and images together
    index.md
    cover.jpg
    photo-1.jpg
  quick-note.md        a single-file post
```

- The **slug**, the last segment of the post's URL, is the folder name (`first-walk`) or the file name without `.md` (`quick-note`). It never comes from the date or the tags, so changing either never moves the post.
- A slug is made of letters of any script, digits, `.`, `_` and `-`, and starts with a letter or a digit. Cyrillic slugs are fine.
- Slugs must be unique within a blog, ignoring case. A folder `a/` with `a/index.md` next to a file `a.md` is an error that names both files.
- Everything else in the blog directory is ignored: names starting with a dot, files that do not end in `.md`, and folders without an `index.md`. Every other `.md` file is a post, so keep notes that are not posts outside the blog directory.

## Front matter

Every post starts with YAML between two `---` lines:

```markdown
---
title: A walk in the hills
date: 2024-05-01
tags: [hiking/alps, photography]
summary: Two days, one tent.
series: alps
seriesPosition: 1
---

The text of the post.
```

| Key              | Required | Meaning                                                                                                     |
| ---------------- | -------- | ----------------------------------------------------------------------------------------------------------- |
| `title`          | yes      | Non-empty string. Quote it if it would otherwise be read as another YAML type (`"2024"`).                   |
| `date`           | yes      | `YYYY-MM-DD`, or `YYYY-MM-DD` and a time, see below.                                                         |
| `tags`           | no       | List of tags. A tag is a slash path such as `woodworking/boxes`. Stored lowercase, without duplicates.      |
| `summary`        | no       | Short text for lists, feeds and link previews.                                                              |
| `index`          | no       | `summary` or `full`: whether the blog index, tag and series pages show this post as a summary or in full. Without it the blog's `index` setting applies. A post with `index: summary` and no `summary` shows its title and meta only. With `full` the list shows the whole body, as the post page does, one heading level lower and with ids that start with the slug. Any other value fails the build and the message names the post. See [Configuration](configuration.md). |
| `cover`          | no       | Cover image: a path beside the post (JPEG, PNG, WebP, GIF or HEIC; it is resized like any image, see [Images](images.md)), or a URL. |
| `series`         | no       | Slug of the series the post belongs to, such as `alps`; stored lowercase. See [Series](series.md).          |
| `seriesPosition` | no       | Whole number that puts the post ahead of the unnumbered ones, by value. Needs `series`; see [Series](series.md). |
| `lang`           | no       | Language of the post, a BCP 47 tag such as `ru`. It sets the typography locale and the `lang` attribute of the post's `<article>` when it differs from the page. Default: the blog's `lang`, then the site's. See [Typography](typography.md). |
| `typography`     | no       | Typography settings for this post (`enabled`, `locale`, `hanging`, `hangLines`, `initials`, `headings`, `widows`, `feeds`, `dashStyle`, `keep`). `typography: false` turns typography off for the post. See [Typography](typography.md#settings). |
| `draft`          | no       | `true` keeps the post out of the published site. Default `false`.                                           |
| `aliases`        | no       | List of old slugs that redirect permanently to this post; see [URLs](urls.md).                              |
| `projects`       | no       | List of project slugs the post is about, such as `[kerfcalc]`, as an alternative to carrying the project's tag. The post then gets the project's block, badge and place in its feed. A slug that no project has fails the build and the message names the post. See [Posts about a project](projects.md#posts-about-a-project). |
| `location`       | no       | Image location policy for this post (`strip`, `coarse` or `keep`), overriding the site and tag settings. See [Location and camera metadata](location-policy.md). |
| `camera`         | no       | Camera metadata policy for this post (`strip` or `keep`). See [Location and camera metadata](location-policy.md). |
| `tracks`         | no       | The GPX files of this post, as a list of file names beside the post, each either a name or `{ file, title }`. Without it every `*.gpx` file in a post folder is a track. `tracks: []` publishes none. See [Maps and GPX tracks](maps.md). |
| `images`         | no       | Mapping of image paths to `{ location, camera }` overrides for single images, for example `images: { IMG_1.jpg: { location: strip } }`. See [Location and camera metadata](location-policy.md). |
| `map`            | no       | `false` suppresses the map of the post, `::map` directives included. Without it, a map appears when the post has a track or a photo with a published position, at the end of the text or where a `::map` directive stands. `true` changes nothing: a map is never made from nothing. See [Maps and GPX tracks](maps.md#the-map). |

`slug` is also accepted and changes nothing: the slug is the folder or file name. A key that a plugin adds to posts is known too.

Any other key gives a warning, in drafts and scheduled posts also, and is ignored. It often is a misspelt key:

```
content/blog/first-walk/index.md: sumary: unknown front-matter key; it is ignored
```

### Tags

Each tag is split at `/` into segments; every segment is trimmed and lowercased, and none may be empty. `Hiking/Alps`, ` hiking / alps ` and `hiking/alps` are the same tag. A segment becomes part of a URL, so it is made of letters, digits, spaces, `.`, `_` and `-` and starts with a letter or a digit. In the address, `-` stands for the spaces between words: `sharp things` and `sharp-things` are the same tag. A tag with an empty or unusable segment (`""`, `a//b`, `/a`, `a/`, `a?b`, `a/../b`) is an error.

Tags form a tree with a page per tag; see [Tags](tags.md).

### Dates

- `2024-05-01` means 00:00 on that day in the site's `timezone`.
- `2024-05-01T18:30` (or with a space instead of `T`, and optional seconds) is that time in the site's `timezone`.
- A trailing `Z` or an offset such as `+03:00` states the time zone explicitly and overrides the site's.
- The value must be a real calendar date and time. A date written without quotes stays text in coffer's YAML reading, so `date: 2024-05-01` needs no quoting.

## Errors

Problems are collected over the whole blog and reported together. Each line starts with the path of the file and names the field:

```
/site/blog/first-walk/index.md: title: is required
/site/blog/quick-note.md: date: must be a date (YYYY-MM-DD) or a date and time (YYYY-MM-DDTHH:MM)
/site/blog/old.md: tags[1]: "a//b" must be a slash separated path whose segments are made of letters, digits, spaces, ".", "_" and "-"
```

Missing or unclosed front matter, YAML syntax errors (with the line), wrong types, unusable slugs and duplicate slugs are all reported this way.

## Which posts are published

A post is published when it is not a draft and its date is not after "now". In **preview mode** (`drafts`), every post is included, drafts and future-dated posts alike, and each one is marked with a banner: "Draft" or "Scheduled for {date}". `coffer dev` builds in preview mode and reloads the pages when you save (see [Authoring](authoring.md)); `coffer new` creates a draft post.

"Now" is decided once per run:

1. the `--now` option, if given;
2. otherwise the environment variable `COFFER_NOW`;
3. otherwise the clock.

Both give a date or a date and time in the format above (a value without an offset is read in the site's `timezone`). Tests set `COFFER_NOW` so that results do not depend on the day they run.

A post dated exactly "now" is published. Future-dated posts therefore appear on the first build after their date; the scheduled rebuild of a site is what makes that happen without anyone doing anything.

## From code

```js
import { discoverPosts, isPublished, resolveNow } from 'coffer';

const now = resolveNow({ flag: options.now, env: process.env, timezone: site.timezone });
const posts = discoverPosts(blog.dir, { timezone: site.timezone });
const published = posts.filter((post) => isPublished(post, { now, drafts: false }));
```

`discoverPosts` returns the posts newest first (ties by slug) and throws a `PostError` whose `errors` lists every problem.
