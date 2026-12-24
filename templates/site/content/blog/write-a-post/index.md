---
title: Write a post
date: 2026-01-06
tags: [guide/writing]
summary: Title, date, tags, drafts and scheduled posts.
---

## A new post

In the editor, open **New post**. Give a title. The date, tags and slug are optional. The slug is the last part of the address of the post.

![The New post form, filled in with the title A shelf of ash and the tag workshop/shelves.](new-post.webp)

A new post is a folder in `content/blog`, with its text in `index.md`. The name of the folder is the slug, so the address stays the same when you change the title. To change the address, change the slug in the form of the post and press **Rename**. The old address of a published post then leads to the new one.

You can also make a post in a terminal, in the folder of your site:

```
npx coffer new blog "A box of walnut" --tags workshop/boxes
```

## Front matter

A post starts with a block of settings between two lines of `---`. The editor shows them as a form.

```
---
title: A box of walnut
date: 2026-03-14 18:30
tags: [workshop/boxes]
summary: One box, two evenings.
draft: true
---
```

## Title and date

Every post needs a title and a date. Write the date as `2026-03-14`, or with a time as `2026-03-14 18:30`. It is read in the time zone of your site, which is set in `coffer.yaml`. The blog lists the newest post first.

## Tags

Tags are optional. A slash makes a tree: a post tagged `workshop/boxes` is also listed under `workshop`. Use letters, digits, spaces, dots, hyphens and underscores. A tag starts with a letter or a digit. In the form, click the tags field to choose from the tags that you use already, or type a new one and press Enter.

Each tag gets its own page. To give a tag a longer name or a description, edit `content/blog/tags.yaml`.

## Drafts

A new post is a draft: its front matter says `draft: true`. The preview shows it with a **Draft** banner. The published site leaves it out.

When you publish a draft, the editor asks you to choose:

- **Remove draft and publish** removes the draft mark, then commits and pushes.
- **Push as draft** commits and pushes the post, and it stays off the site. The text is then in your repository.

## Scheduled posts

A post with a date in the future is scheduled. The preview shows it as **Scheduled for** its date. The site leaves it out until a build runs on or after that date.

Publish the post and choose **Remove draft and publish**, because a draft never appears. If you set up the deployment with the bootstrap script, a job on GitHub looks about once an hour for posts that are due, and builds the site again. GitHub can start the job late. Without a deployment, the post appears in the next build that you run after its date.
