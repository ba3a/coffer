# Collections

A collection is a content type without code: a gallery, a portfolio, a reading list. You describe the fields of its items in `coffer.yaml`. coffer builds a page for each item and an index of them.

```yaml
sites:
  - id: workshop
    collections:
      - id: gallery
        prefix: photos
        title: Photographs
        item:
          fields:
            - { key: title, type: string }
            - { key: date, type: date }
            - { key: picture, type: image, required: true }
            - { key: place, type: string }
        sort: { by: date, order: desc }
        index: { pageSize: 24 }
```

## Keys

| Key | Default | Description |
| --- | --- | --- |
| `id` | required | Name of the collection: letters, digits, `.`, `_` and `-`. |
| `dir` | `{contentDir}/{id}` | Folder of the items, inside the content directory, also with links followed. A written value is relative to `coffer.yaml`. |
| `prefix` | the `id` | Address of the index; items are below it. Not empty. |
| `title` | the `id` | Title of the index page. |
| `item.fields` | required | The fields of the front matter of an item, see [Fields](#fields). |
| `item.body` | `optional` | Whether an item has Markdown below its front matter: `required`, `optional` or `none`. A text below the front matter fails the build with `none`. |
| `sort` | `{ by: title, order: asc }` | Order of the index. `by` names a field of type `string`, `date`, `datetime` or `number`; `order` is `asc` or `desc`. Items with the same value are in the order of their slugs. Items without a value come last. |
| `index.pageSize` | none | Splits the index into pages, with the addresses of a paginated blog index. No item can then have the slug `page`. |
| `drafts` | `true` | Leaves items with `draft: true` out of production builds. With `false`, production builds publish them. |
| `feed`, `search`, `nav` | `false` | Not built yet: `true` fails the build. `feed: true` needs a `sort.by` field of type `date` or `datetime`. |

An unknown key fails the build. Two collections cannot have the same `prefix`, also with a different letter case. A prefix cannot be a name that coffer writes, such as `assets` or `img`. `disable: [collections]` turns all collections off (see [Configuration](configuration.md#disable)).

## Items

An item is `{dir}/{slug}.md` or `{dir}/{slug}/index.md`, as a post is. The slug is the folder or file name and follows the rules of post slugs. The item is at `/{prefix}/{slug}/`.

```markdown
---
title: Morning on the ridge
date: 2026-03-04
picture: ridge.jpg
place: North ridge
---

Text about the picture.
```

`title`, `date`, `draft` and `slug` mean what they mean for posts. `date` has this meaning only in a collection with a `date` field:

- Each item needs a `title`.
- With a `date` field, an item with a `date` in the future is not built until that date (see [Scheduled rebuilds](scheduling.md)).
- A draft is built only in a preview (`--drafts` and `coffer dev`).
- `draft` is always allowed. `slug` is always allowed, and the folder or file name still gives the address.

A link to the Markdown file of an item becomes the address of its page, from any text of the site.

## Fields

```yaml
- { key: kind, type: enum, values: [oil, ink], required: true, default: ink, label: gallery.kind }
```

| Member | Description |
| --- | --- |
| `key` | Required. The front-matter key: letters, digits and `_`, starting with a letter. |
| `type` | Required. One of the types below. |
| `required` | An item without a value fails the build. |
| `default` | The value of an item that has none. |
| `values` | The values of an `enum`. |
| `of` | The type of the items of a `list`, `string` by default. Not `list`, `markdown` or `image`. |
| `label` | A [UI string](themes.md) key for the label. Without it the label is the key with a capital letter. |

| Type | Value | On the page |
| --- | --- | --- |
| `string` | Text. | As written. |
| `text` | Text with several lines. | Paragraphs and line breaks. |
| `markdown` | Markdown. | Rendered as the body of a post. |
| `date` | `YYYY-MM-DD`. | A date. |
| `datetime` | A date and time, in the time zone of the site when it has no offset. | A date and time. |
| `number` | A number. | As written. |
| `boolean` | `true` or `false`. | "Yes" or "No". |
| `url` | An address that starts with `https://`, `http://`, `mailto:` or `/`. | A link. |
| `image` | A path of a picture, relative to the item. | The picture, as a picture of a post. |
| `file` | A path of a file, relative to the item. | A download link. |
| `enum` | One of `values`. | As written. |
| `list` | A list of values of the type `of`. | A list. |

A wrong value or a missing required value fails the build. An unknown front-matter key gives a warning. Each message names the file and the key.

The key `more` is taken by the editor. A field `title` or `slug` must be of type `string`, `date` of type `date` or `datetime`, and `draft` of type `boolean`.

## Media

The pictures and videos of the body, of `markdown` fields and of `image` fields are published as those of a [post](images.md). The [location and camera policy](location-policy.md) of the site applies; items have no `location`, `camera` or `images` setting of their own.

The files of `file` fields are published beside the item page, under names of lower-case letters, digits and `-`:

- A JPEG, PNG, WebP, GIF or HEIC picture is written again at full size, with the metadata that the policy allows. HEIC becomes JPEG.
- An MP4 or WebM video (`.mp4`, `.webm`) is published under the location policy, as a video of a post.
- Any other photo or video fails the build, because coffer cannot remove its location and camera data. It is copied only when the site keeps both. coffer knows a photo or video by its content, also under another name, and by its extension. Examples: TIFF, AVIF, camera raw, MOV, MKV, a JPEG named `.jfif`, and every file of the MP4 family without `.mp4`, also M4A audio.
- A Markdown file (`.md`) fails the build, because it can be the source of a draft.
- Any other file is copied unchanged. coffer does not look inside it, for example inside a PDF or a ZIP archive. An SVG file that can run a script fails the build.

`coffer check` does not read back the pictures of `file` fields.

Every picture and file of an item must be inside the folder of the collection, with links followed. An item folder that is a link to outside fails the build.

## Pages

The index is at `/{prefix}/`. It shows each item with its title, its date and the picture of the first `image` field. An item page shows each field that has a value, in the order of `item.fields`, then the body. Each item has a title card for link previews and an entry in the sitemap. The manifest lists the collections under `collections`.

The templates are `collection-index.njk` and `collection-item.njk`. A theme replaces them as it does [other templates](themes.md):

| Template | Variables | Blocks |
| --- | --- | --- |
| `collection-index.njk` | `collection` (`id`, `title`, `url`), `items` (`url`, `title`, `date`, `picture`), `pagination` | `heading`, `item`, `pagination` |
| `collection-item.njk` | `collection`, `item` (`slug`, `url`, `title`, `date`, `draft`, `unpublished`), `fields` (`key`, `type`, `label`, and `value`, `html` or `items`), `page.content` (the body) | `fields`, `body` |
