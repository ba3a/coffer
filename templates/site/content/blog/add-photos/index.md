---
title: Add photos
date: 2026-01-05
tags: [guide/photos]
summary: Drop photos on the editor, insert them and describe them.
---

Here are three steps: the images of a post, the questions for inserting them and the finished carousel on the site.

:::carousel[From the deck to the page]
![The text of a post in the editor, and under it the deck with three images. One has a GPS mark and two are marked as used.](deck.webp "The deck of a post.")

![The insert dialog over the editor, with Carousel chosen and fields for alt text, caption and file name of the first image.](insert-dialog.webp "The questions for inserting two images.")

![A finished post on the site with a carousel that shows the first of two images, with arrow buttons below.](site-carousel.webp "The carousel on the site.")
:::

## Drop

Open a post in the editor. Under the text is the deck, which shows the images in the folder of the post. To add photos:

- Drop the files on the editor.
- Paste an image.
- Press **+ Add images**.

The editor takes JPEG, PNG, APNG, WebP, GIF and HEIC files of up to 100 MB each. It saves them in the folder of the post under safe names: `IMG 4021.HEIC` becomes `img-4021.heic`. It does not overwrite a file. It also takes MP4 and WebM videos, and puts a `::video` line for each one in your text.

## Insert

Click an image in the deck, then press **Insert**. To select several images, hold Ctrl (Cmd on a Mac) or Shift while you click. On a touch screen, tap each one.

For each image, the editor asks for:

- **Alt text**, which is required unless you tick **Decorative**.
- **Caption**, which is optional.
- **File name**. A new name renames the file. If the file still has a name from a camera, press Tab after the alt text to get a name made from it.

One image becomes this line in your text:

```
![A walnut box with an open lid.](walnut-box.jpg "The first coat of oil.")
```

The words in square brackets are the alt text. The words in quotes are the caption.

## Carousel

A carousel shows images one at a time in the width of the text. To make one, press **Carousel** above the deck, click the images in the order to show them, then press **Create carousel**. You can give the carousel a name, and still change the order before you insert it. In your text, it looks like this:

```
:::carousel[The box, step by step]
![Four walnut boards on a bench.](boards.jpg)

![The glued box in two clamps.](clamps.jpg "Left overnight.")
:::
```

A carousel holds only images.

## Alt text

Alt text is for a person who cannot see the picture. Say what the picture shows, in a short sentence. A screen reader reads it aloud.

An image that is only decoration can have empty alt text. The build still lists it as a warning, and so does Publish.

## The cover and other actions

Each image in the deck has a menu. **Set as cover** makes the image the cover of the post, which link previews use. **Delete** removes the file. The editor refuses to delete an image that the post uses.

You do not need to resize your photos. The build makes smaller copies for the web and does not publish the original file.
