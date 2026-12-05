---
title: What your photos reveal
date: 2026-01-04
tags: [guide/photos]
summary: Where a photo was taken, which camera took it, and who can see that.
---

A photo file can record where it was taken, and which camera and settings took it. You decide what the site publishes.

## Location

- `strip` removes the position.
- `coarse` rounds it to about a kilometre.
- `keep` publishes the exact position.

A published position can also put a map on the post.

## Camera

- `strip` removes the camera data.
- `keep` publishes the make and model of the camera and lens, the exposure time, aperture, ISO and focal length.

The time when the photo was taken is not copied into the published image.

## Where to set it

Your new site removes both. This line is in `coffer.yaml`:

```
location: { default: strip, camera: strip }
```

You can set other values for one post in its front matter:

```
location: coarse
camera: keep
```

For one photo, list it in the front matter:

```
images:
  walnut-box.jpg:
    location: strip
```

In the editor, an image with a position has a **GPS** mark. Its menu has **Location and camera…**, which shows what will be published and lets you change it.

![The Location and camera window of a photo: the position in the original, the policy in force and what the published image carries.](location-panel.webp "A photo with a made-up position, on a site that strips it.")

A tag in `content/blog/tags.yaml` can set `location` and `camera` too. The most specific setting wins: first the photo, then the post, then its tags, then the site. When two tags of a post disagree, the stricter value wins.

After each build, coffer lists the posts that publish exact locations. When there are none, it prints:

```
Posts publishing exact locations: none
```

## What these settings do not cover

These settings are for photos. A video that a post shows from its folder is published as it is. A GPX track file in the folder of a post is published with its exact positions, unless the `tracks` list of the post leaves it out. Remove what you do not want to show before you add such a file. And whatever you can see in a picture stays visible.

## Your repository

The site does not publish your original photo files. But originals in git keep their location and camera data. Anyone who can read the repository can read that data. When you delete a photo later, it stays in the history of git.

Drafts are not on the site, but once you commit or push them, they are in the repository too.

Keep the repository private. When the bootstrap script makes a repository on GitHub, it makes a private one.

## Originals outside git

This step is optional. With a `media` block, git holds only a list of your originals, and the files themselves go to a store. This example uses a folder beside the folder of your site. Add the block to `coffer.yaml`, at the left edge, outside `sites`:

```
media:
  store: { type: fs, dir: ../originals }
```

Then:

1. Run `npx coffer media gitignore` and add the lines that it prints to `.gitignore`.
2. Add the line `media.lock.json text eol=lf` to `.gitattributes`.
3. If git already tracks photos, run `git rm --cached` with the name of each one. The files stay on your disk. Earlier commits still hold them.
4. Run `npx coffer media lock`, then `npx coffer media push`.
5. Commit `coffer.yaml`, `.gitignore`, `.gitattributes` and `media.lock.json`.

Run `npx coffer hooks install` once in the repository. Then git keeps the list and the store up to date when you commit and push.

Back up the store. The deployment that the bootstrap script sets up does not fetch originals, so it needs two changes: a store that GitHub can reach, such as an S3-compatible bucket, and a step in the workflow that runs `npx coffer media pull` with the keys of the bucket.
