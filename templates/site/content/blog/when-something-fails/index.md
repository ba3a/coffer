---
title: When something fails
date: 2026-01-02
tags: [guide/upkeep]
summary: A broken link, a failed update and a failed deployment.
---

coffer stops at a mistake, so that it does not reach your readers. Read the message: it names the file or the step.

## A broken link

A link to a page that does not exist stops the build. The message gives the file, the line and the column:

```
content/blog/a-box-of-walnut/index.md:8:1 broken link '../walnut-bowl/'
```

Here line 8 of the post `a-box-of-walnut` links to a post that is not there. Open the post and correct the link, or remove it. A link to another post of your blog is written like this, with the name of its folder:

```
[the bowl](../walnut-bowl/)
```

A link to a draft or to a scheduled post works in the preview, but stops a normal build. A missing image gives a `missing image` message in the same form.

To see these errors, run this in the folder of your site:

```
npm run build
```

Then check the finished site:

```
npm run check
```

In the editor, a list under the preview shows the errors and warnings of the open post. Its heading is **1 problem in this post**, or names a higher number, such as **2 problems in this post**. Click an entry with a line number to go to that line. A post without problems has no list.

![The preview of a post with the list 1 problem in this post below it: a warning that an image has no alt text.](problems.webp)

## A failed update

`write.cmd` and `write.sh` build and check the site when `package-lock.json` is new or changed, for example after an update of coffer. If that fails, the script says `Nothing was committed.` and the editor does not open.

If the message names a post, correct the post. To open the editor in spite of the error, run:

```
npx coffer dev --edit --open
```

If `npm install` failed, check your network, the version in `package.json` and that your Node.js is new enough.

To go back to the release that worked, in a git repository where you have not committed the update, run:

```
git restore package.json package-lock.json
npm install
```

The first command discards all changes of these two files since the last commit. Without git, write the old version into `package.json` again and run `npm install`.

## A failed deployment

If the build or the check fails on GitHub, nothing is uploaded, and the site on the web stays as it was.

The deployment script shows what to run when the first deployment fails. Later, look in the "Actions" tab of your repository. A deployment after a push is listed under **Deploy**. The hourly check, and a deployment that it starts, are listed under **Refresh**. If a scheduled post did not appear, look there.

In a terminal, these commands list both kinds of runs:

```
gh run list --workflow deploy.yml
gh run list --workflow refresh.yml
```

Take the ID of the failed run from these lists. This shows why it failed, with your ID in place of `<id>`:

```
gh run view <id> --log-failed
```

Common causes:

- **A mistake in a post.** Run `npm run build` and `npm run check` on your computer, correct the post and publish it again.
- **The lock file does not match.** `npm ci` on GitHub refuses a `package-lock.json` that does not match `package.json`. Start `write.cmd` or `write.sh`, which updates and commits the lock file. Then run `git push`.
- **The token expired or was removed.** Make a new one. Then run `.\bootstrap-deploy.cmd --replace-secrets` on Windows, or `sh bootstrap-deploy.sh --replace-secrets` on other systems. The script asks for the token and the account ID again, unless their environment variables are set.

When the cause was not in your files, such as the token, start the failed run again:

```
gh run rerun <id>
```

To ask the site on the web whether it answers, and when it was built, run:

```
npx coffer deploy verify
```
