# The editor

`coffer dev --edit` serves an editor for blog posts, [collection items](#collection-items), [catalog items](#catalog-items) and the documents of [plugins](plugins.md#editor-api) in your browser. You write Markdown on the left and see the real page, built by coffer in your theme, on the right. You can drop photos and videos on it, put them in the post, and publish the post with one button.

The editor is part of [`coffer dev`](authoring.md#the-live-preview-coffer-dev). It runs on your machine and is never part of a build. It changes posts, [collection items](#collection-items), [catalog items](#catalog-items) and the documents of plugins: not projects, the home page, `tags.yaml` or `coffer.yaml`.

## Starting it

```
coffer dev --edit [--open] [--config <path>] [--port <number>] [--host <address>]
```

Without `--edit` nothing changes. With it, the terminal prints one more line for each site:

```
workshop: http://localhost:4000/ (drafts and scheduled posts included)
workshop editor: http://localhost:4000/__coffer/edit/?token=...
```

Open the editor link, or add `--open` to the command: coffer then opens the editor link of the first site in your default browser when the servers start. `--open` works only with `--edit`. With `--host 0.0.0.0` or `--host ::`, the browser gets an address of this computer instead. If the browser cannot be opened, coffer prints a warning and keeps running.

The token in the link is new on every run. The browser keeps it in a cookie, and the address bar shows the link without it. Every editor page answers 403 without the cookie.

To use the editor from a phone or a tablet, for example to drop photos straight from it, start `coffer dev` with `--host 0.0.0.0` and open the link with the address of your computer. The terminal then prints `The editor accepts changes from any device on this network that has the link.` Share the link only with devices you trust.

## The post list

The first page lists every post of the site, in one group for each blog, newest first in the group. Drafts and scheduled posts are included and marked. A box filters the list by title and tags.

**New post** asks for a blog and a title, and optionally a date, tags and a slug. The tags are chosen as in [the form](#the-form). It does what [`coffer new`](authoring.md#new-posts-coffer-new) does, and always makes a folder post (`{slug}/index.md`), because only a folder post has a place for its images.

A post with broken front matter is listed with its error. Open it to fix it.

The address of a post's editing page is `/__coffer/edit/blogs/{blog}/post/{slug}`. An address of the older form, `/__coffer/edit/{blog}/{slug}`, leads there, so bookmarks keep working.

## Writing

The left pane is the Markdown file. What you see is what is in the file: coffer never changes your quotes, dashes or `...` in the source. The preview shows them typeset, as the [typography](typography.md) rules of the post's language make them.

- [The form](#the-form) above the text edits the front matter.
- Directives such as `:::carousel` and `::video` are highlighted. An unknown directive is underlined.
- Text in an HTML comment is dimmed. Ctrl+/ comments out the selected lines.
- A line with an image shows a small thumbnail under it. A file that does not exist is underlined in red.
- The preview reloads after each rebuild and keeps its scroll position. Scrolling one pane scrolls the other. Ctrl+\ hides the preview.
- **Problems of this post** lists the errors and warnings of the last build for this post, such as a missing alt text. Each one links to its place in the text.

The editor saves the file 1 second after you stop typing, and when you leave the page. It saves text with errors too, so no work is lost. If the file changes on disk (another editor, `git pull`), the editor stops saving and asks whether to load the new version or overwrite it with yours.

### The form

The form has a control for each [front matter key](posts.md) of a post, except `images`, which the [deck](#other-actions) sets for each image.

- `title`, the slug, `date`, `tags`, `summary`, `draft` and `projects` are always visible. Under the title, a muted line shows the title as the page will show it.
- **More fields** holds the others: the cover, the series, the language, the old slugs, the location and camera policy, the map, the tracks and the typography. Its heading names those that the post sets. An empty control writes no key, so the setting of the blog or the site applies.
- **More front matter** shows every other key as YAML. A value that a control cannot show, such as `typography: false` or `projects: name` without brackets, stays there, and its control is disabled. Keys of the form that you type there move to their controls when you leave the box.

**Tags** are chosen one by one. Click the field to see every tag of the blog, with the number of its posts, and the tags that only `tags.yaml` names. Type to narrow the list by any part of a tag or its name. Click a tag, or choose it with the arrow keys and Enter. To add a new tag, type it and press Enter or a comma. It can have [spaces](tags.md#the-tree). A tag that differs from a known one only in case becomes the known one. The cross on a tag, or Backspace in the empty field, removes it. The other lists work in the same way: **Projects** offers the [projects](projects.md#posts-about-a-project) of the site, and **GPX tracks** the files beside the post. The series, the language and the cover offer known values as you type.

The date has the picker of the browser. **Add time** and **Date only** switch between a day and a time. A date with a time zone is shown as text.

The form writes `title`, `date`, `tags`, `summary` and `draft` at the top. Every other key keeps its place, or goes to the end when it is new. When a rebuild of `coffer dev` changes the fields of an open page, the form writes nothing and asks you to reload.

### Changing the slug

Type another slug and press **Rename** or Enter. The field offers a slug made from the title. The editor saves the post, renames its folder or file, and opens the new page.

- The address of the post changes. When the post is published (not a draft, and not dated in the future), the old slug goes into [`aliases`](urls.md), so old links lead to the new address.
- Links to the old slug in other posts of the blog are not changed. The editor lists the files that have one. A link to a file of the post, such as `../old-slug/photo.jpg`, fails the build until you correct it.
- **Publish** then also commits the removal of the old folder or file.
- A slug that another post has is refused, and so is one that differs from the old slug only in case. Correct the errors of the front matter before you rename.

The slug of a collection or catalog item cannot be changed in the editor.

## Images

The deck under the text shows the image files in the post's folder: JPEG, PNG, APNG, WebP, GIF and HEIC. Each card shows a thumbnail and the file name. Marks show if the post uses the image, if it is the cover, if the file holds a GPS position, and if it is an animation. The thumbnail of an animation is a still of its first frame; the preview shows it moving. Images that the post does not use yet come first. The mouse wheel over the cards scrolls them sideways.

### Adding images

Drop files on the editor, paste an image, or press **+ Add images** (on a phone this opens the photo library). The button also takes videos, see [Videos](#videos). Files are saved beside the post with a safe name: lower case, with other characters changed to `-`, so `IMG 4021.HEIC` becomes `img-4021.heic`. An existing file is never overwritten; a new file gets `-2`, `-3` and so on. A file with the same content as one that exists is not saved again.

Animated GIF, APNG and WebP files are saved unchanged. An APNG keeps its name, `.png` or `.apng`. An APNG that the build cannot read, because it is damaged or over [`images.maxAnimationPixels`](configuration.md), is refused with the problem.

Other formats are refused with the reason.

A post that is a single file (`lathe.md`) has no folder. The editor offers to convert it to `lathe/index.md`. The address of the post does not change. **Publish** then also commits the removal of `lathe.md`. The editor does not convert, and says why, when a reference or an `images:` setting would not apply to the same file afterwards.

### Inserting

Select one or more cards and press **Insert**. To select several, hold Ctrl (Cmd on a Mac) or Shift, or tap them on a phone. The numbers on the cards show the order. For each image the dialog asks for:

- **Alt text.** It is required. Tick **Decorative** for an image that needs none.
- **Caption.** Optional.
- **File name.** The editor suggests a name made from the alt text when the current name comes from a camera, such as `img-4021`. A changed name renames the file.

One image becomes `![alt](file "caption")`. Several images can become a [carousel](carousels.md) or separate images. Inserting is one undo step.

### Creating a carousel

Press **Carousel** above the cards, click two or more images in the order to show them, and press **Create carousel**. A click on a chosen card takes it out again; **Cancel** or Escape stops. The dialog then asks for the texts of each image and an optional name of the carousel. There you can also change the order: drag the images, or use **Up** and **Down**. With two or more cards selected before, **Carousel** opens the dialog at once. A carousel that is in the text already is changed in the text.

### Other actions

Each card has a menu:

- **Set as cover** writes `cover` in the front matter.
- **Rename** renames the file and every reference to it in the post. It renames nothing, and says why, when a reference or an `images:` setting would not apply to the same file afterwards. This happens with forms that it cannot rewrite, such as an `images:` map on one line, and while the front matter has errors. A bare file name under `images:` is renamed only when it applies to that image alone. A name in the `photos` list of a map that chooses several images is written out, so that the map still shows them. When entries under `images:` would make the change possible, the editor names them.
- **Delete** removes the file after a confirmation. It is refused while the text, a link, raw HTML, a map or a front-matter field names the file, while an `images:` entry that applies to this file only sets something for it, and while the front matter has errors. Remove the reference or the entry first. A bare name under `images:` also applies to files of that name in folders. An entry that applies to another file too stays, and does not stop the deletion.
- **Location** shows the position in the original, the [policy](location-policy.md) that applies and what the published image will carry. You can set `strip`, `coarse` or `keep` for this image. The change applies to this image only. The editor refuses, and says why, when the front matter would also change another file.

## Videos

The editor also takes `.mp4` and `.webm` files, by drop or with **+ Add images**. It checks the content as the build does: an `.mp4` file must start with an `ftyp` box and a `.webm` file with an EBML header. A file with a video name and other content is refused with the reason, and so is a Git LFS pointer file. A video file with another extension, such as `.mkv`, is refused too. The rules of images apply: a safe name, no overwrite, nothing new for the same bytes, and at most 100 MB.

After the upload, the editor inserts this line at the cursor, also when the same file was beside the post already:

```
::video{src="walk.mp4"}
```

Add a title in square brackets, `::video[Walking to the shop]{src="walk.mp4"}`, and the other attributes of [Videos](videos.md) as you need them.

The deck lists the video files beside the post under the cards, with a mark when the post plays them. **Insert** beside a video inserts its line again. The editor never renames, deletes or uses a video as a cover.

The build refuses a video over [`maxMediaFileBytes`](configuration.md#size-limit-of-media-files). The editor saves such a file, but shows a warning with its size and the limit.

## Publish

**Publish** commits the open post and pushes it with `git`, using your own git configuration, credentials and hooks. The editor stores no credentials. It does these steps:

1. Saves the post.
2. Builds the site as `coffer build` does and shows errors and warnings. Errors stop the process.
3. For a draft, asks whether to remove `draft` or push it as a draft. If you remove `draft`, it builds the site again with the text as you will push it. If this build, the lock or the commit fails, it puts `draft` back and commits nothing.
4. Shows the files that will be committed: the post and the files in its folder, images and videos included. Nothing outside the folder is included, and other staged work stays as it is.
5. Asks for a commit message. The default is `Publish: {title}` or `Update: {title}`.
6. Commits, then pushes the current branch to its upstream. Hooks run. With [media originals](media.md) and no installed hooks, the editor locks and uploads the originals first.

The editor refuses, and says what to do in a terminal, when the folder is not in a git repository, git is on a detached HEAD or in the middle of a merge or rebase, the branch has no upstream, or the branch is behind its upstream. It never pulls, merges or forces a push. A message gives a command only when the command leaves your other files and staged work as they are.

It also refuses when git would leave a file out of the commit, or commit it under an old name:

- A file or a folder above it was renamed in case or Unicode form only. `git mv` is not enough: rename it back, or commit the new name in git yourself.
- A folder of the post holds another git repository that is not a submodule.
- git is told to ignore the changes of a file (`assume-unchanged` or `skip-worktree`).
- git ignores the lock file of the media originals.
- The post is a link to a file elsewhere.

If the commit works and the push fails, the commit stays and the button changes to **Push again**.

Publish handles one post. Changes to other files are listed as not included. Git must be on the `PATH`. Git cannot ask for a password in the browser, so set up a credential helper or an SSH key first.

## Collection items

The list page has one group for each [collection](collections.md) too, in the order of its index. An item with `draft: true` or a date in the future is marked, as a post is. A wrong field value does not hide an item: open it and correct the value in the form. An item with no usable title, such as `title: 1984`, or with front matter that cannot be read, is listed with its problem and cannot be opened. Correct its file in a text editor.

**New item** asks for a collection, a title and the required fields. It writes `{dir}/{slug}/index.md` with `draft: true`, and makes the slug from the title as for a post. It never overwrites an item. It does not ask for `draft`, for `image` and `file` fields, or for a field with a `default`: add a file on the page of the item. An item with `draft: true` needs its required values too, so the build fails until you give them.

The form has one control for each field of `item.fields`: a text field or area, a date or date-time picker, a number field, a checkbox, a select, a list whose values you add one by one, or, for `image` and `file` fields, a choice of the files of the deck. A list of files offers them too. The editor uploads pictures and videos only. For a file such as a PDF, copy it into the folder of the item and reload the page: the choice of a `file` field then has it. Other keys, `draft` among them when it is not a field, are in **More front matter**. With `item.body: none` there is no text pane.

An item that is a folder has a deck for its pictures and videos, with the actions of [a post](#images). **Set as cover** writes the first field of type `image`; a collection without one has no cover action. **Rename** also renames the file in `image`, `file` and list fields. It refuses, and says why, for a file that a `markdown` field shows.

An item that is one `{slug}.md` file has no folder. When you add a file, the editor offers to convert it to `{slug}/index.md`. The address of the item does not change. The files that the item uses stay where they are, and the editor writes `../` before their names. It does not convert, and says why, when it cannot do this: for example for a picture in a `markdown` field, or a field that takes its default file.

**Publish** works as for a post. It commits the folder or the file of the item, and nothing else; after a convert also the removal of `{slug}.md`. A file outside the folder of the item, such as `../boat.jpg`, is not committed: commit it in git yourself. It also refuses a link in the item folder that leads outside it. The editor does not open an item that it reaches through a link.

## Catalog items

The list page has one group for each [catalog](catalogs.md). An entry follows its card and shows as `{card} / {title}`.

**New item** asks for a catalog, a title, the card and the required fields. Leave the card empty to make a new card. The new item is a draft in `{dir}/{slug}/index.md`. In a catalog with a basket, the form warns until the item has a price or `ask: true`; without one it cannot be published.

The form has a control for every key of an item, and for the `fields` of the catalog. You change prices, sizes, extras and kits without YAML:

- **Sizes with prices**, **Extras with prices** and **Optional components with prices** are text areas with one `name: price` per line. The last colon divides them. Leave the price out for an extra by agreement. For an optional component, the name is its slug.
- **Components of a kit** offers the items with a fixed price. Add the same item twice when the kit holds two.
- The keys for a price by amount, a price range and the availability are under **More fields**.

A problem shows beside the form. A warning, such as that of an [incomplete price](catalogs.md#incomplete-prices), looks different and does not stop **Publish**. Pictures, the conversion to a folder and **Publish** work as for a [collection item](#collection-items), but there is no cover: the photos come from the text.

The introduction of a catalog, `{dir}/index.md`, is not in the list. Edit it in a text editor.

## The editor API

The API through which a plugin makes its documents editable (`editor.kinds`, see `coffer/plugin`) is experimental. It can change in a minor release. The built-in plugins `blogs`, `collections` and `catalogs` use it.

## Limits

- Markdown only: there is no rich-text mode.
- No deleting of posts, and no other git operation than Publish.
- No image editing.
- One person at a time.
