# A new site: `coffer init`

`coffer init` makes a new site with one blog and the default theme. The site builds at once and pins the release of coffer that made it.

## The installer

On a computer without a coffer checkout, you need Node.js 24 or newer and git. Run:

```
npx --yes "git+https://github.com/ba3a/coffer.git#semver:*" init my-site
```

`semver:*` selects the newest release tag. `init` is part of the releases after 0.4.0.

## The command

```
coffer init [dir] [--title <text>] [--url <https address>] [--lang <tag>] [--timezone <name>] [--dry-run]
```

| Argument or option      | Meaning                                                                                    | Default               |
| ----------------------- | ------------------------------------------------------------------------------------------ | --------------------- |
| `dir`                   | The directory of the new site. `init` makes it if it is missing.                           | `.`                   |
| `--title <text>`        | The title of the site.                                                                     | `My blog`             |
| `--url <https address>` | The address of the site (`baseUrl`). Change `https://example.org` before you publish.      | `https://example.org` |
| `--lang <tag>`          | The language of the site, such as `en` or `ru`.                                            | `en`                  |
| `--timezone <name>`     | The IANA time zone of dates without a time, such as `Europe/Berlin`.                       | `UTC`                 |
| `--dry-run`             | Run the checks and list the files. Write nothing.                                          |                       |

An option also accepts the form `--title=<text>`. Write a value that starts with `--` in this form.

`init` exits 0 when it succeeds. It exits 2 for a usage error: an unknown option, a missing value, a second directory or a value that the [configuration](configuration.md) does not accept. It exits 1 when it refuses the directory or cannot write.

## What it writes

```
.gitattributes
.gitignore
.nvmrc
bootstrap-deploy.cmd
bootstrap-deploy.sh
coffer.yaml
content/blog/add-photos/deck.webp
content/blog/add-photos/index.md
content/blog/add-photos/insert-dialog.webp
content/blog/add-photos/site-carousel.webp
content/blog/put-the-site-online/index.md
content/blog/start-here/editor-post.webp
content/blog/start-here/editor-posts.webp
content/blog/start-here/index.md
content/blog/start-here/site-blog.webp
content/blog/tags.yaml
content/blog/update-coffer/index.md
content/blog/what-your-photos-reveal/index.md
content/blog/what-your-photos-reveal/location-panel.webp
content/blog/when-something-fails/index.md
content/blog/when-something-fails/problems.webp
content/blog/write-a-post/index.md
content/blog/write-a-post/new-post.webp
content/home.md
package.json
write.cmd
write.sh
```

The posts are a short [manual](starter-content.md) of the editor, posts, photos and their metadata, deployment, failures and updates, with screenshots of the editor and the site. Delete their folders when you do not need them.

`write.cmd` and `write.sh` are the [launchers](#the-launchers). `bootstrap-deploy.cmd` and `bootstrap-deploy.sh` are the [deployment scripts](#the-deployment-scripts). The `.cmd` files have CR LF line endings; all other text files have LF. `init` makes the `.sh` files executable, except on Windows, which has no executable bit. `sh write.sh` always works. To store the bit in git from Windows, run `git update-index --add --chmod=+x write.sh bootstrap-deploy.sh`. [`coffer deploy setup`](deploy.md#coffer-deploy-setup) also does this when it commits.

The configuration removes the [location and camera data](location-policy.md) of every photo. It has no deployment, analytics or media settings, and the site has no CI workflow. [Deployment](deploy.md) is optional.

## When it refuses

`init` writes nothing unless all checks pass. There is no `--force`. It refuses when:

1. `dir` or a parent of `dir` has a `coffer.yaml`.
2. A directory below `dir` has a `coffer.yaml`. The search skips `node_modules` and `.git`.
3. A name that `init` would write is already taken. Letter case does not count. For example, an existing `.gitignore` stops `init`.
4. `dir` is a file, or `dir` or a path that `init` would write goes through a symbolic link or junction.

The message lists every reason and every path. Other files in `dir` stay as they are.

If a write fails, `init` removes only the files and directories that this run made.

`init` runs no `git`, `npm` or network operation.

## Next steps

`init` prints them. On Windows:

```
cd my-site
.\write.cmd
```

On other systems:

```
cd my-site
sh write.sh
```

To do the same by hand, run `npm install`, `npm run build`, `npm run check` and `npx coffer dev --edit`. See [The editor](editor.md). The Publish button needs a git repository with a remote.

## The launchers

A writer starts the editor with `write.cmd` (double-click it on Windows) or `sh write.sh`. Each script does only this:

1. It changes to its own folder.
2. It checks that `node` and `git` are on the `PATH`, and says what is missing and where to get it.
3. It runs `npm install` if `node_modules/coffer` is missing.
4. It runs [`coffer write`](#coffer-write) with its own arguments, and exits with its exit code.

For example, `sh write.sh --check-only` stops before the editor. When `write.cmd` is started without arguments and fails, it waits for a key, so that the message stays on the screen. With arguments, it never waits.

A site holds copies of the scripts, and a new release of coffer does not change them. Therefore the logic is in `coffer write`.

## The deployment scripts

To put the site online, start `bootstrap-deploy.cmd` (double-click it on Windows) or `sh bootstrap-deploy.sh`. This is optional. Each script does the first three steps of a [launcher](#the-launchers), then runs [`coffer deploy setup`](deploy.md#coffer-deploy-setup) with its own arguments, and exits with its exit code. `setup` asks questions, so run the script in a terminal.

When `bootstrap-deploy.cmd` is started without arguments, it always waits for a key before it closes, so that the messages stay on the screen. With arguments, it never waits.

## `coffer write`

```
coffer write [--check-only]
```

Run it in the folder of a site, the one with `coffer.yaml`. The launchers run it for you; after `npm install`, `npx coffer write` does the same. It does these steps:

1. It checks the Node.js version and that git runs, and says what is missing.
2. It runs `npm install` if `node_modules` is missing or does not match `package-lock.json` or the pin.
3. If `package-lock.json` is new or differs from the last commit, it runs `build` and `check`. In a folder without a git repository, it runs them if this run installed.
4. If both pass, it commits `package-lock.json` with the message `chore: Update the coffer lock file`. If the pin in `package.json` changed, that file is in the same commit. Other changes stay out, staged or not. Your git hooks run as for any commit.
5. It runs `coffer dev --edit --open`. With `--check-only`, it stops before this step.

It never pushes. The next Publish of the [editor](editor.md) pushes the commit. In a folder without a git repository, it commits nothing.

It exits 1 when something is missing or `npm install`, `build`, `check` or git fails. After a failed `build` or `check`, nothing is committed. It exits 2 for an unknown argument. Otherwise it exits with the code of `dev`, or 0 with `--check-only`.

## The pin and how to update it

`package.json` depends on one release:

```
"coffer": "git+https://github.com/ba3a/coffer.git#v<version>"
```

Nothing updates an installed site. To update it:

1. Change the tag in `package.json`.
2. Run `npm install`.
3. Read the [changelog](../CHANGELOG.md) of every release after your old one.
4. Run `npm run build`.
5. Run `npm run check`.
