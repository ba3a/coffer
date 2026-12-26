# Plugins

A plugin is one folder with one entry module. It adds a feature to a site: it reads its settings and files, claims addresses and writes pages. The features of coffer are plugins too: `blogs`, `home`, `projects`, `cv`, `collections` and `catalogs`.

> **A plugin is code that runs with your rights.** It can read, change and delete your files, and it can use the network. It runs in the build, in `coffer dev` and in every other command that reads `coffer.yaml`, the git hooks included. Commands that only list commands load it too: `coffer`, `coffer help`, `-h`, `--help` and a mistyped command. They find `coffer.yaml` in the working folder or a parent folder. Add only a plugin that you trust.

**The plugin API is experimental.** A release can change it, and the changelog says so. `apiVersion` stays `1` until the API is stable.

## Turning plugins on and off

A built-in plugin needs no `plugins` entry. Its trigger turns it on for a site:

| Plugin | Turned on by | Instances |
| --- | --- | --- |
| `blogs` | the site key `blogs` | one for each blog; the id is the blog's `id` |
| `home` | always | one |
| `projects` | the site key `projects` | one for each [section](projects.md#several-sections) |
| `cv` | the file `cv.yaml` in the content folder | one |
| `collections` | the site key `collections` | one for each [collection](collections.md) |
| `catalogs` | the site key `catalogs` | one for each [catalog](catalogs.md) |

An external plugin is turned on by the site key equal to its `name`, or on every site with `trigger: 'always'`. The site key [`disable`](configuration.md#disable) turns off any plugin.

An **instance** is one configured use of a plugin on a site. A plugin with `instances: 'one'` has one, with the plugin name as its id, and its key is a mapping. A plugin with `instances: 'many'` takes a list; each entry has a unique `id` of letters, digits, `.`, `_` and `-`. With `shortForm: true`, the key can also be one mapping. Each instance has its own context, options, claims, services and cache folder.

## Loading a plugin

The top-level key [`plugins`](configuration.md#plugins) lists external plugins. An entry is a path that starts with `./` or `../` (a folder with `index.js`, or a `.js` file), or a package name. coffer resolves it from the folder of `coffer.yaml` and loads nothing else.

**Peer dependency.** A plugin lists `coffer` as a peer dependency and imports the API from `coffer/plugin`, so that the plugin and the site use one copy of coffer. A plugin that uses another copy fails to load. A plugin from a local path needs `coffer` in the `node_modules` of the site, where Node finds it from the plugin's folder.

- coffer loads a plugin synchronously: it cannot use a top-level `await`, and a package needs an export that `require()` can use.
- coffer reads the code of a plugin once. Restart `coffer dev` after you change a plugin.

## Writing a plugin

The sample plugin `bookshelf` is the worked example. It is in `test/fixtures/plugins/bookshelf/` of the coffer repository and imports only `coffer/plugin`. It builds a page for each book of a folder, a list, a feed and a catalogue; it marks posts about a book; and it has a command, dev routes and an editor kind.

Copy the folder to `plugins/bookshelf` of a site, then write:

<!-- bookshelf: site -->
```yaml
plugins: [./plugins/bookshelf]
sites:
  - id: workshop
    baseUrl: https://example.org
    title: Workshop
    blogs:
      - { id: notes, dir: content/notes, prefix: notes, title: Notes }
    bookshelf: { dir: content/books, nav: true }
```

A book is `content/books/{slug}.md` with `title`, `added` and, optionally, `author` and `draft`. A post names a book with `book: {slug}`.

### The definition

The default export of `index.js` is the result of `definePlugin`:

<!-- bookshelf: index.js -->
```js
export default definePlugin({
  name: 'bookshelf',
  apiVersion: 1,
  instances: 'one',
  keys: ['bookshelf'],
  postKeys: ['book'],
  uses: [{ name: 'posts', optional: true }],
  surfaces: { book: {} },
  templates: './templates',
  i18n: './i18n',
  assets: './assets',
```

`uses` names the service `posts` of the blogs. It is optional, so the bookshelf also works on a site with no blog. `postKeys` names the key that the plugin adds to posts.

### The settings

`config` checks the value of the site key and returns the options of the instance. It reports each problem with a key path below the entry:

<!-- bookshelf: config.js -->
```js
export function config(raw, ctx) {
  const entry = raw ?? {};
  const { problems, paths } = ctx;
  rejectUnknownKeys(entry, ['dir', 'prefix', 'title', 'nav'], '', problems);
  const dir = readPath(entry, 'dir', '', paths.configDir, problems) ?? join(paths.contentDir, 'books');
```

### Discover

`discover` reads the files, claims the prefix, registers link targets and extends the posts:

<!-- bookshelf: books.js -->
```js
  for (const posts of ctx.services.extend('posts')) {
    posts.frontMatter.add({
      key: 'book',
      type: 'string',
      label: 'bookshelf.field',
      validate: (/** @type {unknown} */ value) =>
        typeof value === 'string' && !books.some((book) => book.slug === value) ? `there is no book "${value}"` : undefined,
    });
  }
```

### Prepare and pages

`prepare` renders each text through the surface `book`, so that pictures, videos and links work as in a post:

<!-- bookshelf: pages.js -->
```js
    const page = ctx.images.pageImagesOf(book.file);
    const media = ctx.media.forText('book', { lookup: ctx.media.contentLookup(book.file), pageUrl: book.url, page });
    texts.set(book.slug, await ctx.media.renderText('book', book.body, media, { file: book.file, startLine: book.bodyLine }));
```

`pages` claims each address before it writes it:

<!-- bookshelf: pages.js -->
```js
    ctx.urls.claim(book.url, { source: book.source, type: 'book' });
    ctx.output.page({
      url: book.url,
      type: 'book',
      template: 'bookshelf/book.njk',
```

The files of `templates/` have the names `bookshelf/{file}`. A site theme replaces one at `theme/templates/bookshelf/book.njk`, and can extend the original with `{% extends "coffer:bookshelf/book.njk" %}`. The strings of `i18n/{lang}.yaml` get the prefix `bookshelf.`; the files of `assets/` are at `/assets/bookshelf/`.

### The rest

| File | Shows |
| --- | --- |
| `books.js` | The slot `post.after-body`: a box on each post about a book. |
| `index.js` | The `nav` and `core.feeds` slots. |
| `pages.js` | A feed, a manifest key, `rebuildAt`, and in `finish` a file and a `build-info.json` key. |
| `command.js` | `coffer bookshelf import <file>`. |
| `dev.js` | `GET` and `POST /__coffer/bookshelf/books`. |
| `editor.js` | The editor kind `book`. |

## API reference

Everything here is an export or a member of `coffer/plugin`.

### `definePlugin`

`definePlugin(definition)` checks the shape and returns a frozen `Plugin`. The argument is a `PluginDefinition`. An unknown field or a wrong value throws `PluginError`.

| Field | Meaning |
| --- | --- |
| `name` | Required. `[a-z][a-z0-9-]*`, unique among loaded plugins. |
| `apiVersion` | Required. A version of `PLUGIN_API_VERSIONS`. Another one fails: `plugin "{name}" is written for plugin API {version}; this coffer supports {versions}`. |
| `instances` | Required. `'one'` or `'many'`. |
| `shortForm` | For `'many'`: the key can also be one mapping. |
| `keys` | The one site key of the plugin. An external plugin owns the key equal to its name, and `keys` can only say so. |
| `trigger` | `'key'` (default) or `'always'`. |
| `postKeys` | Front-matter keys that the plugin adds to posts. A key that is added and not named here fails the build. A named key gives no warning while the plugin is disabled. |
| `provides` | Names of the services it provides. |
| `uses` | A list of `ServiceUse`: `{ name, optional }`. A required service that no enabled plugin provides fails the build. |
| `extensions` | For a provided service, `(ctx) => object`: its extension points, one object for each instance. |
| `extendedBy` | The plugins whose `discover` runs before this one, so that their extensions are in time: a list of names, or `'*'`. |
| `surfaces` | `{ [id]: SurfaceOptions }`, see [Surfaces](#surfaces). |
| `templates`, `i18n`, `assets` | Folders, relative to the module. |
| `slots` | `{ [name]: (data, ctx) => ... }`, see [Slots](#slots). |
| `commands` | `{ [name]: PluginCommand }`, see [Commands](#commands). |
| `dev` | `{ routes(router, ctx) }`, see [Dev routes](#dev-routes). |
| `editor` | `{ kinds, redirect }`, see [Editor API](#editor-api). |
| `config`, `configAll`, `discover`, `prepare`, `pages`, `finish` | The hooks. |

`urlKeys`, `docsSources` (internal) and a function as `trigger` are for built-in plugins only.

### Hooks

Each hook is optional. A `PluginHook` gets `ctx` and can be async. `config` and `configAll` cannot.

| Hook | What an instance does |
| --- | --- |
| `config(raw, ctx)` | Checks the value of its key, or of one list entry, and returns its options. `raw` is `undefined` for a plugin with `trigger: 'always'` and no key. |
| `configAll(entries, ctx)` | Checks rules between entries. Each entry is `{ id, path, options }`. It runs when every entry is valid. |
| `discover(ctx)` | Reads its sources, claims prefixes, registers link targets and watched paths, extends services. |
| `prepare(ctx)` | Renders texts, resolves pictures, provides services. |
| `pages(ctx)` | Claims addresses and writes pages, feeds and files. |
| `finish(ctx)` | Runs after every page is written. It can write more files. |

Each phase runs for every instance before the next phase starts. A provider runs before its users, except in `discover`, where the plugins of `extendedBy` run first. Instances of one plugin are in configuration order. Unrelated plugins run in the order `blogs`, `collections`, `catalogs`, `projects`, `cv`, `home`, then the order of `plugins`. A cycle fails the build.

A disabled external plugin does not run, and coffer does not check its settings.

### The context of `config`

| Member | What it is |
| --- | --- |
| `ctx.site`, `ctx.paths` | The core settings of the site; `configDir` and `contentDir`. |
| `ctx.path` | The key path of what is checked, such as `sites[0].bookshelf`. |
| `ctx.earlier` | The entries configured before this one, as `{ path, options }`. |
| `ctx.problems.add(path, message)` | Reports a problem at a path below the entry. `ctx.problems` is what the `read*` helpers take. A thrown `PluginConfigError` does the same. |
| `ctx.report.error(file, message)`, `ctx.report.warning(file, message)` | A problem or a warning about a file. |
| `ctx.reportId()` | Lists the problem of the entry's `id` at this place. |
| `ctx.isInsideContent(file)` | Whether a path is inside the content folder. |
| `ctx.isValidLinkUrl`, `ctx.checkUrlPath`, `ctx.canonicalLang` | The helpers of the same names. |

### The context of the other hooks

A member used outside its phases throws `plugin "{name}": ctx.{member} is not available in the phase "{phase}"`.

| Member | Phases | What it is |
| --- | --- | --- |
| `ctx.site` | all | The core settings of the site, read-only. No plugin keys. |
| `ctx.instance` | all | `{ plugin, id, options }`; `options` is what `config` returned. |
| `ctx.instances` | all | Every instance of the plugin on the site, in configuration order. |
| `ctx.paths` | all | `configDir`, `contentDir`, `outDir`, and `cacheDir`, a folder of the instance's own that coffer does not create. |
| `ctx.mode` | all | `drafts`, `now`, `dev`, `edit`, and `env` when the build got an environment. |
| `ctx.report` | all | `error(file, message)` and `warning(file, message)`; `file` can be `undefined`. An error fails the build. |
| `ctx.t(key, values)` | `prepare`, `pages` | A UI string in the language of the site. |
| `ctx.services` | see below | `provide`, `all`, `get` and `extend`, see [Services](#services). |
| `ctx.urls` | `discover` to `finish` | Claims, see [`ctx.urls`](#ctxurls-and-ctxlinks). |
| `ctx.links` | `discover` | Link targets. |
| `ctx.media` | `prepare`, `pages` | Texts, see [`ctx.media`](#ctxmedia-and-ctximages). |
| `ctx.images` | `prepare`, `pages` | Pictures. |
| `ctx.templates` | `pages` | `render(name, data)` returns HTML; `basePath` is the path of the site. |
| `ctx.output` | `pages`; `file` also in `finish` | See [`ctx.output`](#ctxoutput). |
| `ctx.manifest`, `ctx.buildInfo` | `pages`, `finish` | See [Manifest and build information](#manifest-and-build-information). |
| `ctx.dev.watch(path)` | `discover` | Adds a file or folder to the watch list of `coffer dev`. Call it before anything that can fail. |

`ctx.engine` is internal and for built-in plugins only.

### `ctx.urls` and `ctx.links`

| Call | Effect |
| --- | --- |
| `ctx.urls.claim(url, { source, type, strength, message, warning })` | Claims an address before it is written. `source` is the file that decides it; errors name it. `type` is the page type; coffer makes it `{name}:{type}`. `strength` is `'strong'` (default) or `'fallback'`, which yields to a strong claim and then reports `warning`. |
| `ctx.urls.claimPrefix(prefix, { source, message })` | `discover` only. Owns every address below `prefix`, which ends in `/`. |
| `ctx.urls.holds(url)`, `ctx.urls.isClaimed(url)` | Whether this instance, or anything, writes the address. |
| `ctx.links.target(file, url, { as, unbuilt, complete })` | A link to the Markdown file becomes the address of its page. `as` is `'file'` (for `{slug}.md`) or `'folder'` (for `{slug}/index.md`). `unbuilt` is `'draft'` or `'scheduled'` for a source with no page. `complete` says that `prepare` renders every text of the page. The instance must write the page. When the text is a section of a page, `url` has the id of the section as its fragment, such as `/shop/card/#oil`, and the page must have that id. A link with a fragment of its own, `oil.md#care`, leads to that id on the same page. |

Two strong claims on one address, or a claim inside the prefix of another instance, fail the build. `message` replaces the default error; `{url}`, `{source}`, `{otherSource}`, `{otherPlugin}` and `{otherId}` in it are filled in. Names that coffer writes (`RESERVED_OUTPUT_NAMES`) cannot be claimed.

### `ctx.media` and `ctx.images`

| Call | Effect |
| --- | --- |
| `ctx.media.contentLookup(file)` | Where the relative addresses of a file are looked up. |
| `ctx.media.forText(surface, { lookup, pageUrl, page })` | The media of one text. `page` is what `ctx.images.pageImagesOf` gives. |
| `ctx.media.renderText(surface, source, media, options)` | Renders Markdown. The result has `html` for a page, `feedHtml` for a feed, `links`, `ids`, `videos`, `readingMinutes` and more. Options: `file` (required), `startLine`, `field`, `anchors`, `finish`, `linkCheck`, `headingShift`, `idPrefix`, `videoIdPrefix`, `leadingImage`, `typography`, `tocMinHeadings`, `wordsPerMinute`, `codeThemes`, `carousel`, `sourceLines`, `initial` (the text may open with an initial, as a post body does). |
| `ctx.media.rewriteLinks(file, url, html)` | Resolves the links of a text rendered with `finish: false`. |
| `ctx.media.renderMaps(rendered, { file, tracks, url, enabled, viewerOffset, report })` | The maps of a text, from the tracks of `loadTracks`. |
| `ctx.media.fillVideos(html, videos, { feed })` | Puts the videos into a text. |
| `ctx.media.pageAssets(rendered, withMap)` | The scripts, styles and viewer data of a page. |
| `ctx.images.pageImagesOf(file, post, resolver)` | The metadata policy of the pictures of one source. |
| `ctx.images.createResolver(tags, tagsFile)` | A policy resolver with tag settings. |
| `ctx.images.process(file, policy, options)` | Resizes a picture. `ctx.images.publishImage(processed, pageUrl, use, page, policy)` publishes it; `use` is `'body'`, `'cover'`, `'card'` or `'press-kit'`. |
| `ctx.images.download(file, policy)` | A full-size copy. `ctx.images.publishDownload(download, url, page)` publishes it at a claimed address. |
| `ctx.images.warnUnusedImageEntries(page)`, `ctx.images.warn(message)` | Warnings about pictures. |
| `ctx.images.maxFileBytes`, `ctx.images.assertFileSize({ file, name })` | The media size limit. |

### `ctx.output`

Each address must be claimed by the same instance, else the build fails: `plugin "{name}" writes {url} without claiming it`.

| Call | Effect |
| --- | --- |
| `page({ url, type, template, data, meta, sitemap, search, title, modified, typography, assets })` | Writes a page. `meta` has `title` (required), `description`, `url`, `image`, `type`, `published` and `tags`. `sitemap` is `true` by default. `search` is `true` or filter values; the template must mark the text with `data-pagefind-body`. `title` is the title in the manifest, `modified` a date for the sitemap. The template gets `data` and `page`, `site`, `nav`, `meta`, `feedLinks`. |
| `file(url, bytes, { manifest })` | Writes a file. `manifest` is an object that joins the list of the manifest key of the plugin. |
| `feed(url, { title, subtitle, page, entries, limit })` | Writes an Atom feed. An entry is `{ url, title, date, summary, html }`. `limit` defaults to `feeds.limit`; `null` is no limit. |
| `card(url, { title })` | Makes the link-preview card of a page and returns its address. |
| `redirect(from, to)` | Redirects a claimed address to a page. |
| `redirectFrom(url, addresses, source)` | Old addresses of a claimed page. |
| `beside(url, name, bytes)` | A file in the folder of a claimed page. |
| `defer((searchable) => ...)` | Runs after every page of the search index is known. |
| `warn(message)` | A warning of the build. |

`listFeed` is for built-in plugins.

### Manifest and build information

- `ctx.manifest.set(key, value)`: a key of `.coffer-manifest.json`. An external plugin sets the key equal to its name, once for each instance. With `'many'` instances the value is a list, and coffer joins the lists.
- `ctx.buildInfo.set(key, value)`: the same for `build-info.json`; external plugins only.
- `ctx.buildInfo.rebuildAt(date)`: the site must be built again after this date (see [Scheduled rebuilds](scheduling.md)).

### Services

A service is a plain object of functions and frozen data that one instance gives to other plugins.

| Call | Phases | Effect |
| --- | --- | --- |
| `ctx.services.provide(name, api)` | `prepare` | Publishes a service of `provides`. |
| `ctx.services.all(name)` | `prepare`, `pages`, `finish` | The services of every instance, in order. |
| `ctx.services.get(name, id)` | `prepare`, `pages`, `finish` | The service of one instance, or `undefined`. |
| `ctx.services.extend(name)` | `discover` | The extension points, one object for each instance of the provider. The provider must name the plugin in `extendedBy`. |

A plugin reads the services of its `uses` and `provides`, and extends those of its `uses`.

#### `posts`

One for each blog:

| Member | What it is |
| --- | --- |
| `blog` | `{ id, title, url, lang }`. |
| `all()` | Every post that the build writes, newest first. A preview includes drafts and scheduled posts. |
| `byFile(file)` | The post of a Markdown file, or `undefined`. |
| `feedEntry(post)` | The feed entry of a published post, once its page is written. |
| `tagLink(tag)` | `{ path, name, url }` of the page of a tag, as in `tagLinks` of a post, or `undefined` when the blog has no such page. The tag can be as an author writes it, such as `Sharp things`. A parent tag also has a page. |
| `unpublishedPosts(tag)` | The drafts and scheduled posts that have the tag or one below it, newest first, as `{ title, file, draft }`. `file` is an absolute path. A production build gives them too, so that a warning can name them. |

A post view has `blog`, `slug`, `url`, `file`, `title`, `titleHtml`, `date`, `summary`, `tags`, `tagLinks`, `extra` (the values of added keys), `published`, `unpublished`, `draft`, `readingMinutes`, `series`, `index` and `card` (`null` until the post page is written).

The blogs have three extension points:

- `posts.frontMatter.add(spec)`: adds a front-matter key to every post. `spec` is a `FieldSpec` with an optional `validate(value, post)`, which returns nothing, a message or a list of messages. The editor shows the field. The keys of the blogs, `projects` and `more` are taken.
- `posts.frontMatter.suggest(key, fn)`: what the editor offers for an added key. `fn` returns a list of values, or of `{ value, label }`. It runs when the editor makes a page, after the build.
- `posts.page.add((post) => ({ data, feedLinks }))`: adds template variables and feed links to the page of a post. The function can return nothing. A variable that the blogs give, or that another function gave, is refused.

#### `person`

The person of the CV: `{ url, view, jsonLd }`. `url` is the CV page. `view` is what `partials/profile.njk` gets, and `jsonLd` is the schema.org `Person` as text. Read `view` and `jsonLd` in `pages` or later; before, they throw.

#### `projects`

One for each projects section: `{ section: { id, title, url }, showcase(), slugs() }`. `showcase()` is the featured projects in order, `slugs()` the slugs of every project.

### Slots

A template can hold `{% slot "name", data %}`. A filler is `(data, ctx) => html`; it is not async. Fillers run in instance order.

| Slot | Where | `data` |
| --- | --- | --- |
| `head` | `base.njk`, in the head | `{ url }`, the canonical address |
| `footer` | `base.njk`, in the footer | none |
| `body-end` | `base.njk`, at the end of the body | none |
| `post.after-body` | `post.njk`, after the project blocks | `{ blog, slug, url }` |
| `nav` | the navigation | see below |
| `core.feeds` | the feeds that every page lists | see below |

`nav` and `core.feeds` give lists, not HTML. They run before `discover`, and their `ctx` has `instance`, `instances`, `t` and `site` only.

- A `nav` entry is `{ rank, url }` and one of `key` (a UI string) or `label`. Entries are in the order of `rank`: home 0, projects 20, blogs 30, CV 40, collections and catalogs 50, blog search 60.
- A `core.feeds` entry is `{ url, title }`.

A plugin can add its own slots, named `{name}.{place}`, to its templates.

### Surfaces

A surface is a kind of text that shows media. A plugin declares its surfaces and renders only those. `SurfaceOptions` are `viewer` (pictures open in the viewer, default `true`), `followsPageImage` (every picture of the text loads lazily, default `false`), `plain` (the loader accepts plain Markdown only, default `false`) and `notConvertible` (why a picture cannot become a video, default `null`). `{ text: false }` is a file that is not a text.

The built-in surfaces are `post-body`, `post-cover`, `home-page`, `cv-page`, `project-page`, `landing-file`, `guide`, `readme-section`, `press-kit-short`, `press-kit-long`, `collection-item` and `catalog-item`. The id of an external surface is `{name}:{id}`; in `ctx` use the id as declared.

### Commands

A `PluginCommand` is `{ usage, parse, run }`. An external command is `coffer {name} {command}`. A name that another command has fails at load time.

- `usage`: the first line holds the arguments, the other lines the description in `coffer help`.
- `parse(args)`: returns the options, or `{ error }`. `options.configPath` names the configuration.
- `run(options, io, ctx)`: returns the exit code. A thrown `ListedError` is printed, one line for each error.

The command `ctx` has `sites` (each `{ id, settings, instances, disabled }`), `instances`, `paths` (`configDir`, `cacheDir`), `disabledNote(sites)` (text for "not found" errors) and `outside` (internal, for tests).

### Dev routes

`dev.routes(router, ctx)` adds routes below `/__coffer/{name}/` of `coffer dev`. It runs again after each rebuild. A `DevRouter` has `get`, `post`, `put` and `delete`, each `(path, handler(request, response, url))`; a path that ends in `/*` answers everything below it. `ctx` has `site`, `instances` and `paths` (`configDir`, `contentDir`, `outDir`). A plugin named `edit` cannot have routes.

A route has no token. coffer answers 403 unless the request passes these checks:

- `post`, `put` and `delete`: from this computer, to a `localhost` name, with the header `X-Coffer-Editor: 1` and the `Origin` of the preview. So with `--host`, another device cannot write.
- `get`: a preview that listens on this computer only answers only a `localhost` name.

## Editor API

A plugin makes its documents editable in [`coffer dev --edit`](editor.md) with `editor.kinds`, a map of names to `EditorKind`. A document is Markdown with front matter. The editor gives the list, the form, the text pane, the preview, the media deck and Publish.

Each function gets `ectx`, an `EditorContext`: `site`, `instance`, `paths` and `mode`. No function is async.

| Member of a kind | Meaning |
| --- | --- |
| `label` | Required. A UI string key. `{label}_new`, `{label}_instance` and `{label}_create` word the create form; `{label}_noun` is the name of one document. |
| `list(ectx)` | Required. A list of `EditorEntry`: `id`, `title`, `badge`, `updated`, `file`, `tags`, or `id` and `error`. |
| `locate(ectx, id)` | Required. An `EditorDocument`. Throws `NotFoundError`. |
| `fields(ectx, id)` | Required. The form, a list of `EditorField`. |
| `create(ectx, { title, values })` | Returns `{ id }`. Throws `EditorInputError`, with `{ conflict: true }` for a document that exists. |
| `createFields(ectx)` | The fields of the create form beside the title, a list of `CreateField`. |
| `suggestions(ectx, id)` | What the controls of `string` and `list` fields offer: by key, a list of `Suggestion`, which is a value or `{ value, label }`. The key of a field in a group is `{group}.{key}`. `id` is `undefined` for the create form. |
| `rename(ectx, id, to)` | Gives a document another id and returns `{ id, notes }`, with `moveDocument`. `notes` is an optional list of messages for the author. Without it, the form has no control for the id. |
| `convert(ectx, id)` | Gives a `flat` document a folder of its own and returns `{ id }`, with `convertToFolder`. |
| `cover` | `{ field }`, or `(ectx) => { field }`: the field that the cover action writes. |
| `policy(ectx, id, text)` | An `EditorPolicy` of location and camera settings (`tags`, `tagPolicies`, `location`, `camera`, `images`), or `null`. Without it the site policy applies. |
| `publishChecks(ectx, id)` | A list of `PublishCheck`, added to the checks of the editor: `refuse`, `title`, `draft`, `date`. A thrown error refuses Publish. |

An `EditorDocument`:

| Member | Meaning |
| --- | --- |
| `file` | The Markdown file. |
| `mediaDir` | Where uploads go: the folder of `file` or one below it, of this document only. |
| `flat` | The file has no folder of its own for media. |
| `pageUrl` | The page in the preview, with the path of the site. |
| `surface` | Its surface, as declared. |
| `body` | `'required'`, `'optional'` or `'none'`. |
| `files()` | The absolute paths that Publish commits: `file`, and files and folders in `mediaDir`. |
| `root` | The folder that must hold `file`, when it can be outside the project. |
| `check(text)` | The problems of a text. Without it: YAML errors and the checks of the fields. |
| `warnings(text)` | What the author should know about a text, such as a key without an effect. The form shows each message beside its field, in another style than an error. A warning does not stop Publish. Without it there are none. |
| `titleSettings(text)` | The title line: `{ title, lang, typography }` or `null`. |

A `CreateField` is a `FieldSpec` with an optional `placeholder`. An `EditorField` adds `first`: the field is written before the other keys, in a fixed format; a field of `amounts` cannot have it. The key `more` is taken. It also adds:

- `extra`: the field is folded under **More fields**.
- `keepEmpty`: a list that the author empties is written as `[]`, for a key whose absence means something else.
- `repeat`: a list can have the same value more than once. The control then also offers and adds a value that is chosen already. Without it, the control adds each value once.
- The type `group`, with `fields`: a key whose value is a mapping. Its fields have the types `string`, `number`, `boolean`, `enum` and `list`. An empty control writes no key.

A `date` or `datetime` field has the picker of the browser; with a `placeholder` it is typed.

An `amounts` field is a text area with one `name: number` per line. The last colon divides them, and a name without a number has nothing after it. `create` gets a map of names to numbers or `null`. The form shows a wrong line as a problem of the field and keeps its text.

`editor.redirect(segments)` is an `EditorRedirect`: it sends an old editing address to `{ instance, kind, id }`. An editing page is at `/__coffer/edit/{plugin}/{instance}/{kind}/{id}`. A plugin with kinds cannot have the name `api` or `assets`.

Refuse links in the folder of a document in `publishChecks`, as the sample does: git commits what a link leads to.

## Exports

### Errors

| Export | For |
| --- | --- |
| `PluginError` | A plugin that is wrong or uses the API wrongly. |
| `PluginConfigError` | `new PluginConfigError(path, message)` in `config` and `configAll`. |
| `BuildError` | Stops the build. |
| `ListedError` | `new ListedError(lines)`: a command prints the lines and exits 1. |
| `NotFoundError` | A document that does not exist. |
| `EditorInputError` | `new EditorInputError(messages, { conflict })`: input that `create` refuses. |
| `ImageError`, `MediaSizeError`, `MarkdownError`, `UnsafePathError`, `ConvertError`, `GlobError`, `DocsSourceError` | Thrown by the helpers below. |

### Settings

| Export | Does |
| --- | --- |
| `PLUGIN_API_VERSIONS` | The values of `apiVersion` that coffer loads. |
| `readString(mapping, key, path, problems, { required, fallback })` | A non-empty string. |
| `readText(mapping, key, path, problems)` | A string that can be empty. |
| `readFlag(mapping, key, path, problems)` | `true` or `false`. |
| `readList(mapping, key, path, problems)`, `readMapping(mapping, key, path, problems)` | A list, a mapping. |
| `readPath(mapping, key, path, baseDir, problems, { required, fallback })` | An absolute path. |
| `rejectUnknownKeys(mapping, allowed, path, problems)` | Reports other keys. |
| `isMapping(value)` | Whether a value is a mapping. |
| `checkUrlPath(value, allowEmpty)` | The problem of a path such as `notes/2024`, or `undefined`. |
| `isValidLinkUrl(value)` | Whether a link target is allowed. |
| `canonicalLang(value)`, `canonicalTag(value)` | A BCP 47 language tag in canonical case, or `undefined`. |
| `isInsideDir(dir, path)`, `isRealPathInside(dir, path)` | Whether a path is inside a folder; the second follows links. |

### Text, fields and YAML

| Export | Does |
| --- | --- |
| `readFrontMatter(file, text, errors)` | `{ data, body, bodyLine }`. |
| `parseAuthorYaml(source, options)` | Parses YAML that an author writes. |
| `authorFlowList(values)` | A list as one `[a, b]` text that reads back the same. |
| `FIELD_TYPES` | The field types of [collections](collections.md#fields). |
| `FieldSpec` | The type of one field: `key`, `type`, `required`, `default`, `values`, `of`, `name`, `label`. `name` is the label as plain text and wins over `label`, a UI string key. |
| `checkFieldSpec(spec)` | What is wrong with a spec. |
| `validateFieldValue(spec, value, { timezone })` | The problems of a value. |
| `isBlankValue(spec, value)` | Whether a value counts as none for a required field: an empty text, list or map of amounts. |
| `validateFields(fields, data, { timezone })` | `{ values, problems, unknown }`. |
| `unknownFieldKeys(known, data)` | The keys that no field has. |
| `fieldMessage(key, problem)`, `unknownFieldMessage(key)` | The texts of the findings. |
| `parseDateValue(value, timezone)` | `{ date, dateOnly }` or `{ error }`. |
| `resolveNow({ flag, env, clock, timezone })` | The "now" of a build. |
| `slugify(title)` | A slug. |
| `SLUG_RE`, `PROJECT_SLUG_RE`, `normalizeTag(tag)`, `spellTag(tag)` | Slugs and tags. `spellTag` keeps the spaces of a tag, `normalizeTag` makes its path, or gives `undefined` for a wrong tag. |
| `refusedTagMessage(tag)`, `isTagWithin(tag, parent)` | What is wrong with a tag that `normalizeTag` refuses, and whether a normalized tag is another one or lies below it. |
| `typesetTitle(text, settings)`, `typesetMeta(text, settings)` | [Typography](typography.md) of a heading, and of meta text. |
| `readTypographyInput(raw, path, report)` | Reads a `typography` mapping. |
| `resolveTypography(site, blog, post)`, `resolvePostTypography(site, blog, post)` | The merged settings. |
| `TYPOGRAPHY_KEYS`, `TYPOGRAPHY_CHOICES`, `TYPOGRAPHY_LOCALES` | The keys of `typography`, the values of those that have a choice, and the languages with rules. |
| `Translator`, `formatDate(lang, value, format, timeZone)` | UI strings and dates. |
| `escapeHtml(text)`, `decodeEntities(text, { html })` | HTML escaping. |

### Addresses, output and feeds

| Export | Does |
| --- | --- |
| `RESERVED_OUTPUT_NAMES` | Names that coffer writes. |
| `fileForUrl(url)`, `posix(path)`, `writeOutput(outDir, file, content)` | Output files. Prefer `ctx.output`, which checks claims. |
| `siteUrl(value, basePath)`, `withBasePath(url, basePath)`, `basePathOf(baseUrl)` | The path of the site. |
| `absoluteUrl(baseUrl, path)` | An absolute address. |
| `FEED_FILE_NAME`, `feedUrlFor(pageUrl)` | The address of a feed. |
| `createFeedEntry({ baseUrl, url, title, date, summary, html, excerptHtml, tags, tagsIndexUrl, typography })` | A feed entry, as the blogs make it. Without a `summary`, the excerpt comes from `excerptHtml`, else from `html`. |
| `excerptOf(html, max)` | A plain summary. |
| `PAGE_URL_NAME`, `paginate(items, pageSize, listUrl)`, `pageUrl(listUrl, page)`, `firstPageAliases(listUrl, listPages)` | Pagination. |
| `BLOG_FILTER`, `SEARCH_DIR_NAME`, `SEARCH_URL_NAME`, `searchPageUrl(blogBase)` | Search. |
| `SHARE_FILE_NAME`, `SHARE_SCRIPT`, `shareUrlFor(postUrl)`, `renderShareText(post)`, `hashtagsFor(names)` | [Share summaries](sharing.md). |
| `mapHtmlUrls(html, map)` | Rewrites every address in HTML. |
| `startServer(options)` | The static server of `coffer serve`. |

### Media

| Export | Does |
| --- | --- |
| `IMAGE_EXTENSIONS` | Extensions of pictures that coffer reads. |
| `mediaKindOf(bytes, extension)` | What a photo or video is, or `null`. |
| `inspectSvg(content)` | Whether an SVG file can run script. |
| `DOWNLOAD_FORMATS`, `imageFileUrl(image, file)`, `stillStandIn(image)` | Processed pictures. |
| `normalizeImageKey(reference)`, `readImageOverrides(value, fail)`, `addressPath(address)` | The `images:` settings. |
| `LOCATION_POLICIES`, `CAMERA_POLICIES` | The values of `location` and `camera`. |
| `loadTracks({ dir, listed, show, tolerance, elevationThreshold })` | GPX tracks. |
| `ANIMATED_POSTER` | The message for an animated poster. |
| `manifestVideoOf(resolved)`, `withoutVideoPlaceholders(html)`, `withoutMapPlaceholders(html)` | Videos and maps of a text. |
| `shiftViewerIndexes(html, offset)` | Numbers the viewer pictures of a second text. |
| `assertMediaFileSize({ file, limit, name, size })` | The media size limit. |

### Editor helpers

| Export | Does |
| --- | --- |
| `assertSafeName(name)` | Refuses a name that is not one plain segment. |
| `assertInside(folder, path, noun)` | Refuses a path that leads outside a folder. |
| `convertToFolder({ file, name, noun, fields })` | Moves `{slug}.md` to `{slug}/index.md`. |
| `moveDocument({ file, to, noun, alias })` | Renames `{slug}.md` or the folder of `{slug}/index.md`, and returns the new file. `alias: true` adds the old slug to the key `aliases`. |

### Items of a folder

These functions serve a plugin that keeps its content as items in one folder, as `collections` and `catalogs` do. An item is `{dir}/{slug}.md` or `{dir}/{slug}/index.md`. The plugin describes the folder with an `ItemFolder`:

| Member | Meaning |
| --- | --- |
| `noun` | What the messages call the owner of the folder, such as `collection`. |
| `id`, `dir` | The id of the instance, and the absolute path of the folder. |
| `ignore` | Names in the folder that are not items, in lower case, such as `['index.md']`. Without it, `{dir}/index.md` is an item with the slug `index`. |
| `specs` | The fields of an item, a list of `FieldSpec`. It must have a required `title` of type `string`. The keys `date` and `draft` mean what they mean for posts. |
| `drafts` | Whether a production build leaves out the items with `draft: true`. |
| `body` | `'required'`, `'optional'` or `'none'`, for the editor. `problemsOf` enforces it. |
| `problemsOf({ values, data, body })` | Optional. A list of what is wrong with an item beside its fields. `values` has only the values that are right; `data` is the front matter as written. |
| `url(slug, values)` | The address of an item, without the path of the site. It can have a fragment. `values()` gives the values of its fields. |

| Export | Does |
| --- | --- |
| `readItems(ctx, folder, { readText })` | Reads and checks every item, and reports the problems. Returns a list of `FolderItem`: `slug`, `kind`, `file`, `url`, `title`, `date`, `draft`, `published`, `values`, `body` and `bodyLine`. `readText(file)` gives the text of a file, when it is not that on disk. |
| `listItemFiles(folder, fail)` | The files of the items: `slug`, `kind` and `file`. It calls `fail(path, message)` for a link that leads out of the folder. |
| `sortItems(items, { by, order }, specs, { lang, timezone })` | The items by the value of a field, then by slug. Items without a value come last. |
| `fileTypeOf(spec)` | `'image'` or `'file'` for a field, or a list, that names files; else `undefined`. |
| `itemMediaLookup(ctx, folder, file)` | As `ctx.media.contentLookup(file)`, but it refuses a file outside the folder. |
| `namedInstance(entry, noun, problems)` | For `config`: the `id` of an entry, and `problems` whose messages name the instance. |
| `readItemsDir(entry, id, paths, problems)` | For `config`: `dir`, or `{contentDir}/{id}`. The folder must be inside `contentDir`, links followed. |
| `readInstancePrefix(entry, id, earlier, problems, { allowEmpty })` | For `config`: `prefix`, or the id. It refuses the prefix of an earlier instance. |
| `readFieldSpecs(mapping, name, path, problems, problemOf)` | For `config`: a list of `FieldSpec`. `problemOf(field)` can refuse a field with `{ member, message }`. Returns `fields`, and `keys` with every written key. |
| `instanceTemplate(ctx, page, generic)` | The template `{plugin}/{id}/{page}.njk` when the theme has it, else `generic`. |
| `renderItemTexts(item, fields, { render, idPrefix, bodyFirst })` | Renders the `markdown` and `image` fields and the body. `render(source, options)` calls `ctx.media.renderText`, and `idPrefix(key)` gives the start of the ids of a field, or of the body for `null`. Returns `ItemTexts`: `fields`, `body` and `shown`, the texts in the order of the page. |
| `itemTextsOnPage(items)` | The HTML of a list of `ItemTexts` on one page, with one numbering for the viewer. |
| `fieldViews({ fields, values, html, publish, t, timezone })` | What a template shows of the fields: a list of `FieldView`. The macro `content(field, words)` of `item-fields.njk` shows one; `{words}.yes` and `{words}.no` are the UI strings of a boolean. |
| `createFilePublisher(ctx, pageUrl, type)` | A function `(item, field, value)` that publishes a file of a `file` field beside the page, under the metadata policy. |
| `cardPicture(ctx, { file, reference, alt, page, pageUrl, notConvertible })` | The picture of an item on a card, for `project-picture.njk`. |
| `findItem(ectx, folder, id)` | The place of one item: `slug`, `kind`, `file` and `folder`. It refuses an item that is reached through a link. |
| `listItems(ectx, folder, arrange)` | For `list` of an editor kind. `arrange` gets a list of `ListedItem` (`slug`, `file`, `title`, `date`, `values`) and returns every item in the order of the list. It can change a title. |
| `locateItem(ectx, folder, id, surface)` | For `locate`. |
| `itemFormFields(specs)` | For `fields`. The field specs as the form takes them: a field with a default is not required, and only a `boolean` keeps its default. |
| `itemCreateFields(specs)` | For `createFields`. The required fields that a new item must have, without `title`, `draft`, files and fields with a default. |
| `createItem(ectx, folder, { title, values }, { extra, slugProblem })` | For `create`. Writes `{slug}/index.md`. `extra` has more keys for the front matter, and `slugProblem(slug)` can return why a slug is refused. |
| `convertItem(ectx, folder, id)` | For `convert`. |
| `itemPublishChecks(ectx, folder, id)` | For `publishChecks`. Refuses links that lead out of the folder of the item. |

### Helpers of the built-in projects

These serve the `projects` plugin. An external plugin can use them.

| Export | Does |
| --- | --- |
| `PROJECTS_POST_FIELD`, `validateProjects(value)`, `projectsNamedBy(extra)`, `unknownProjectMessage(slug, registered)` | The `projects` key of posts. |
| `PROJECT_SCHEME`, `resolveProjectReference(raw, projects)`, `applyLinkRewrites(html, rewrites)` | Links. |
| `README_PLACEHOLDER_ATTRIBUTE` | The place of a `::readme` section. |
| `checkDocsConfig(value, { dir })`, `checkReferenceConfig(value)` | The `docs` block of a project. |
| `ReferenceConfig`, `FoundLink`, `CompiledGlob` | Types. |
| `fetchDocsSources(projects, options)`, `planDocsFetch(entries)`, `describeFetched(fetched)`, `manifestDocs(fetched, configDir, landingFile)` | Documentation sources. |
| `findExecutable(name, pathValue, platform)`, `killTree(child)`, `tailOf(text, lineCount, maxLength)` | Running programs. |
| `compileGlob(pattern)`, `matchGlob(glob, path)` | Patterns. |
| `resolveInside(root, rel)`, `cleanRelativePath(value, { allowRoot })` | Paths inside a repository. |
| `ALLOWED_SCHEMES`, `schemeOf(url)`, `compact(url)`, `decodeSafe(text)` | Addresses in repository files. |
