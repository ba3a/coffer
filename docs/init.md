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
coffer.yaml
content/blog/start-here/index.md
content/blog/tags.yaml
content/home.md
package.json
```

The configuration removes the [location and camera data](location-policy.md) of every photo. It has no deployment, analytics or media settings.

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

`init` prints them:

```
cd my-site
npm install
npm run build
npm run check
npx coffer dev --edit
```

See [The editor](editor.md). The Publish button needs a git repository with a remote.

## `coffer write`

```
coffer write [--check-only]
```

Run it in the folder of a site, the one with `coffer.yaml`. In a new site, type `npx coffer write` after the first `npm install`. It does these steps:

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
