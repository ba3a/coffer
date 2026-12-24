# Location and camera metadata

Photos carry more than pixels: a phone records where a picture was taken, a camera records its model, lens and settings. coffer decides, for every image of every post, what happens to both. The `location` setting also applies to local videos (see [Videos](#videos)). This page describes the settings and how coffer chooses between them; what the files finally contain is described in [Images](images.md).

## The two settings

The settings are independent. A decision about the location says nothing about the camera, and each is resolved separately for every image.

| Setting    | Values                    | Meaning                                                                                                   |
| ---------- | ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `location` | `strip`, `coarse`, `keep` | `strip` removes the position and never shows it. `coarse` rounds it to roughly a kilometre, in the file and on a map. `keep` publishes it exactly. |
| `camera`   | `strip`, `keep`           | Whether camera make and model, lens and exposure settings stay in the published image.                    |

For `location`, the values run from the strictest to the most permissive: `strip`, then `coarse`, then `keep`. For `camera`, `strip` is the stricter value.

## Where a setting can be given

From the least to the most specific:

1. **The site**, in `coffer.yaml`: `location.default` and `location.camera`. Both default to `strip`. See [Configuration](configuration.md).
2. **A tag**, in the blog's `tags.yaml`: `location` and `camera` on a tag entry. See below.
3. **A post**, in its front matter: `location` and `camera`.
4. **An image**, in the post's `images` map in the front matter.

For each setting, the most specific level that gives a value wins. That includes a level that is more permissive than a less specific one: a post that says `location: keep` is published with exact locations even if its tag says `strip`. Naming a policy for a post or an image is an explicit choice, and coffer takes it as one. The build report lists the posts that publish exact locations, so a mistake is easy to see before you push.

### Tags

A setting on a tag covers the tag's whole subtree. With this `tags.yaml`

```yaml
hiking:
  location: keep
hiking/private:
  location: strip
```

the tags `hiking` and `hiking/alps/day-2` publish exact locations, while `hiking/private` and `hiking/private/garden` do not. For a given tag, the nearest entry on the way up to the root that has the setting applies, whether it is stricter or more permissive than the entries above it. A tag with no entry on its way up has no tag-level opinion and does not hold back the others.

A post usually has several tags. Each tag yields a value (or none); when the values differ, **the strictest wins**. A post tagged `hiking` (keep) and `hiking/private` (strip) is published with `strip`. Settings are compared one by one, so the location of such a post can come from one tag and its camera policy from another.

Only the post and image levels can override this: a tag-level conflict is always settled in favour of privacy.

### Posts

```yaml
---
title: A day in the valley
date: 2025-07-12
tags: [hiking/alps]
location: coarse
camera: keep
---
```

### Images

To treat one image differently, list it in the post's `images` map. The key is the image's path as the post refers to it, and the value holds `location`, `camera` or both:

```yaml
---
title: A day in the valley
date: 2025-07-12
tags: [hiking/alps]
images:
  IMG_1043.jpg:
    location: strip
  photos/summit.heic:
    location: keep
    camera: keep
---
```

- The key matches the path written in the Markdown (`![...](IMG_1043.jpg)`), ignoring a leading `./`, the direction of the slashes and percent escapes (`my%20photo.jpg` matches `my photo.jpg`). Names are case sensitive.
- A key that is a bare file name (`IMG_1043.jpg`) also matches an image of that name in a sub-folder of the post. A key with a folder (`photos/summit.heic`) names exactly that image.
- An image can set only one of the two settings; the other one comes from the post, the tags or the site.
- A key that no image of the post uses is not an error, but its values are still checked.

The map is used rather than an attribute after the image (`![...](a.jpg){location=keep}`) because Markdown has no such syntax and every extension for it breaks in some other tool, such as the GitHub preview used when writing from a phone. Keeping the exceptions together in the front matter also makes them easy to review.

## What is checked

A value that the setting does not accept (`camera: coarse`, `location: Keep`, a misspelt `locaton` key inside an `images` entry) fails the build with the file and the key, rather than publishing the image with a policy the author did not intend:

```
journal/trip/index.md: images.IMG_1043.jpg.location: must be one of: strip, coarse, keep
```

Values of `tags.yaml` and the site configuration are checked for every entry, whether or not a post uses it.

## For people extending coffer

`createPolicyResolver({ site, tags, tagsFile })` in `src/images/policy.js` returns a function `(post, image) => policy`. The policy has two entries, `location` and `camera`, each `{ value, source }`, where `source` is `{ level, origin }`:

| `level`  | `origin`                                                                         |
| -------- | -------------------------------------------------------------------------------- |
| `site`   | `null`                                                                           |
| `tag`    | The path of the `tags.yaml` entry that carries the setting (an ancestor of the post's tag, or the tag itself). Where several tags give the strictest value, the first in the post's tag order. |
| `post`   | The path of the post's file.                                                     |
| `image`  | The key in the post's `images` map.                                              |

`describeSource(source)` turns a source into words for a report. The module reads no files and changes no images; the pipeline applies the decision.

## What the build does with the decision

The build resolves the policy of every image of every post, of the cover and of the home page, and gives it to the image pipeline, which applies it to the viewer JPEG and to the full-resolution downloads of a game's press kit (see [What the files carry](images.md#what-the-files-carry)). A project page has no tags or front matter, so the site's settings apply to its pictures and downloads. The WebP variants never carry metadata.

- A wrong value fails the build with the file and the key, as above. The images are then published without any metadata, so the other problems of the build are still reported.
- An entry of a post's `images` map that no image of the post uses is a warning: `journal/trip/index.md: images: "IMG_1043.jpg" matches no image of the post`. A misspelt file name would otherwise leave the image with the policy of the post.
- The build report lists the **posts that publish exact locations**, with the number of images in each whose published file carries the exact position (in `.coffer/report.json` as `exactLocations`), and `coffer build` prints the list after every build:

  ```
  Posts publishing exact locations (1)
    content/journal/mountain-weekend.md: 1 image(s)
  ```

  Without such a post it prints `Posts publishing exact locations: none`. Only images that really have a position count: a post with `location: keep` whose photos have none is not listed.
- The manifest records each image's policy and the coordinates it publishes, see [Images](images.md#the-manifest). `coffer check` reads back the images that the manifest lists under `images` and the press kit downloads, and fails when they do not match, see [Checking a finished build](checks.md). For the files that coffer copies as they are, see below.

## Files that are copied as they are

Some files reach the output without the image or video pipeline: the `assets` folder of a theme or a plugin, a project's brand files and fonts, documentation references, SVG files and the files that a plugin writes itself. The last step of a build reads each of them. It fails the build when one holds a location that the site's `location.default` does not allow:

```
assets/shed.jpg: this published file holds a location. coffer copies it as it is: remove the location from its source (or replace a damaged file), or set location: { default: keep } on the site
```

- The check reads photos, videos, XMP in any picture or SVG, and pictures inside an SVG, CSS or HTML file as a `data:` address. A file whose metadata cannot be read fails too.
- With `coarse`, a photo or video passes when its position is already rounded. A position in XMP fails.
- With `keep`, nothing is checked. The levels below the site (tag, post, image) do not apply to these files.
- coffer changes none of these files, so nothing is lost without your knowledge.
- The check covers location only. Camera data in these files and in videos stays.

## Videos

The `location` setting applies to every local video (`::video` with an `.mp4` or `.webm` file, and a project's trailer), at the same levels as for an image: the site, the tags, the post, and the post's `images` map. The key of a video in the map is its path as the directive writes it:

```yaml
---
title: A walk
date: 2025-07-12
images:
  clips/walk.mp4:
    location: keep
---
```

- `strip` removes the position from the file, `coarse` rounds it to two decimals and drops the altitude, and `keep` leaves it. coffer changes only the location data, in place; the rest of the file stays as it is. A video that needs no change is published byte for byte.
- If coffer cannot apply the policy, for example because the file cannot be read or a position is in a place that it cannot rewrite, the build fails and names the file and the reason.
- One file that two texts of one page folder would publish under two policies fails the build.
- The build report counts the videos that publish an exact position beside the images: `content/journal/walk.md: 1 image(s), 1 video(s)`.
- The `camera` setting does not apply to videos: coffer does not change camera data in a video.
- The manifest lists each published video under `videoFiles` with its location policy (`policy.location`) and the position it carries (`gps`). `coffer check` reads each file back and fails when it carries more location data than its policy allows or a position other than the recorded one. The message does not show coordinates.
