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
