---
title: Update coffer
date: 2026-01-01
tags: [guide/upkeep]
summary: Move your site to a newer release of coffer, and check it.
---

coffer is the program that builds your site. Your site stays on one release of it until you change that. Nothing updates it by itself.

## The pin

`package.json` in the folder of your site names the release. A new site has this:

```
"dependencies": {
  "coffer": "{{engine}}"
}
```

The part after `#v` is the version. The tag of a release in the coffer repository is `v` and its version. The address of the repository is in the same line.

## Update

1. In `package.json`, change the version after `#v` to the new one.
2. In the folder of your site, run `npm install`.
3. Read the changelog in `node_modules/coffer/CHANGELOG.md`. Read the section of every release after your old one, above all "Changed" and "Removed".
4. Run `npm run build`.
5. Run `npm run check`.

Then start `write.cmd` or `write.sh`. In a git repository, the script sees that `package-lock.json`, the list of the installed packages, has changed. It builds and checks the site again, and commits that file together with `package.json`. It does not push. The next **Publish** pushes the commit, and a deployed site is then built with the new release.

## If a step fails

In a git repository where you have not committed the update, you can go back:

```
git restore package.json package-lock.json
npm install
```

This discards all changes of these two files since the last commit.

## The copies in your folder

The scripts and the workflows in your folder are copies. An update does not change them. If you set up the deployment, start `bootstrap-deploy.cmd` (on other systems, `sh bootstrap-deploy.sh`) after the update. It brings workflows that you did not change up to date. It shows each change and asks first.
