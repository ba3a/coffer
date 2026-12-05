# The starter content

The posts of a [new site](init.md) are its manual. A user reads them in the preview.

The owner of the site deletes them when they are no longer needed: delete their folders in `content/blog`. No post links to another, so deleting any of them breaks nothing. The tags of the manual are in `content/blog/tags.yaml`; replace them with your own.

The posts show screenshots of the editor and the site. In **Add photos**, three of them form a carousel.

| Post | Folder | Content |
| --- | --- | --- |
| Start here | `start-here` | The launchers, the editor and Publish. |
| Write a post | `write-a-post` | Title, date, tags, drafts and scheduled posts. |
| Add photos | `add-photos` | Adding and inserting images, carousels and alt text. |
| What your photos reveal | `what-your-photos-reveal` | Location and camera data, the repository and originals outside git. |
| Put the site online | `put-the-site-online` | The deployment script step by step, the API token, Actions minutes and the 60-day rule for schedules. |
| When something fails | `when-something-fails` | A broken link, a failed update and a failed deployment. |
| Update coffer | `update-coffer` | The pin, the changelog, the checks and the lock file. |

## For maintainers

The posts are in `templates/site/content/blog/`, so each release ships the manual that matches it. Their dates are in the past and set their order.

- Write plain English, with no personal details and made-up names only.
- Show terminal output as text in a code block.
- Do not link one post to another.
- Make every statement match the code. When a command, a question of [`coffer deploy setup`](deploy.md#coffer-deploy-setup) or a limit changes, change the posts with it. The Actions figures repeat the [limits](deploy.md#limits-of-github-actions).

`test/init-template.test.js` checks the topics of the posts, the questions that the deployment post quotes and its sample of a broken link.

## Screenshots

The posts use two kinds of screenshots: the editor and the site, which a script makes, and Cloudflare and GitHub screens, which a person takes. Terminal output is not a picture; show it as text.

All images below `templates/` ship in the package. Together they stay below 2 MB and carry no EXIF, XMP or IPTC data. `test/starter-images.test.js` checks both.

### Editor and site screenshots

`scripts/screenshots.js` is in the coffer repository, not in the package. It needs Playwright, which is not a dependency of coffer. Install it without saving it, then run the script in the checkout:

```
npm install --no-save playwright
npx playwright install chromium
node scripts/screenshots.js
```

Without Playwright or its browser, the script says what is missing and exits 1.

The script:

1. Makes a new site with `coffer init` in a temporary directory and adds made-up posts with drawn pictures.
2. Builds the site and starts the preview with the editor on a free port.
3. Captures each shot of its list, `SHOTS`. It stops if a page shows the editor token or a local path.
4. Makes each picture a WebP of at most 1200 pixels in width, without metadata.
5. Writes the pictures into the folders of their posts. If a shot fails, it writes none.

Run it again after a change of the editor or the theme. The pictures of one carousel need the same shape, or the carousel shows blank areas; a shot can set the size of the window and `clip` a region of it. `test/starter-images.test.js` checks the shape. To add a shot, add it to `SHOTS`, run the script, then add the picture to its post. The script builds the posts, so it stops at a post that names a missing picture.

### Cloudflare and GitHub screenshots

A person takes these by hand. No script makes them, and each post must read completely without them.

1. Use a Cloudflare account and a GitHub account that you made only for this, never your own.
2. Use made-up names only, for the account, the repository, the project and the site.
3. Crop or cover the account name, the email address, the account ID, every token and the browser profile. Cover with a solid shape; a blur can be read.
4. Remove all metadata from the image. Keep it small.
5. Save it in the folder of its post and add it to the post with alt text.

### Review

A person reviews every image, from the script or taken by hand, before it is committed. Look for names, email addresses, IDs, tokens, local paths and other personal details. No test can find these in a picture.
