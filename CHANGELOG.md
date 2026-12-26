# Changelog

All notable changes to coffer are recorded in this file. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## Versioning

coffer uses [semantic versioning](https://semver.org/). While the major version is 0, a minor release may change behaviour in ways that need a change in your site; the changelog says so under "Changed" or "Removed". From 1.0.0 on, a breaking change needs a new major version.

Every release is a git tag named `v` followed by the version, for example `v0.1.0`. A site should pin a tag and never follow a branch, so that it changes only when its author chooses to update. Read the section of the new version before you do.

## Unreleased

## 0.7.1 - 2026-12-26

### Changed

- Catalogs with a basket: a draft without a price no longer fails the build. It gives a warning, so that a new item of the editor does not stop the site. An item that is published still needs a price or `ask: true`. Documented in `docs/catalogs.md`.

### Fixed

- The basket of a catalog left out a wanted day that was not complete, such as one without a year, without a word, and typing in another field could empty it. Now the day stays, and the sending stops with a message at the field. Documented in `docs/catalogs.md`.
- **New item** in the editor refused the title "Index" in a catalog with an introduction, and said that the item already exists.
- The documentation names all values of `use` in the manifest, the address of a heading in an entry without a page, and the error for a size without a price. See `docs/images.md` and `docs/catalogs.md`.

## 0.7.0 - 2026-12-26

### Added

- Catalogs: a showcase or a small shop of the things that you make, described under the site key `catalogs`. A catalog has cards, entries that belong to them, photos, contacts and prices: fixed, by amount, by size, from, a range or by agreement, with extras. Kits show their saving. An item can have the days when its orders open and close, and lists the posts with its tags. An optional basket writes a message, which the buyer sends by Telegram, WhatsApp or email. The site stays static: it takes no payment and stores no order. **A WhatsApp contact publishes your phone number.** `disable: [catalogs]` turns the catalogs off. Documented in `docs/catalogs.md`.
- The editor (`coffer dev --edit`) lists, creates, edits and publishes the cards and entries of a catalog. Prices, sizes, extras and kits have controls, so you write no YAML. Documented in `docs/editor.md`.
- The example site has a shop at `/shop/`: a catalog with a kit, an extra, a seasonal item and a basket.
- Collections: the field type `amounts` holds names with a number each, such as `{ Lid: 3, Engraving: }`. The page shows a list, and the editor a text area with one `name: number` per line. Documented in `docs/collections.md`.
- Collections: the member `name` of a field is its label as plain text. It wins over `label`, which names a UI string. Documented in `docs/collections.md`.
- Plugins: `ctx.links.target` accepts an address with a fragment, such as `/shop/card/#oil`, for a text that is a section of a page. Documented in `docs/plugins.md`.
- Plugins: the service `posts` has `tagLink(tag)`, the page of a tag, and `unpublishedPosts(tag)`, the drafts and scheduled posts with a tag. Documented in `docs/plugins.md`.
- Plugins: a document of the editor can have `warnings(text)`, which the form shows and which do not stop Publish. A list field with `repeat` can have the same value more than once. Documented in `docs/plugins.md`.
- Plugins: `coffer/plugin` exports the code for items in a folder that `collections` and `catalogs` use, such as `readItems`, `listItems`, `createItem` and `fieldViews`, and the helpers `isBlankValue`, `isTagWithin` and `refusedTagMessage`. Documented in `docs/plugins.md`.

### Changed

- The warning about a `home.md` that is not used names the plugin and the instance that write the front page: `/path/to/content/home.md: not used, because the plugin "catalogs" (instance "shop") writes the home page of the site, "/"`. Before, it always named a blog. Documented in `docs/home.md`.

### Fixed

- A date or time that the clock skips, when summer time starts in a time zone west of Greenwich, is no longer read as an hour before the gap. A post dated on a day that starts at 01:00, such as 6 September 2026 in Santiago, was published on the evening before and showed that date.

## 0.6.2 - 2026-12-24

### Added

- The editor (`coffer dev --edit`) offers every tag of the blog, with the number of its posts, in the form of a post and in **New post**. Choose tags with the mouse or the keyboard, or type new ones. The projects, the GPX tracks and the other lists work in the same way, and the series, the language and the cover have suggestions. Documented in `docs/editor.md`.
- The editor's form has a control for every front matter key of a post except `images`: also the cover, the series, the language, `aliases`, the location and camera policy, the map, the tracks and the typography, under **More fields**. The date has a picker. Documented in `docs/editor.md`.
- A tag can have spaces: `tags: [sharp things]`. The site shows it as it is written, and its page is at `…/tags/sharp-things/`. It is the same tag as `sharp-things`. Before, a space failed the build. Documented in `docs/tags.md`.
- The editor changes the slug of a post. It renames the folder or the file, adds the old slug of a published post to `aliases`, and names the other posts that link to it. **Publish** commits the removal of the old files. Documented in `docs/editor.md`.
- The deck of the editor has a **Carousel** button: click the images in order, then press **Create carousel**. The mouse wheel over the cards scrolls them sideways. Documented in `docs/editor.md`.
- Plugins: an editor kind can have `suggestions` and `rename`, a field of its form can have `extra`, `keepEmpty` and the type `group`, and `posts.frontMatter.suggest` gives suggestions for an added key. New exports of `coffer/plugin`: `moveDocument`, `LOCATION_POLICIES`, `CAMERA_POLICIES`, `TYPOGRAPHY_KEYS`, `TYPOGRAPHY_CHOICES` and `TYPOGRAPHY_LOCALES`. Documented in `docs/plugins.md`.

### Changed

- The starter posts of a new site and their screenshots show the new form of the editor, the tags field and the **Carousel** button.

## 0.6.1 - 2026-12-24

### Fixed

- A file that coffer copies as it is can no longer publish a location without a word: a file of the `assets` folder of a theme or a plugin, a brand file or font of a project, a documentation reference, an SVG, or a file that a plugin writes. The build now fails and names the file, unless `location.default` is `keep`. A site that published such a file must remove the location from it, or set `keep`. Documented in `docs/location-policy.md`.

## 0.6.0 - 2026-12-24

### Added

- External plugins: the top-level key `plugins` of `coffer.yaml` loads a plugin from a `./` or `../` path or from a package. A plugin imports the API from `coffer/plugin`, and can add pages, settings, navigation entries, feed links, commands, dev routes and documents for the editor. The API is experimental. **A plugin is code that runs with your rights**, also when you run `coffer help` or `coffer dev`. Documented in `docs/plugins.md` and `docs/configuration.md`.
- The templates `base.njk` and `post.njk` have slots where plugins add HTML: `head`, `footer`, `body-end` and `post.after-body`. A theme with its own copy of a template must keep them, or the page loses what plugins add. Documented in `docs/themes.md`.
- The example site has a photo gallery at `/photos/`, a collection with a feed, search entries and a navigation entry. `docs/collections.md` uses it as its example.
- Collections: content types described in `coffer.yaml` under `collections`, such as a gallery, with no code. Each item is a Markdown file with typed fields (text, Markdown, dates, numbers, pictures, files and more). The build writes a page for each item and an index with a card for each, with sorting, pagination, drafts and link-preview cards, and lists them in the manifest under `collections`. A collection can have an Atom feed, search entries and a navigation entry (`feed`, `search`, `nav`), and a theme can give it templates of its own in `collections/{id}/`. Documented in `docs/collections.md`.
- The editor (`coffer dev --edit`) lists, creates, edits and publishes collection items. The form has a control for each field type, and `item.body: none` hides the text pane. A new item is a draft in `{dir}/{slug}/index.md`. The deck sets the first `image` field as the cover, renames files in the field values, and converts a `{slug}.md` item to a folder item. The choice of a `file` field also has other files of the folder, such as a PDF. Publish commits only the files of the item. Documented in `docs/editor.md`.
- A key in the front matter of a post that coffer does not know, such as a misspelt `sumary`, now gives a warning that names the file and the key. Before, it was ignored without a word. `slug` and the keys that plugins add give no warning. Documented in `docs/posts.md`.
- The editor's form has a **Projects** field for the `projects` key of a post. It also shows the keys that other plugins add to posts. Documented in `docs/editor.md`.
- A site can have several projects sections, such as things made and games. The `projects` key also takes a list of sections, each with `id`, `dir` and, optionally, `prefix` (default: the `id`), `title` (default: "Projects") and `latestPosts`. Each section has its own index page, project pages and navigation entry, and the manifest entry of each project has `section`. The home page shows the featured projects of the first section. A slug must be unique across the sections. With a list, `urls.projects` is an error: give each section a `prefix`. An empty list (`projects: []`) means no projects. The short form and its output are unchanged. Documented in `docs/projects.md`.
- The site key `disable` turns off `blogs`, `home`, `projects`, `cv` or `collections` and keeps their settings and files. The build warns about each setting of a disabled feature, and warns when nothing is published at `/`. On such a site, the default theme links to no page at `/`, and `coffer deploy verify` does not request the home page. Templates get the variable `rootPublished`; a `base.njk` or `404.njk` of a theme that still links to `/` fails `coffer check` there. Documented in `docs/configuration.md`.

### Fixed

- **Publish** after **Convert to a folder post** also commits the removal of the old `{slug}.md`. Before, git kept both files, and the build of the pushed site failed.
- A HEIC, AVIF or other still picture with the extension `.mp4` now fails the build and the upload in the editor. Before, it was published as a video, with its location and camera data.
- The build no longer replaces a file without a word. A local video that would be published over a different file fails the build. So does an alias whose redirect page would replace a different file, for example on Windows and macOS the aliases of two posts that differ only in case. An alias that differs only in case from the slug of its own post keeps the post there, writes no redirect page and warns. Documented in `docs/urls.md`.
- A post at the address of the index of another blog now fails the build, and the error names both. It happens when a blog with an empty prefix has a post named like the prefix of another blog, or when the prefix of one blog is the address of a post of another. Before, one page replaced the other without a word.
- The same check now covers the other pages of a blog: its list pages (tag pages, series pages and the pages of a paginated index), its search page and its feeds. The build now fails when two of them, or one of them and a post, share an address. Examples: a blog with an empty prefix beside a blog with the prefix `tags` or `search`; a paginated blog at the root with more than one page beside a blog `page` that has a post `2`. On Windows and macOS this includes a difference in letter case only: a post with the slug `Search` or `Tags` fails the build instead of being replaced. Before, one page replaced the other without a word.
- The editor refuses a new post whose slug has `..`. Before, it wrote the post and then could not open it. An existing post with `..` in its folder or file name keeps its row in the list, now without a link and with the reason. Before, its link led to an error page.
- **Rename** and **Convert to a folder post** in the editor no longer lose an `images:` entry, so a location or camera setting stays with its image. They read the post before and after the change as the build does, and refuse, changing nothing, when a reference or a setting would not apply to the same file. Examples: an `images:` map on one line, a `cover` on the line below its key, and a `gpx` track beside a post that is to be converted. Before, the change was saved, and a position could be published.
- **Rename** also rewrites links to the image and the names in the `photos` list of a map. A bare file name under `images:` is renamed only when it applies to that image alone.
- **Set as cover** refuses when another value of the front matter refers to the cover. **Delete** also refuses while the front matter or its `images:` settings cannot be read, and while a link, raw HTML, a map or a front-matter field names the file. Before, it removed such a file. An `images:` entry with a setting keeps its file, as before: remove the entry first, in the location panel or in the front matter. An entry that also applies to another file does not keep it.
- The location panel changes the setting of the chosen image only. A bare file name under `images:` also applies to files of that name in folders, and before, a change for one of them could publish the position of another. The panel now writes the full path for an image in a folder, and leaves an empty entry (`sub/x.jpg: {}`) where the bare one would apply without it. It refuses, and says what to write under `images:`, when a change would reach another file or would miss the chosen one. **Rename** and **Convert to a folder post** do the same.
- **Rename**, **Delete** and the deck resolve an address to a file as the build does, for example `../lathe/a.jpg`, and `A.jpg` for `a.jpg` where the file system ignores case.
- **Convert to a folder post** keeps an empty `cover:` value (`null` or `~`) as it is. Before, it wrote `../null`.
- **Publish** in the editor, when it removes `draft`, now builds the site again before it commits. Before, a draft with a missing picture or another build error in its text was committed and pushed, and the build after the push failed. Now Publish shows the errors, keeps `draft` and commits nothing.
- The editor page saves again after **Publish**, also after a refused one. Before, it could stop saving your edits without a message. **Publish** and the file actions now refuse while your text is not saved. A failed lock or commit puts `draft` back.
- A list value with an unbalanced parenthesis, such as a tag `:)`, is now quoted by the editor and `coffer new`. Before, they wrote text that the build refused.
- **Publish** in the editor now sees that git ignores a post when the configuration file is in a folder below the top of the repository. Before, it could miss this and stop at `git add`, after it had removed `draft`.
- **Publish** in the editor no longer leaves a file out of the commit, or keeps its old name, without a message. It now refuses before it changes anything, for example after a rename that only changes the case of the post or of a photo. Before, it could report success and commit only the lock file of the media originals. It also stops when `git status` fails. Documented in `docs/editor.md`.
- A slow or loaded machine no longer publishes code blocks that are only partly coloured. Before, the highlighter stopped a line after 500 ms and left the rest without colours.

### Changed

- The editing page of a post has a new address, `/__coffer/edit/blogs/{blog}/post/{slug}`. The old address, `/__coffer/edit/{blog}/{slug}`, redirects there, so bookmarks keep working. The addresses that the editor's page calls to open, save, restore and publish a post, and for the actions of its deck, changed too; they are internal. Documented in `docs/editor.md`.
- The post list of the editor has one group for each blog, with a heading. Before, the posts of all blogs were in one list. The posts are newest first in their group, and a post with broken front matter is at the end of its group. Documented in `docs/editor.md`.
- The CV is the built-in plugin `cv`. Its page, DOCX file and PDF file are the same. The JSON-LD of the CV page now comes from the slot `head` of `base.njk`, inside the block `structured_data`, and `cv.njk` no longer receives the variable `jsonLd`. A theme loses the JSON-LD of the CV page when its `base.njk` is a full copy without `{% slot "head", { url: meta.url } %}`, or replaces `structured_data` or `head` without `{{ super() }}`. Add the slot to such a file. A custom `cv.njk` that read `jsonLd` gets nothing now. Documented in `docs/themes.md`.
- The CV plugin claims the address of the CV page and of its DOCX and PDF files, so a collision fails the build with a message that names `cv.yaml`. A CV address below the prefix of a blog now fails too, and a file of the CV that another page would replace fails the build instead of being overwritten.
- On the home page and the CV page, `site` now holds the core settings only, without the keys of plugins (`blogs`, `projects`), `disable` and `instances`. A `home.njk` or `base.njk` that reads `site.blogs` or `site.projects` there gets nothing. Blog pages already worked so. Use the variables of the page, such as `blog` and `projectsUrl`.
- The projects are the built-in plugin `projects`. Its settings, messages and output are the same, with one exception: a post whose `projects:` is not a list of project slugs is now reported like the other errors of the build, with the file and the key, for example `content/notes/one.md projects[0]: "Box" must be the slug of a project (...)`. Before, the build stopped with `/full/path/one.md: projects[0]: ...`. The text after the key is the same. A post that names a project that does not exist still fails the build, also on a site with no `projects` section or with `disable: [projects]`.
- The pages of the projects are written by the plugin `projects`: the project pages, the documentation and reference pages, the projects index, the project feeds, the entry of the navigation and the `projects` of the manifest. Their addresses, files, messages and order are the same. A site with projects and no blogs builds as before. The variable `projectBlocks` of `post.njk` is now missing, and no longer an empty list, on a site without a `projects` section or with `disable: [projects]`; a template that loops over it or tests it works as before.
- The error for an unknown key of a site has a new text: `sites[0]: unknown key "titel" (no loaded plugin owns it; loaded plugins: blogs, collections, projects, cv, home)`. Before, it listed the allowed keys.
- In `home.njk`, `blog` now holds `id`, `title`, `url` and `lang` of the first blog. Before, it held every setting of the blog. A theme that reads another field of it needs a change; the default theme reads `title` only. Documented in `docs/home.md`.

## 0.5.5 - 2026-12-20

### Fixed

- Feed entries no longer carry the `<span class="hang-l">` spans that `typography.hangLines` adds to a page.

## 0.5.4 - 2026-12-18

### Added

- Initials for posts. `typography: { initials: true }`, at the site, blog or post level, marks the first letter of each post, on its page and in a full blog index. It is off by default, so no site changes on update. The letter is wrapped in `<span class="initial">` and its paragraph gets the class `has-initial`. An opening quote or bracket goes into the same span, as `<span class="initial-mark">`, instead of hanging. A post that starts with a digit, dash, code, picture, list or quote gets none. The default theme floats the letter; a site theme that replaces the stylesheet needs its own `.initial` rules. Feeds have none of this markup. The example site turns it on. Documented in `docs/typography.md` and `docs/themes.md`.

## 0.5.3 - 2026-12-12

### Added

- The build warns about a picture whose Exif data is damaged: the file has an Exif block, but no tag can be read from it. Before, coffer took such a file for one without Exif data and published no position or camera field without a word. The warning names the page and the picture, appears once for each picture, and is repeated when the picture comes from the cache. The picture is still published, without those fields. A picture with `location: strip` and `camera: strip` is not read, so it gets no warning. Pictures made by an older version are processed again once, to find out. Documented in `docs/images.md`.
- The example site shows an animation: `journal/lid-click.webp`, a small generated animated WebP in the walnut box post. `example/scripts/make-photos.js` makes it.
- The editor accepts `.mp4` and `.webm` uploads and inserts `::video{src="name"}` at the cursor after each one, also for the same bytes as a video beside the post. The content is checked with the checks of the build: an `ftyp` box for MP4, an EBML header for WebM. A file with a video name and other content, a Git LFS pointer, and a video with another extension are refused with the reason (status 415). The rules of image uploads apply: a safe name, no overwrite, the same bytes write nothing, at most 100 MB. A video over `maxMediaFileBytes` is saved, and the answer has a `warning` with its size and the limit, shown in the deck. The upload answers with a video entry (`kind: "video"`, `name`, `bytes`, `used`, `existing`) instead of an image card. The deck lists the videos beside the post with a "used" mark and an **Insert** button; the note "videos beside this post are not shown" is gone. The file picker offers MP4 and WebM. Videos are still never renamed, deleted or a cover. Publish commits a video, or locks and stores it as a media original, like an image. The refusal of an unknown format now reads "this is not an image or video coffer accepts". Documented in `docs/editor.md`.
- The editor accepts GIF and APNG uploads, as the build does, and saves them unchanged. A GIF gets the extension `.gif`; an APNG keeps `.png` or `.apng`. An APNG that the build cannot read, damaged or over `images.maxAnimationPixels`, is refused with the problem (status 422). The file picker offers every image format of the build. A deck card of an animated GIF, APNG or WebP has the mark "animated" (`animated: true` in the card), and its thumbnail is a still of the first frame; the preview shows the animation. Thumbnails are made again, because the thumbnail of an APNG was its default image, which need not be a frame. Documented in `docs/editor.md`.
- A large animation in a text becomes a silent VP9 WebM video. `images.animationToVideoBytes` (default 5242880, 5 MiB; `null` turns it off) sets the size of the animated WebP variant above which coffer converts it with ffmpeg. ffmpeg is optional: without a usable one (it must run and have `libvpx-vp9`), the animated WebP stays and the build warns with the size, the setting and the reason. A post cover, a project picture, a press kit thumbnail, the photo of a CV, an image inside a link, and an animation with transparency, another loop count than once or for ever, or a frame delay of 0 ms stay animated WebP, with a warning that gives the reason. A failed ffmpeg run fails the build and names the image. The media size limit applies to the video. The build report lists each animation over the setting in `largeAnimations`, and `coffer build` prints them under "Large animations". The manifest gives such an image a `conversion` entry, and the outputs of a converted one have the type `video/webm`; `coffer check` reads the video and fails when it is replaced or has other frames, another duration, size or codec. Documented in `docs/images.md`, `docs/configuration.md`, `docs/deploy.md`, `docs/checks.md` and `docs/links.md`.
- The video of a large animation opens in the image viewer. A small link below it (UI string `viewer.open`, "Open in the viewer") opens it as a video slide: muted, `playsinline`, with controls and the still as poster. It plays while the slide is shown, unless the visitor asks for reduced motion, and pauses when the slide is left. Without JavaScript the link opens the video file. The viewer list gives such an entry `type: "video"`, `poster` and `loop`, and the numbering on list pages of full posts counts it. README sections and press kit descriptions have no viewer and get no link. Feeds leave the link out. Documented in `docs/viewer.md`, `docs/images.md` and `docs/markdown.md`.
- The location policy of photos applies to local videos and trailers, at the same levels (site, tags, post, and the post's `images:` entry for the video). `strip` removes the position from an MP4 or WebM file, `coarse` rounds it and drops the altitude, and `keep` leaves it. Only location data change; a video that needs no change is published byte for byte. The build report counts the videos that publish an exact position (`exactLocations[].videos`, printed as `1 video(s)`). The manifest lists the policy (`policy.location`) and the published position (`gps`) of each entry of `videoFiles`, and `coffer check` reads each video back and fails, without printing coordinates, when it carries more location data than its policy allows. Documented in `docs/location-policy.md`, `docs/videos.md`, `docs/projects.md`, `docs/build.md` and `docs/checks.md`.

### Changed

- A machine with ffmpeg and one without now publish different files for an animation over 5 MiB. Give CI the same ffmpeg as your own machine (`docs/deploy.md` shows the step for the generated workflow), or set `images.animationToVideoBytes: null` to keep every animation an animated WebP, as before.
- An existing site can now fail to build: a local video or trailer whose location data coffer cannot read or rewrite under `strip` or `coarse` fails the build, and so does one file that two texts of one page folder would publish under two location policies. Before, coffer published every video unchanged, with its position. With the default policy `strip`, a geotagged video is now published without its position.

## 0.5.2 - 2026-12-07

### Added

- `::video` and `:::video` accept the valueless attribute `loop` on a local video (on a remote video it is an error). The page writes `<video muted loop playsinline controls>` with no `autoplay` attribute, and the video script starts it on load only when the visitor has not asked for reduced motion. Without the script nothing autoplays. Feeds drop the data attribute. The `videos` list of the Markdown result has a new boolean `loop`. Documented in `docs/videos.md`.
- The manifest lists the videos of every page in a top-level `videos` list (the `page` and the fields of `posts[].videos`) and every published local video file, trailers included, in `videoFiles` (`page`, `source`, `url`, `file`, `sha256`, `bytes`). `coffer check` fails when a listed video file is missing, differs from its hash or does not start as MP4 or WebM. Feeds hold absolute addresses for a local video and its poster. A build made by an older coffer has no `videoFiles`, and the check skips it. Documented in `docs/build.md`, `docs/feeds.md` and `docs/checks.md`.
- A relative `src`, `srcset` or `poster` in raw HTML fails the build on every text (posts, list pages, home page, project pages, landing files, guides, README sections, press kit descriptions), with the file and line, because coffer publishes no file that raw HTML names. Before, the address was left as written and led nowhere. Absolute, root-relative, `data:` and external addresses behave as before. Documented in `docs/links.md` and `docs/markdown.md`.
- The link check covers the texts of `cv.yaml`: a link to a page that does not exist fails the build and names the file. The photo of a CV goes through the image pipeline like any picture, so an animated photo stays animated. Documented in `docs/cv.md`.
- The link check covers the home page: a broken link, a missing anchor, a missing image or an unknown project reference fails the build there too, and a link to `/` checks the anchor in the home page. A `project:slug` link works in guides, README sections and landing files, and an unknown project fails the build there. Documented in `docs/links.md`.
- The short and long descriptions of a press kit show pictures, still and animated, and carousels. The pictures are found beside `project.yaml`, published like the pictures of the project's page, with its metadata policy, and listed in the manifest; a missing one fails the build with the line in `project.yaml`. A description has no image viewer. The two warnings that said a picture is not published from a description and that a carousel is shown as plain pictures are removed. Documented in `docs/projects.md`.
- `maxMediaFileBytes` (a positive integer, or `null` for no limit) limits the size of each published media file: an image variant, viewer or still file, a press kit download or SVG logo, a local video, a trailer or project file, and a brand file of a docs source. A larger file fails the build, and the message names the file, its size and the limit. The default is the new field `maxFileBytes` of the deployment strategy (25 MiB for `cloudflare-pages`), and 25 MiB without a `deploy` block. Documented in `docs/configuration.md` and `docs/deploy.md`.
- `coffer check` reads the frames of every published animation and fails, naming the file, when a variant, viewer file or download has lost a frame or changed a delay, when a still or an `og:image` has more than one frame, or when the manifest differs from the original. The manifest lists `frames` and `durationMs` for each press kit download. A build made by an older coffer lists no `frames` or `durationMs` for a download, so the check fails on it until the site is rebuilt. Documented in `docs/checks.md`.
- Visitors who ask for reduced motion see a still of the first frame in place of an animated picture, in texts and in project pictures and press kit thumbnails, without a script. Feeds show the animation. A theme that replaces `project-picture.njk` must write the new source itself, from `picture.still`. Documented in `docs/images.md`.
- An APNG (animated PNG) is published as an animation, as a GIF or WebP is, in any text and as a project or press kit picture. Before, only one picture of it was published, without a message. The `.apng` extension is accepted, and `media.include` takes it by default. A press kit download of an APNG stays a PNG file with every frame, delay and the loop count, and only the metadata its policy allows. A damaged APNG fails the build, and the message names the file. `coffer check` reads the frames of an APNG download. Cached images are made again. Documented in `docs/images.md`.
- GIF images are accepted. A still GIF is published like any still image and downloads from a press kit as PNG. An animated GIF stays an animation and downloads as GIF. The editor accepts GIF uploads. Documented in `docs/images.md`.
- Local `.mp4` and `.webm` videos work in every text, not only in posts: the home page, project pages, landing files, guides, README sections and press kit descriptions. The file is found like an image of the same text, a path in a docs source cannot lead out of the repository, and the file is published unchanged in the folder of the page that shows it. The names of one page folder are shared by all its texts and its trailer; two different files with one name fail the build and are both named. Documented in `docs/videos.md`, `docs/projects.md` and `docs/docs-sources.md`.
- A local video or trailer must start as MP4 (`ftyp`) or WebM (EBML); the extension alone is not enough. A Git LFS pointer file fails the build with a message that says so. Any refusal of a local video except a missing file gives its reason with the file, line and column.
- `images.maxAnimationPixels` (width x height x frames, default 200000000) limits an animation. A larger original fails the build, and the message gives both numbers. Documented in `docs/configuration.md`.

### Changed

- An existing site can now fail to build: a published media file over 25 MiB (a video, a trailer, a press kit download or any image file) is an error. Make the file smaller, or set `maxMediaFileBytes` to a larger number or to `null`.
- An animated poster of a video (`poster`, or `trailerPoster` of a local trailer) fails the build. Use a still picture.
- Cached images are made again.

### Fixed

- An animated WebP is published as an animation. Before, only its first frame was published, without a message. It gets one variant at its own width, never resized, a viewer file `{name}-full.webp` and a still of the first frame for link previews. Documented in `docs/images.md`.

## 0.5.1 - 2026-12-06

### Fixed

- An unquoted text with unbalanced parentheses in a `[...]` or `{...}` YAML collection now fails the build. YAML splits such a collection at a comma inside the parentheses, so one CV keyword became several broken ones in the `Person` data. This applies to `coffer.yaml`, `cv.yaml`, post front matter, project, series and tag files. Put the whole text in quotes.

## 0.5.0 - 2026-12-05

### Added

- A site with a `cv.yaml` (JSON Resume keys) gets a CV page at `/cv/` (`urls.cv`), DOCX and PDF downloads, a profile on the home page and a schema.org `Person` as JSON-LD. The PDF needs a Chromium-based browser. A home page with a profile shows the person's name as its heading. Documented in `docs/cv.md`.
- The posts of a new site show screenshots of the editor and the site, with alt text; **Add photos** shows three of them as a carousel.
- The posts of a new site are its manual: the editor, writing, photos, what photos reveal, putting the site online, failures and updates. The owner deletes them when they are no longer needed. Documented in `docs/starter-content.md`.
- `coffer deploy setup` asks for the address and the `deploy` block of a site, writes them into `coffer.yaml` and keeps its comments, checks git, `gh` and the GitHub remote, and offers `git init` and a private repository. For Cloudflare Pages it makes the project if it is missing and stores the API token and account ID as GitHub secrets, through standard input only. It writes the workflows, commits and pushes, waits for the first run and verifies the site. It shows each change and asks first, and a second run repairs only what is missing. It takes `--site`, `--strategy`, `--replace-secrets` and `--config`. Documented in `docs/deploy.md`.
- A site can have a `deploy` block that names a deployment strategy and its settings. The first strategy is `cloudflare-pages`, with `project`, `branch`, `apiTokenEnv` and `accountIdEnv`. Credentials written in the block are refused. Documented in `docs/deploy.md`.
- `coffer deploy` checks a finished build and uploads it as the `deploy` block says. It takes `--site`, `--out`, `--config` and `--dry-run`, uploads nothing if the check fails, and leaves the build unchanged. For Cloudflare Pages it leaves out the build manifest, serves `build-info.json` with `Cache-Control: no-cache` through `_headers`, and runs a pinned `wrangler` through `npx`. Documented in `docs/deploy.md`.
- `coffer deploy verify` checks that the home page and `build-info.json` of a deployed site answer, prints when and with which version it was built, and warns when `build-info.json` is not served with `Cache-Control: no-cache`. It takes `--site` and `--config`. Documented in `docs/deploy.md`.
- coffer can generate the GitHub workflows `deploy.yml` and `refresh.yml` for the sites with a `deploy` block: deployment on a push, and an hourly check that deploys only when `rebuild-needed` says `yes`. It does not replace a workflow that you changed. `coffer deploy setup` writes them. Documented in `docs/deploy.md`, with the limits of GitHub Actions.
- `coffer init [dir]` makes a new site with one blog that builds at once and pins the release that made it. It takes `--title`, `--url`, `--lang`, `--timezone` and `--dry-run`, and writes nothing when a name is already taken, the directory belongs to a site or a path goes through a link. Documented in `docs/init.md`.
- A new site has the launchers `write.cmd` and `write.sh`. They check for Node.js and git, run `npm install` when coffer is not installed yet, and run `coffer write` with their arguments. `init` now prints the launcher as the next step. Documented in `docs/init.md`.
- A new site has the deployment scripts `bootstrap-deploy.cmd` and `bootstrap-deploy.sh`. They check for Node.js and git, run `npm install` when coffer is not installed yet, and run `coffer deploy setup` with their arguments. A new site still has no `deploy` block and no workflow until you run one. Documented in `docs/init.md` and `docs/deploy.md`.
- `coffer write` starts writing in a site folder: it runs `npm install` when needed, builds, checks and commits a new or changed `package-lock.json`, then opens the editor. `--check-only` stops before the editor. It never pushes. Documented in `docs/init.md`.
- `coffer dev --edit --open` opens the editor link of the first site in the default browser once the servers start. If the browser cannot be opened, a warning is printed and the preview keeps running. Documented in `docs/editor.md`.
- The build manifest records `frames` and `durationMs` for each image (1 and 0 for a still image) and knows the output role `still`. `coffer check` reads a WebP viewer file and a still, which must carry no metadata. Templates get `stillSrc` for a project picture, and the game template uses it as the poster of the trailer. This prepares animated images; the pages of still images do not change. Documented in `docs/build.md`.

### Changed

- `--url` of `coffer rebuild-needed` is optional. Without it the command fetches `build-info.json` below the `baseUrl` of the site, so a scheduled job needs no address. It exits 2 without a request while `baseUrl` is the placeholder `https://example.org`. Documented in `docs/scheduling.md`.

### Fixed

- The press kit download of an animated WebP is an animated WebP with every frame, delay and the loop count. Before, it was a still PNG or JPEG, without a message. The file name now ends in `.webp`. It carries only the metadata its policy allows. Cached downloads are made again. Documented in `docs/images.md`.
- The position and camera fields of a WebP original are read. Before, `location: keep`, `location: coarse` and `camera: keep` published nothing from it, without a message. A WebP photo with a position now publishes it as its policy says, so check the build report. Cached images and downloads are made again.
- HEIC files without the `heic` compatible brand, or with a long list of brands, keep their position, camera fields and orientation.
- The location panel of the editor shows the position and camera of a HEIC photo. Before, it said that the photo had none, although the build published them as the policy said.
- On a wide screen, the text of a post with a table of contents keeps the full line width. Before, the contents column took its room from the text, which left a column about 16rem wide.
- A site whose `baseUrl` has a path works. Links in content (images, links between pages, map markers, videos, the image viewer, old-address redirects) now start with the path; before, they broke on the host. Search results no longer repeat the path. `coffer check` no longer fails the links of the theme, and now fails a link to the site's host outside the path. `coffer serve` and `coffer dev`, with the editor preview, serve the site below the path. Documented in `docs/urls.md`.

## 0.4.0 - 2026-12-03

### Added

- `coffer dev --edit` serves an editor for blog posts: Markdown beside a live preview, a form for the front matter, a deck of the post's images that you can drop or paste photos onto and insert as images or carousels, and a Publish button that commits the post and pushes it. Documented in `docs/editor.md`.

## 0.3.2 - 2026-11-21

### Fixed

- `typography.hangLines` now moves the text after a hanging mark to the content edge. Before, only the mark moved and a gap stayed.

## 0.3.1 - 2026-11-21

### Added

- `typography.hangLines` (off by default) also hangs an opening quote or bracket that starts a line inside a paragraph. The default theme loads `hang-lines.js` when the site turns it on. The setting is documented in `docs/typography.md`.

## 0.3.0 - 2026-11-21

### Added

- Typography by language at build time, with rules for `en`, `ru`, `de`, `fr` and `hy` (`hy` is experimental) and a neutral set for other languages: quotes, dashes, ellipses, apostrophes, non-breaking spaces, widow control, hanging punctuation and heading case. The `typography` setting at site, blog and post level has the keys `enabled`, `locale`, `hanging`, `headings`, `widows`, `feeds`, `dashStyle` and `keep`. Documented in `docs/typography.md`.
- The `lang` key on blogs and in post front matter sets the language of a post's content, its typography locale and the `lang` attribute of its `<article>`.
- `:verbatim[text]` and `:::verbatim` leave text as typed; a Markdown backslash keeps one character; `data-typography="off"` does the same in raw HTML.
- The default theme styles the `hang` span and sets `hanging-punctuation`. The example site has a Russian post.
- `build-info.json` has a `typographyRulesVersion` field, and `coffer rebuild-needed` answers `yes` when the deployed rules are older than the engine's.
- The search index and the query are folded, so quotes, dashes and no-break spaces do not change what a search finds.

### Changed

- Typography is on by default. Quotes, dashes, ellipses, non-breaking spaces, widows, hanging punctuation and heading case follow the language of the text in posts, guides, project pages, the home page and README sections, and post, page and project titles in the page body are typeset. The output of existing sites changes on update. A site, a blog or a post turns it off with `typography: { enabled: false }` (`typography: false` in post front matter). A post sets its own `lang`, which also sets `lang` on its `<article>` when it differs from the site. An unpaired quote is a build warning with file and line.

## 0.2.1 - 2026-11-17

### Fixed

- The caption of an image (its title) is read as inline Markdown. `_Fig. 1._` now gives `<em>Fig. 1.</em>` in the `<figcaption>`, on the page and in feeds, instead of showing the underscores. Emphasis, strong text, code and strikethrough keep their markup; a link, an image or raw HTML is shown as its text. The image viewer, `images`, `viewerImages` and the title of a carousel slide get the caption as plain text.

## 0.2.0 - 2026-11-16

### Added

- Videos in posts: a video address alone in a paragraph, the `::video` directive (a title in square brackets and the attributes `src`, `start`, `end`, `poster`, `load` and `id`), the `:::video` container with a list of chapters, and `:t` links that play a video from a time. YouTube, Vimeo, Rutube and VK Video are built in, PeerTube instances are recognised for the hosts in `video.peertubeHosts`, other hosts are described by rules in `video.rules`, and `.mp4` and `.webm` files beside a post are copied unchanged into the folder of the post under a lower-case name. Timecodes are written as `83`, `1:23`, `1:02:03` or `1m23s`. A mistake fails the build with the file, line and column; a start, end or seek that the provider cannot do (a start time on VK Video, an end time on Vimeo and Rutube, chapters and seek links on VK Video) is ignored with a warning. Documented in `docs/videos.md`.
- Video previews: without a `poster`, the build fetches the title and the thumbnail of a remote video from the host (oEmbed, Rutube's video API, or the `thumbnail` of a rule) with `User-Agent: coffer/{version}` and a 10 second timeout, processes the thumbnail with the image pipeline (location and camera metadata removed) and keeps it in `{cacheDir}/videos`, so later builds make no request. A failure is a warning that names the video and the reason, never an error. `buildSites` takes `videoFetch: { fetch, timeoutMs }`, which tests use instead of the network.
- A site key `video`: `load` (`click`, the default, shows the preview and loads the host's player on a click; `iframe` puts the player in the page, loaded lazily), `fetchPreviews`, `builtinRules`, `peertubeHosts` and `rules`. Every problem is reported with its key path. Documented in `docs/configuration.md`.
- The markup of a video is fixed by the engine and works without JavaScript: the preview links to the host's page, chapters and seek links to the page at their time. Pages with a video load `/assets/video.js` with `defer`, which loads the player on a click and makes chapters and seek links play from their time. The default theme styles the figure, and the UI strings `video.play`, `video.watch_on`, `video.untitled`, `video.chapters` and `video.download` are in `i18n/en.yaml` and `i18n/ru.yaml`.
- Videos work in every text of a site: posts, full posts on list pages, the home page, project pages, guides, README sections and press kit descriptions (local files only in posts). Feeds hold the figure in click mode without `data-` attributes and with absolute addresses. Descriptions, feed summaries and share summaries leave videos out.
- The manifest entry of a post lists its `videos` (`index`, `id`, `provider`, `src`, `title`, `start`, `end`, `load`, `preview`, `file`, `chapters`).
- `renderMarkdown` takes the option `video` and returns `videos` and `videoWarnings`; each video is a `<div data-coffer-video="n"></div>` placeholder in `html`, and its id is in `ids`. New exports: `parseTimecode`, `formatTimecode`, `isoDuration`, `DEFAULT_VIDEO_RULES`, `PROVIDER_NAMES`, `resolveVideoRules`, `matchVideoUrl`, `embedUrl`, `watchUrl`, `metadataUrl`, `thumbnailUrl`, `renderVideoHtml`, `DEFAULT_VIDEO_LABELS`, `VIDEO_PLACEHOLDER_ATTRIBUTE` and `VIDEO_CACHE_DIR`.
- The example site has a video with a poster, chapters and a seek link in the post about the first dovetail, so its build makes no request.

### Changed

- A paragraph that is only a video address that a rule recognises (by default YouTube, Vimeo, Rutube and VK Video) now becomes a video instead of a link. An address inside a sentence, or written as `[text](address)`, stays a link. To keep such a paragraph a link, write it as `[address](address)`, or set `video.builtinRules: false`.
- `:t` is now a directive, a link to a time in a video; it used to be an unknown directive and an error.

### Fixed

- Links in the chapter titles of a video now get the same id prefix as the rest of the text, so on a list page that shows whole posts a chapter link to `#notes` leads to `#{slug}-notes`, and in a README section a link to `#video-1` leads to `#readme-1-video-1`.
- A video thumbnail whose `Content-Type` header is present but empty is now reported as `returned no type, not a JPEG, PNG or WebP image` instead of `returned , not …`.

## 0.1.2 - 2026-11-12

### Added

- A blog setting `index`: `summary` (the default) or `full`, or `{ type: full, pageSize: <positive whole number> }` to paginate a full index. The setting is validated and normalized to `blog.index = { type, pageSize }`; an invalid value, a `pageSize` that is not a positive whole number, a `pageSize` with type `summary` or an unknown key fails the configuration and names the blog. Feeds are never paginated.
- A post front matter key `index` (`summary` or `full`) that overrides the blog's `index` setting for that post. The effective value is in the manifest (`posts[].index`) and in the template data of the post (`post.index`). Any other value fails the build and the message names the post.
- Blogs with `index: full` (or a post with `index: full`) show the whole post on the blog index, the tag pages and the series pages: title (link), date, reading time, tags and the body rendered as on the post page, one heading level lower and with ids that start with the post slug, but without table of contents, series box, project blocks and share summary. Templates of those pages receive it as `post.html` (empty for a summary post) and the effective setting as `post.index`; `post.tagLinks` is filled on them too. The default `blog-index.njk` supports `full`; its output for `summary` posts is unchanged. The images of a full post are processed once. The front matter `summary` still feeds descriptions and link previews. Tag and series pages show full posts the same way, and the per-post `index` override works on them, so one page can mix full and summary posts; ids stay unique on each page.
- Two internal options of `renderMarkdown`, for showing a post inside a list page: `headingShift` (added to each heading level, h6 at most) and `idPrefix` (put in front of heading ids, footnote ids and back references, ids and anchor names written as raw HTML, and every in-text `#id` link that points at one of them). The table of contents, `ids` and `links` of the result keep the unprefixed values. Without the options the output is unchanged.
- The image viewer, carousels and maps work on list pages that show full posts (blog index, tag and series pages). The page has one viewer whose list holds the images of every full post in page order (`data-viewer` and the photo indexes of map markers count on across posts); `carousel.js`, the viewer and Leaflet, with their styles, are included once per page. Each carousel and each map works on its own; neither has `id` attributes. `renderPostMaps` takes an optional `viewerOffset`.
- Pagination of the blog index: with `index: { type: full, pageSize: N }` and more than N posts, page 1 stays at the address of the blog and page n is at `{blog}/page/n/`. Each page has its own canonical address (the title of pages after the first ends in "(Page n of m)") and sitemap entry; `blog-index.njk` receives `pagination` (`page`, `pages`, `previous`, `next`; null for a single page) and shows previous and next links and a "Page n of m" label (new strings `pagination.*` in `i18n/en.yaml` and `i18n/ru.yaml`, new block `pagination` in the template). `/page/1/` (with or without the slash, and `index.html`) redirects to the blog address. A blog with at most N posts gets no extra files. In a blog with a `pageSize` a post cannot have the slug `page`, and `urls.tags` and `urls.series` cannot be `page`; the build fails and names the post. Feeds are never paginated.
- Pagination of tag pages and series pages: in a blog with a `pageSize` every tag page (each node of the tag tree, a node counting the posts of its subtree) and every series page is split like the blog index, with the same page size. Page 1 stays at the address of the tag or series, page n is at `{tag}/page/n/` or `{series}/page/n/`, with previous and next links, its own canonical address and sitemap entry, and a redirect from `/page/1/`. A series page keeps the part numbers and the whole series count on every page. Tag and series feeds are never paginated. A tag whose address is a page of its parent (for example `a/page/2` when `a` has several pages) fails the build and names the tag.
- Search keeps one hit per post when a blog shows full posts on its list pages: the blog index, tag pages and series pages (and their further pages) carry no `data-pagefind-body`, so Pagefind indexes only the post pages. Tests build a three-post blog (images; code and table of contents; a series) and check body text, unique ids and shifted headings on those pages, that `index: summary` gives the same output as a blog without the setting, and the search result. `docs/full-text-search.md` says that list pages are not indexed.
- Site settings `icon` and `logo`: paths relative to the root of the built site (a file in the `assets` folder of the theme, such as `assets/brand/icon-192.png`). The configuration rejects a value that is not a string, an absolute URL, a path starting with `/`, a path with `..` segments and a path with spaces or `%`, and names the setting; both are `null` in the loaded configuration when absent. After the theme assets are written and before the feeds, the build checks them: the file exists in the output, `icon` is a square PNG of at least 128 px, `logo` is a PNG. A failure stops the build and names the setting and the site. The checked addresses (`baseUrl` + `/` + path, with characters outside ASCII percent-encoded as in other feed URLs) are kept on the site as `iconUrl` and `logoUrl` for the feed writer. Without `icon` no element is written. Documented in `docs/configuration.md`.
- Every Atom feed (blog, tag, series and project feeds) has an `<icon>` with the absolute address of the site's `icon` after `<generator>`, and a `<logo>` after it when the site sets `logo`; nothing is written without the settings. Project feeds use the site icon. `FeedDocument` has optional `icon` and `logo` (absolute URLs or null); the feed validator checks that they are absolute and appear at most once. The example site sets `icon` (a 128 px PNG in `example/theme/assets/`, so the example now has a `theme` folder that holds only that asset). Documented in `docs/feeds.md`.
- Site settings `favicon` and `appleTouchIcon`: the build copies the named file (a path in the output, such as a theme asset `assets/brand/favicon.ico`) to `/favicon.ico` and `/apple-touch-icon.png` at the root of the site, so browsers and phones find them and `coffer dev` serves them like a deployment. The configuration requires a `.ico` or `.png` name for `favicon` and a `.png` name for `appleTouchIcon`; the build checks that the file exists and is of that type, and a page, redirect or file already at the target fails the build and names the setting, the source and what is in the way. The manifest has a new `files` list (`setting`, `source`, `url`, `file`; empty without the settings) and `coffer check` verifies the copies. The files are not pages, so they are not in the sitemap, and they are deployed (not in `DEPLOY_EXCLUDES`). Documented in `docs/configuration.md`, `docs/seo.md`, `docs/build.md` and `docs/checks.md`.
- `coffer check` checks the `<icon>` and `<logo>` of every feed: the value must be an absolute `http` or `https` URL (the feed validator now rejects other schemes and relative values), and when it is on the site, its path (below the path of `baseUrl`) must be a file of the output that starts like a PNG, ICO, JPEG or SVG image. A failure names the feed file and the value; a picture on another host is not fetched. The check replaces the broken-link check these two elements had. Documented in `docs/checks.md` and `docs/feeds.md`.
- `project.yaml` keys `landing: { file }` (a Markdown file in the project's `docs.source` that is the text of the page) and `brand: { dir }` (a folder of brand files in the source), and the prefix `repo:` for `card` and the picture keys of a kind that has a `docs` source (`repo:site/card.png`: a picture in the source; a game has no `docs`, so its pictures stay in the project folder). All three require `docs.source`, take a path that is relative and inside the source, and fail the build with the key named otherwise (`landing.file` must be a `.md` file, a `repo:` picture a picture). A folder with `landing` needs no `index.md`; `landing` together with an `index.md` fails and says there are two sources for one page. A `Project` carries `landing`, `brand` and `cardRepo` (the `repo:` card, with `card` empty), and an image field of a kind may be `{ repo }`. Nothing is fetched yet: the files are looked for after the source is fetched. `landing` and `brand` are now common keys of `project.yaml`. Documented in `docs/projects.md` and `docs/project-docs.md`.
- The `landing` file of a project is rendered as the body of its page. After the docs sources are fetched the build reads the file from the checkout and runs it through the guide pipeline: relative links and images resolve from the file's folder in the repository, links to guides become site addresses, `ref:` links and `::readme` work, and raw HTML is kept as written. The front matter is parsed and passed to templates as `project.landing` (its keys plus `file`, the path of the file; null for a project without `landing`); the key `file` is reserved. Templates see `page.content` as for an `index.md`; the first `<h1>` of the file stays in the text (a guide page loses it as its title). A source that cannot be fetched, a missing landing file, a broken front matter, link or image fail the build with `{repo}:{path}:{line}:{column}`; there is no fallback to stale or empty content.
- The brand folder and the pictures of a project's docs source are published after the fetch. Every file of `brand.dir` is copied unchanged (no re-encoding, SVG included) to `/assets/{slug}/{path}`; a file at the address of a theme asset or of another brand file fails the build naming both. A card written `repo:path` is read from the checkout and goes through the image pipeline like a local card, so it is the project's card and `og:image`; a missing file fails the build naming the key and the path. In the manifest the `card` of such a project is `repo:` and the path.
- The manifest and `build-info.json` record the landing file of a project and the commit it was read at: `projects[].docs.landing` is `{ file, sha }` (null without a landing file), and a git source in `build-info.json` has `landing: { file, sha }` when the project has one. `coffer rebuild-needed` compares projects that have a git `docs.source` whatever else they have, so a push to the project repository answers `yes` with no change in the site repository, also for a project with a landing file and no guides (tested); a landing file that differs from the deployed build's is a new reason, `source-landing-changed`. Documented in `docs/scheduling.md`, `docs/docs-sources.md` and `docs/project-docs.md`.

### Fixed

- The header, main and footer of the default theme have one width on every page. `--coffer-measure` is now a registered `<length>` set on `:root`, so `68ch` is resolved once with the root font size instead of in the font size of each element that uses it; the smaller footer text no longer makes the footer narrower. The text column is about 1 px narrower than before (root font 16 px instead of body 17 px). A theme that overrides `--coffer-measure` must set it on `:root` as a length.

## 0.1.1 - 2026-11-08

### Fixed

- Feed addresses are percent-encoded, so a tag with non-ASCII characters or spaces no longer produces a feed that fails W3C validation.

## 0.1.0 - 2026-11-07

### Added

- A build that turns a `coffer.yaml`, Markdown posts and a theme into static files, one output directory per site, with a build manifest and a build report.
- Blogs with posts, drafts, posts dated in the future, reading time and tables of contents; code highlighted at build time for light and dark themes.
- Hierarchical tags with subtree pages, counts, display names and descriptions.
- Series with "part n of m" and previous and next navigation.
- Projects as content, with kinds for tools and games, project pages, a showcase on the home page, press kits and project posts.
- Project documentation fetched from git repositories or local folders: rendered guides, a generated reference, links from guides to reference pages and README sections on the project page.
- An image pipeline with responsive variants, carousels and a fullscreen viewer.
- A location and camera metadata policy (`strip`, `coarse`, `keep`) that can be set per site, tag subtree, post and image, and a report of posts that publish exact locations.
- GPX tracks and maps, built from tracks and photo locations without an API key.
- A media store for original photos and videos, with a lock file, a filesystem store, an S3-compatible store and git hooks that keep working copies in step.
- Atom feeds per blog, tag subtree, series and project.
- HTML comments in Markdown (for example `<!-- TODO: rewrite -->`) stay in the source and are left out of the published page. A comment that is never closed is kept as it is.
- Open Graph and Twitter metadata, generated title cards, canonical addresses, a sitemap and `robots.txt`.
- A copy-friendly share summary for posts.
- Full-text search for every blog, with word forms.
- An optional analytics snippet.
- A default theme with light and dark colours, a remembered theme switch and UI strings in English and Russian; themes can override a single template block.
- Redirects for old slugs, and a 404 page for each site.
- `build-info.json` and `coffer rebuild-needed` for scheduled rebuilds.
- The commands `build`, `serve`, `dev`, `new`, `check`, `docs fetch`, `media`, `hooks`, `rebuild-needed` and `config`.
- An example site with made-up content that builds from a fresh clone with `npm run example`.
- Documentation of every feature in `docs/`, a README, contribution guidelines and issue templates.
- A neutrality test that keeps names of people, products and sites out of the engine's code and documentation.
