---
title: Start here
date: 2026-01-07
tags: [guide/writing]
summary: Start the editor, write, and publish.
---

The first posts of your new blog are its manual. Read them, then delete their folders in `content/blog`.

## Start the editor

Open the folder of your site.

- On Windows, double-click `write.cmd`.
- On other systems, run this in a terminal:

```
sh write.sh
```

The script needs Node.js 24 or newer and git. It says what is missing. The first start installs coffer, which needs the network and takes a while. Then the editor opens in your browser. To stop it, press Ctrl+C in the terminal window.

In a git repository, when `package-lock.json`, which lists the installed packages, is new or changed, the script builds and checks the site. If both pass, it commits that file, and `package.json` too if the coffer version in it changed.

![The finished example blog in a browser: a list of posts, each with its title and date.](site-blog.webp "A finished blog, here with made-up posts.")

## The editor

The first page lists your posts, newest first. Click a post to open it, or use **New post**.

![The list of posts in the editor, with New post, a filter box and the title of each post.](editor-posts.webp)

Your text is on the left and the finished page is on the right. A form above the text holds the title, slug, date, tags, summary and draft mark. The other settings are under **More fields**. The editor saves the file shortly after you stop typing.

The editor changes posts only. To change the home page, edit `content/home.md` in a text editor. The settings of the site are in `coffer.yaml`.

![A post open in the editor: the form above, the text on the left, the finished page on the right and the images below.](editor-post.webp)

## Publish

**Publish** saves the open post and builds the site. Errors stop it. Otherwise it shows the warnings and the files that it will commit. Then it commits the post with your message and pushes it with git. It includes only the files of this post.

Publish needs the folder of your site to be a git repository with a remote, and a branch that tracks it. A new site has none. The script `bootstrap-deploy.cmd` (on other systems, `sh bootstrap-deploy.sh`) can make them and put the site online. It asks questions and needs git, a GitHub account, the GitHub command line tool `gh` and a Cloudflare account.

A push alone does not put anything online. The site on the web changes only if a deployment is set up.

This site was made with coffer {{version}}.
