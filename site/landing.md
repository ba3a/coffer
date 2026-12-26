---
layout:
  hero: markdown
  visual:
    hero: pre
    timeline: ul
    spec-example: pre
    quick-start: pre
  dogfood: plain
  when: span class="lp-when"
  brand: 0
  strings:
    terminal_title: "a post, as you type it"
    hero_terminal: A short post in coffer, with a title, a date, two sentences and a photo.
    dogfood_terminal: The build-info.json that ba3a.dev serves, with the commit of every repository its documentation came from.
accent:
  light:
    accent: "#9a6b1f"
    accent-text: "#7c5516"
    accent-soft: "#f4e8cc"
    term-accent: "#e0b25c"
  dark:
    accent: "#d9a84e"
    accent-text: "#d9a84e"
    accent-soft: "#2b2214"
    term-accent: "#e0b25c"
---

<div class="section-marker" id="hero"></div>

###### For people who write and take photos

# Write the story. Add the photos. Publish.

Your own website from texts and photos. coffer resizes the pictures and removes their location and camera details unless you say otherwise.

[See how it works](#how-it-works) [Technical details ↓](#under-the-hood)

- Needs a one-time technical setup
- No tracking unless you switch it on
- Free and open source
- Early days: one author, version 0.7.0

```markdown
---
title: A day in the valley
date: 2025-07-12
---

We left at six.
The ridge was clear by nine.

![The ridge at nine](ridge.jpg)
```

<div class="section-marker" id="problem"></div>

###### The problem

## Publishing photos is more work than writing

Shrink every picture. Remove the location that shows where you live. Keep the full-size files somewhere safe. Check that no link is broken. Add a search box. Upload it all.

Miss one step, and a reader finds it before you do. coffer does these steps the same way every time.

<div class="section-marker" id="audience"></div>

###### Who it's for

## For people with something to show

- **🥾 Hikers and travellers.** Stories with many photos, and maps of where you walked.
- **🔨 Makers with a journal.** Woodworking or any other craft, one post per project. [my.ba3a.dev](https://my.ba3a.dev) is a journal of this kind, written in Russian.
- **📷 Careful photographers.** You choose what each photo tells about where you were and which camera you used.
- **💻 Developers.** A devlog, a CV, a page for each project (in releases after 0.5.5, also in separate groups), press kits for games and documentation pulled from your repositories.

**Not for you** if you want to sign up and start in a browser, pick from thousands of designs or ask a large community for help.

![A home page and a post of the made-up example site: a woodworker's profile with links to a CV, and a story about a walk with a photo.](../docs/screenshot.png)

<div class="section-marker" id="how-it-works"></div>

###### How it works

## One setup. Then write, look and publish.

After the one-time setup, you start the editor on your computer with one command and work in your browser. A new site includes a file that does this: on Windows, you double-click it. A second file sets up putting your site online with Cloudflare Pages, a hosting service. It asks you questions, and you need accounts at Cloudflare and GitHub. Putting your site online this way is optional.

| Step | What happens | Safety net |
|------|--------------|------------|
| **01 · write** | Type your story and drop in photos. The real page appears beside your text. | Your work is saved as you type. |
| **02 · look** | Check the page, with its photos and map, before anyone else sees it. | A draft does not appear on your site until you publish it. |
| **03 · publish** | Press Publish. coffer sends the post off, and your setup puts it online. | A broken link or a missing picture stops it, and you see where the problem is. |

![The post editor showing the example site: the text of a post on the left and the finished page on the right.](editor.png)

The editor uses Markdown: plain text with a few marks, such as `**bold**`. It is not a word processor, and it does not delete posts. In releases after 0.6.1, you can pick from the tags you already use, change every setting of a post in a form, and give a post a new address. A post that is already online keeps its old address working too. A button there makes a carousel, a row of pictures that readers flip through, from the pictures you click. In releases after 0.5.5, it also adds and edits the entries of your own collections, such as a gallery or a reading list. In releases after 0.6.2, it also adds and edits the things in your shop, with their prices. In releases after 0.5.2, you can drop a video file into a post too, and the editor puts the video in the text for you.

<div class="section-marker" id="features"></div>

###### What you get

## The chores are done for you

- **📍 Private by default.** Where a photo was taken is hidden unless you choose to blur it to about a kilometre or show it. Choose for the whole site, a topic, a post or one photo.
- **🖼️ Photos sized for the web.** Add the full-size file. Visitors get smaller copies, and your original is never published.
- **🎞️ Moving pictures keep moving.** In releases after 0.4.0, an animated GIF, PNG or WebP picture stays animated on your site, at its full size. Visitors who ask their device for less motion see its first frame instead. The check before you publish makes sure no frame was lost on the way. In releases after 0.5.2, you can also drop them into the post editor, which marks them as animated.
- **🗺️ Maps of your walks.** Add the track from your phone or watch as a GPX file, and the post gets a map. A track shows the exact route, so add only what you want to share.
- **🎬 Videos that wait for a click.** Link a YouTube or Vimeo video, among others. By default their player loads only when a reader clicks.
- **🔎 Search and subscriptions.** Readers can search your posts, or follow new ones in a feed reader.
- **🗂️ Your own kinds of pages.** In releases after 0.5.5, you can add your own kinds of pages, such as a photo gallery, with a few lines of settings, and fill them in the same editor as your posts. Readers can follow them in a feed reader, and the menu can link to them.
- **🧺 A shop window.** In releases after 0.6.2, you can show the things you make, with photos and prices. If you want, visitors can fill a basket. It writes the order as a message, and they send it to you by Telegram, WhatsApp or email. The site takes no payment. If you add WhatsApp, everyone can see your phone number.
- **🧩 Room for more.** In releases after 0.5.5, a developer can write a plugin, a small add-on that gives your site a new feature.
- **🏷️ Topics and series.** Sort posts by topic and subtopic. Link the parts of a long story in order.
- **🕒 Write now, publish later.** Give a post a future date, and it waits for that day.
- **📄 Your CV in three forms.** Write it once in one text file, and get a web page, a Word file, a PDF and a short profile on the front page. You edit that file outside the post editor.
- **✒️ Tidy typography.** Straight quotes and double hyphens become proper quotes and dashes on the page.
- **📖 A manual to start with.** The first posts of a new site explain, with pictures, how to write, add photos and more. Delete them when you are done.

<div class="section-marker" id="under-the-hood"></div>

###### Technical details

## Under the hood

coffer is a static site engine. It turns a folder of Markdown and photos into plain files that any static host can serve: no server, no database, no JavaScript needed to read a page. The rest of this page is for the person who sets it up.

- **A new site in one command.** `coffer init` writes a site that builds at once and stays on its release until you change the pin.
- **Writer launchers.** A new site has `write.cmd` and `write.sh`. They check for Node.js and git, run `npm install` if coffer is not installed, and run `coffer write`. It installs what changed. In a git repository, when the lock file is new or changed, it builds, checks and commits it. Then it opens the editor.
- **Deploy command.** `coffer deploy` checks a finished build and uploads it to Cloudflare Pages, as the `deploy` block of the site says. `--dry-run` lists the files without an upload. `coffer deploy verify` then checks that the deployed site answers.
- **Deployment setup.** A new site has `bootstrap-deploy.cmd` and `bootstrap-deploy.sh`, which run `coffer deploy setup`. It needs the GitHub CLI `gh`. It asks for the address and the Cloudflare Pages settings and writes them into `coffer.yaml`. If the site is not on GitHub, it offers to make a private repository there. It makes the Pages project, stores your API token and account ID as GitHub secrets, writes the CI workflows, commits, pushes and checks the deployed site. It shows each change and asks first.
- **Mistakes fail the build.** `coffer build` exits 0 only when every link, image and project reference resolves, on every page (home page, CV, project pages, guides and press kit included), and no raw HTML points at a file that is not published. A bad value is reported with `file:line:column`.
- **The output is checked.** `coffer check` reads the finished files. It verifies links, anchors, preview metadata, feeds, the sitemap, the location policy of every image, the frames and delays of every published animation, and that each published video file is still the file the build wrote and carries no more location data than its policy allows.
- **CV from one file.** `cv.yaml` (JSON Resume keys) gives `/cv/`, a DOCX file, a PDF and schema.org `Person` data. A PDF needs Chrome, Chromium or Edge where the site is built. [The CV](../docs/cv.md)
- **Location and camera policy.** `location` is `strip`, `coarse` or `keep`, and `camera` is `strip` or `keep`. Both default to `strip`. When tags disagree, the strictest wins. `location` applies to local videos too. In releases after 0.6.0, the build also fails when a file that it copies as it is, such as a theme asset or an SVG, holds a location the site does not allow.
- **Originals out of git.** A lock file goes into git, the content into an S3-compatible store such as Cloudflare R2, and git hooks keep them in step.
- **Project documentation.** Guides pulled from the project's own repository, plus a reference generated from its source.
- **Several project sections.** In releases after 0.5.5, `projects` can be a list, such as `made` and `games`. Each section has its own address, page of projects and navigation entry. The home page shows the featured projects of the first one.
- **Features off by name.** In releases after 0.5.5, `disable: [home, cv]` on a site turns off `blogs`, `home`, `projects`, `cv` or `collections`; in releases after 0.6.2, also `catalogs`. Their settings and files stay.
- **Catalogs.** In releases after 0.6.2, `catalogs` describes a showcase or a small shop. A price is fixed, by amount, by size, a range or by agreement, with extras. A kit names its components, and coffer calculates the saving. `order_from` and `order_by` open and close the orders of an item. The basket is a script: it keeps slugs, choices and counts in `localStorage`, and opens a Telegram, WhatsApp or email address with the message. The site cannot know whether the message was sent. Without JavaScript, the pages still show every price and contact. [Catalogs](../docs/catalogs.md)
- **Plugin API (experimental).** In releases after 0.5.5, `plugins` in `coffer.yaml` loads a plugin from a path or a package. It imports `coffer/plugin` and can add pages, settings, navigation entries, feed links, commands, dev routes and documents for the editor. A plugin is code that runs with your rights. [Plugins](../docs/plugins.md)
- **Blogs and feeds.** A tag tree with a page for every subtree, series, full-post index pages if you want them, and Atom feeds per blog, tag, series and project.
- **Animations.** In releases after 0.4.0, animated GIF, APNG and WebP originals are published as animated WebP with every frame, delay and the loop count. GIF, APNG and lossless WebP stay lossless. A press kit download of an APNG stays a PNG file. They are never resized. `images.maxAnimationPixels` limits their size. Under `prefers-reduced-motion: reduce`, pages show a still of the first frame, without JavaScript.
- **Large animations become videos.** In releases after 0.5.2, an animation in a text whose animated WebP is larger than `images.animationToVideoBytes` (default 5 MiB) becomes a silent VP9 WebM video with every frame and delay, when ffmpeg is installed. ffmpeg is optional. Without it, or for an animation that cannot become a video (transparency, a cover, a project picture, an image in a link), the animated WebP stays and the build warns with the reason. The build lists each large animation. A machine without ffmpeg publishes other files, so CI needs ffmpeg too. `null` turns conversion off.
- **File size limit.** In releases after 0.4.0, `maxMediaFileBytes` limits every published media file: image variants, viewer and still files, downloads, SVG logos, local videos and trailers. A larger file fails the build, and the message names the file, its size and the limit. The default comes from the deployment strategy (25 MiB for Cloudflare Pages, and without a `deploy` block). `null` turns it off.
- **Videos.** YouTube, Vimeo, PeerTube, Rutube, VK Video or a video file (MP4 or WebM) beside the text, in a post or on any other page, with chapters and links to a time. A video file can loop silently, and it does not start by itself for visitors who ask for reduced motion. coffer checks that the file really is a video. It applies the location policy of photos to the file and changes nothing else; a file without location data is copied byte for byte.
- **Typography by language.** Rules for English, Russian, German, French and Armenian (experimental), applied at build time. The Markdown stays as typed. An optional large initial can open each post.

<div class="section-marker" id="timeline"></div>

###### Publishing

## After setup, a push publishes

This is the pipeline behind ba3a.dev. coffer ships the commands and the git hooks. It also ships the deployment setup for Cloudflare Pages: `bootstrap-deploy` in a new site writes the CI workflows that deploy on a push and check every hour for a due post. These workflows do not fetch originals that are kept outside git. coffer writes no workflow for another host.

- **Write** · *you* · A Markdown post and its photos in one folder. `coffer dev` shows it with live reload, drafts included. `coffer dev --edit` adds the browser editor.
- **Commit** · *you* · The pre-commit hook records the originals in `media.lock.json`: a path, a SHA-256 and a size per file. The photos stay out of git.
- **Push** · *you* · The pre-push hook uploads the originals the store lacks to a private bucket, and stops the push if that fails. The editor's Publish button commits and pushes for you.
- **Build** · CI pulls the originals, runs `coffer build`, then `coffer check --w3c`.
- **Deploy** · The folder goes to Cloudflare Pages, and a smoke test checks the live site.
- **Refresh** · Every 15 minutes a job runs `coffer rebuild-needed`. It rebuilds when a scheduled post is due or a documentation repository has moved.

<div class="section-marker" id="spec-example"></div>

###### The input

## A post is just Markdown

Front matter says when it was written, what it is about and how much to reveal. Only `title` and `date` are required.

A photo can carry its own policy. A post that publishes an exact position is listed by every build, so a mistake is easy to see before you push.

```markdown
---
title: A day in the valley
date: 2025-07-12
tags: [hiking/alps]
location: coarse
images:
  summit.jpg:
    location: keep
---

We left at six. The ridge was clear by nine.

![The ridge at nine](ridge.jpg)
```

<div class="section-marker" id="compare"></div>

###### Why not Hugo

## Hugo is faster. coffer does the rest of the chores.

Hugo is a fast static generator with a large ecosystem and thousands of themes. If that is what you need, use it. coffer is for the case where the work is everything around the pages.

| What you need | coffer | With Hugo, typically |
|---------------|--------|----------------------|
| Location and camera data | A policy per site, tag, post or image. `coffer check` reads the published files back and fails on a mismatch. | A script of your own, and no check of the output |
| Original photos | A lock file in git, the originals in an S3-compatible store, git hooks that sync them | Git LFS, or a script of your own |
| Scheduled posts | A future-dated post appears when it is due. `rebuild-needed` rebuilds only when something changed. | Future posts are skipped until a rebuild, so you schedule the rebuild yourself |
| Docs of another repository | Cloned at build, rendered in your theme, with a generated reference | Hugo Modules, or a copy step |
| Broken links and images | The build fails with `file:line:column`, and `coffer check` inspects the output | Often a separate link checker |
| Search | Built in, with word forms | An add-on you wire up |

### What you give up

- It is version 0.7.0 with one maintainer. Before 1.0 a minor version may need a change in your site, and the changelog says so.
- It needs Node.js 24 or newer.
- There is one default theme and the one you write. There is no theme gallery.
- It is developed and tested on Windows and Linux.

<div class="section-marker" id="dogfood"></div>

###### Dogfooding

## coffer builds the site you're reading

ba3a.dev and my.ba3a.dev are two sites from one repository, built with coffer and published to Cloudflare Pages by a push to `main`.

- **2** · sites built from one repository
- **3** · repositories whose documentation is pulled at build time: coffer, roto and specloop
- **15 min** · between checks for a due post or a new commit in a documentation repository
- **0** · servers or databases behind the live site

The `build-info.json` this site serves, as it was on 2 December 2026. Every build writes one, and `coffer rebuild-needed` compares it with the live repositories.

```json
{
  "builtAt": "2026-12-02T17:51:20.669Z",
  "engineVersion": "0.3.2",
  "sources": {
    "coffer": {
      "url": "https://github.com/ba3a/coffer.git",
      "ref": "main",
      "sha": "ccb4be11acd1c89e637a30f32c7127c884c1e581",
      "landing": {
        "file": "site/landing.md",
        "sha": "ccb4be11acd1c89e637a30f32c7127c884c1e581"
      }
    },
    "roto": {
      "url": "https://github.com/ba3a/roto.git",
      "ref": "main",
      "sha": "e36feb6b32307b187a461bc03b69a004fb78ac92",
      "landing": {
        "file": "site/landing.md",
        "sha": "e36feb6b32307b187a461bc03b69a004fb78ac92"
      }
    },
    "specloop": {
      "url": "https://github.com/ba3a/specloop.git",
      "ref": "main",
      "sha": "457abd02ba52071fbea87211ed39d56e42a94b5a",
      "landing": {
        "file": "site/landing.md",
        "sha": "457abd02ba52071fbea87211ed39d56e42a94b5a"
      }
    }
  },
  "nextScheduledAt": null,
  "typographyRulesVersion": 1
}
```

> **The docs of coffer itself are built this way.** The guides under [/made/coffer/docs/](../docs/README.md) come from the `docs/` folder of the coffer repository. Push a change there and this site picks it up within the hour. So does this page: it is the `site/landing.md` file of that repository, set as the project's `landing`.

<div class="section-marker" id="quick-start"></div>

###### Quick start

## Build the example site

You need Node.js 24 or newer and git. The optional deployment setup also needs the GitHub CLI `gh`, signed in, and accounts at GitHub and Cloudflare. The example is a made-up woodworker's journal (in releases after 0.5.5, with a photo gallery; in releases after 0.6.2, with a small shop), and it builds from a fresh clone with no other setup.

```bash
git clone https://github.com/ba3a/coffer.git
cd coffer
npm install
npm run example
npx coffer serve example/dist/workshop
# then open http://localhost:8080/

# live preview with drafts, reloads on save
npx coffer dev --config example/coffer.yaml

# the same, with the editor; it prints the link to open
npx coffer dev --edit --config example/coffer.yaml
# workshop editor: http://localhost:4000/__coffer/edit/?token=...

# the same, and open that link in your browser
npx coffer dev --edit --open --config example/coffer.yaml

# add coffer to a project you already have
npm install git+https://github.com/ba3a/coffer.git#v0.7.0
```

```console
$ npx coffer build --config example/coffer.yaml
warning: workshop: content/projects/kerfcalc/project.yaml: docs.reference: "Kerf.spacing" (Functions) has no documentation
workshop: 6 post(s), 44 page(s) -> …/dist/workshop
Posts publishing exact locations (2)
  content/journal/mountain-weekend.md: 1 image(s)
  content/journal/ridge-walk/index.md: 1 image(s), 1 track(s)

$ npx coffer check --config example/coffer.yaml
workshop: 46 page(s), 13 feed(s), 46 image(s) checked, no failures
```

To start your own site with 0.7.0, run `git checkout v0.7.0` in the clone, which has the main branch. Then copy `example/coffer.yaml` and `example/content`, and change the names and the texts. Pin a release tag, not the main branch.

One command makes your own site with one blog: `coffer init`. The new site pins the release that made it. Its first posts are a short manual with screenshots, from writing to putting the site online and updating coffer, that you can delete. It writes nothing if a file it needs is already there or the folder belongs to another site. [All options](../docs/init.md)

The installer below takes the newest release. Run it outside the clone of coffer.

```bash
npx --yes "git+https://github.com/ba3a/coffer.git#semver:*" init my-site
cd my-site
sh write.sh        # on Windows: double-click write.cmd
# the launcher installs coffer and opens the editor; or step by step:
# npm install
# npm run build
# npm run check
# npx coffer dev --edit
# optional: put it online with Cloudflare Pages; on Windows: double-click bootstrap-deploy.cmd
# sh bootstrap-deploy.sh
```

<div class="section-marker" id="faq"></div>

###### FAQ

## Questions people ask

### Do I need to know how to code?

Not to write. To set up the site, the publishing and the hosting, you need someone who is comfortable with a terminal and git. After that, you start the editor with one command and write in your browser. Setup is shorter: one command makes the site, `write.cmd` or `write.sh` starts the editor, and `bootstrap-deploy` asks questions and sets up Cloudflare Pages. You still install Node.js, git and `gh`, make accounts at GitHub and Cloudflare, and create an API token.

### Can I write from my phone?

Yes, while your computer runs the editor and both are on the same network. Start it with `npx coffer dev --edit --host 0.0.0.0` and open the link it prints, using the address of your computer.

### Does it need a server or JavaScript?

No server and no database. The output is plain files, and reading a page needs no JavaScript. Search does need it, and the search page says so without it. So does the basket of a shop, in releases after 0.6.2; the prices and contacts show without it.

### Where can I host it?

Anywhere that serves a folder of files. `coffer serve` answers the way Cloudflare Pages does, and the build writes a `_redirects` file for hosts that read one. ba3a.dev runs on Cloudflare Pages. `coffer deploy` uploads a checked build there, and `coffer deploy setup` sets up the repository and the workflows. Deployment is optional, and Cloudflare Pages is the only host that `coffer deploy` uploads to. For another host, build the site and upload the contents of its folder in the build output yourself (`dist/blog` in a new site), without the file `.coffer-manifest.json`. See the [hosting notes](../docs/urls.md#hosting-notes).

### Do my photos end up in git?

Not with a `media` block. The originals stay in a folder or an S3-compatible bucket such as R2, B2 or MinIO, and git holds a lock file with the hash and size of each one. Without the block, as in a new site, the originals that you commit are in git with their location and camera data, so keep that repository private. The site publishes only the images derived from them.

### Can a site be in another language?

Yes. Each site has its own language and its own theme strings, and a blog or a post can set its own `lang`. The typography follows it. my.ba3a.dev is in Russian.

### Does it fix my quotes and dashes?

Yes, at build time. `"quotes"` and `--` in the source become the marks of the post's language, and nothing in the Markdown is rewritten. Set `typography: false` in front matter or `typography: { enabled: false }` for a site to turn it off.

### How stable is it?

It is 0.7.0 and follows semantic versioning. Before 1.0 a minor version may need a change in your site, and the changelog lists it. Pin a tag, and upgrade when you choose.

### Which systems does it run on?

It is developed and tested on Windows and Linux, and needs Node.js 24 or newer. The git hooks are POSIX shell scripts, which Git for Windows provides. macOS is not part of the tests.

<div class="section-marker" id="final-cta"></div>

## One setup. Then just write.

Write the story. Add the photos. Publish.

[★ Star coffer on GitHub](https://github.com/ba3a/coffer) [Read the docs](../docs/README.md)

---

coffer · Apache-2.0 · A "built with coffer" link is appreciated, not required.
