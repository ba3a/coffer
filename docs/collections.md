# Collections

A collection is a content type without code: a gallery, a portfolio, a reading list. You describe the fields of its items in `coffer.yaml`. coffer builds a page for each item and an index of them. For things with prices, use a [catalog](catalogs.md).

The [example site](../README.md) has a collection of this kind, a gallery of photographs. This is its part of `example/coffer.yaml`:

```yaml
sites:
  - id: workshop
    contentDir: content
    collections:
      - id: gallery
        dir: content/gallery
        prefix: photos
        title: Photographs
        item:
          fields:
            - { key: title, type: string, required: true }
            - { key: date, type: date, required: true }
            - { key: place, type: string }
            - { key: picture, type: image, required: true }
        sort: { by: date, order: desc }
        index: { pageSize: 24 }
        feed: true
        search: true
        nav: true
```

Each item of the gallery is a folder with its text and its picture:

```text
content/gallery/
  walnut-box-lid/
    index.md
    lid.jpg
  crooked-spoon/
    index.md
    spoon.jpg
  three-legged-stool/
    index.md
    stool.jpg
```

`npm run example` builds it. The index is at `/photos/`, and the folder `walnut-box-lid` gives the page `/photos/walnut-box-lid/`. The pictures are made by `example/scripts/make-photos.js`.

## Keys

| Key | Default | Description |
| --- | --- | --- |
| `id` | required | Name of the collection: letters, digits, `.`, `_` and `-`. |
| `dir` | `{contentDir}/{id}` | Folder of the items, inside the content directory, also with links followed. A written value is relative to `coffer.yaml`. |
| `prefix` | the `id` | Address of the index; items are below it. Not empty. |
| `title` | the `id` | Title of the index page, the feed and the navigation entry. |
| `item.fields` | required | The fields of the front matter of an item, see [Fields](#fields). |
| `item.body` | `optional` | Whether an item has Markdown below its front matter: `required`, `optional` or `none`. A text below the front matter fails the build with `none`. |
| `sort` | `{ by: title, order: asc }` | Order of the index. `by` names a field of type `string`, `date`, `datetime` or `number`; `order` is `asc` or `desc`. Items with the same value are in the order of their slugs. Items without a value come last. |
| `index.pageSize` | none | Splits the index into pages, with the addresses of a paginated blog index. No item can then have the slug `page`. |
| `drafts` | `true` | Leaves items with `draft: true` out of production builds. With `false`, production builds publish them. |
| `feed` | `false` | An Atom feed at `/{prefix}/feed.xml`, see [Feed](#feed). Needs a `sort.by` field of type `date` or `datetime`. |
| `search` | `false` | Adds the items to the full-text index, see [Search](#search). |
| `nav` | `false` | Adds an entry to the navigation, see [Navigation](#navigation). |

An unknown key fails the build. Two collections cannot have the same `prefix`, also with a different letter case. A prefix cannot be a name that coffer writes, such as `assets` or `img`. `disable: [collections]` turns all collections off (see [Configuration](configuration.md#disable)).

## Items

An item is `{dir}/{slug}.md` or `{dir}/{slug}/index.md`, as a post is. The slug is the folder or file name and follows the rules of post slugs. The item is at `/{prefix}/{slug}/`.

This is `content/gallery/walnut-box-lid/index.md` of the example:

```markdown
---
title: The lid of the walnut box
date: 2025-05-18
place: The shed
picture: lid.jpg
---

The knob is a brass button from my grandmother's tin.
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
| `of` | The type of the items of a `list`, `string` by default. Not `list`, `markdown`, `image` or `amounts`. |
| `name` | The label as plain text, such as `Care and use`. It wins over `label`. |
| `label` | A [UI string](themes.md) key for the label. Without `name` and `label` the label is the key with a capital letter. |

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
| `amounts` | Names with a number each, such as `{ Lid: 3, Engraving: }`. The number may be missing. | A list of names and numbers, in the order of the file. |

A wrong value or a missing required value fails the build. An unknown front-matter key gives a warning. Each message names the file and the key.

A name in `amounts` must not be empty and must have a character that is not a digit: `12` is wrong, `12 cm` is right. In the editor, `amounts` are lines of `name: number`. The last colon divides them, so `Box: large: 12` is the name `Box: large` with the number 12.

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

The templates are `collection-index.njk` and `collection-item.njk`. A theme replaces them as it does [other templates](themes.md). For one collection, a theme can add `collections/{id}/index.njk` and `collections/{id}/item.njk`; they win over the generic templates. Such a template can extend the generic one:

```njk
{% extends "collection-item.njk" %}
{% block body %}<div class="gallery-text">{{ page.content | safe }}</div>{% endblock %}
```

| Template | Variables | Blocks |
| --- | --- | --- |
| `collection-index.njk` | `collection` (`id`, `title`, `url`), `items` (`url`, `title`, `date`, `picture`), `pagination`, `pageFeed` | `heading`, `feed_link`, `item`, `pagination` |
| `collection-item.njk` | `collection`, `item` (`slug`, `url`, `title`, `date`, `draft`, `unpublished`), `fields` (`key`, `type`, `label`, and `value`, `html` or `items`), `searchable`, `page.content` (the body) | `fields`, `body` |
| `collection-feed-entry.njk` | `fields`, `body`: the content of a feed entry, with addresses as written | none |

The file `collection-fields.njk` has the macros that show a field. It uses those of `item-fields.njk`.

## Editor

[`coffer dev --edit`](editor.md#collection-items) lists, creates, edits and publishes the items of each collection.

## Feed

With `feed: true`, `/{prefix}/feed.xml` is an [Atom feed](feeds.md) of the published items, newest first, up to `feeds.limit`. An entry has the title of the item, its fields and its body. Its date is the value of the `sort.by` field.

- A draft or a scheduled item is never in the feed, also not in a preview.
- A published item without a value of `sort.by` fails the build.
- No item can have the slug `feed.xml`.
- Every page of the site lists the feed in its head. The pages of the collection list it first, and the index shows a link to it.
- Only the `date` field schedules an item. A future date in another `sort.by` field does not hold an item back.

## Search

With `search: true`, the [full-text index](full-text-search.md) holds the published items, with the filter `collection` = the id. The search page of a blog shows the posts of that blog only, so it shows no item. The default theme has no search page for a collection: a theme can search the index with the filter.

A theme that replaces the item template as a whole must keep `data-pagefind-body` and `data-pagefind-filter="collection:{{ collection.id }}"` on the element that holds the text. Without them the item can be left out of the index.

## Navigation

With `nav: true`, the navigation has an entry with the `title` of the collection, which leads to its index. It comes after the blogs and the CV, and before the [catalogs](catalogs.md) and the search entries. Entries of several collections are in the order of `collections`.
