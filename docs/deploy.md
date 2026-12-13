# Deployment

Deployment is optional. A site says how it is deployed in the `deploy` block of its [configuration](configuration.md). Without the block, nothing deploys and nothing else changes. [`coffer deploy setup`](#coffer-deploy-setup) writes it for you and sets up the deployment. With it, [`coffer deploy`](#coffer-deploy) uploads a finished build, and [`coffer deploy verify`](#coffer-deploy-verify) checks the deployed site.

```yaml
deploy:
  strategy: cloudflare-pages
  project: my-blog
```

`strategy` is required. It names the way the site is deployed, and it decides which other keys the block can have. `cloudflare-pages` is the only strategy.

A bad block is a configuration error. Every problem is listed with its key path, such as `sites[0].deploy.project`.

## `coffer deploy setup`

```
coffer deploy setup [--site <id>] [--strategy <name>] [--replace-secrets] [--config <path>]
```

In a site made by [`coffer init`](init.md), start it with `bootstrap-deploy.cmd` (double-click it on Windows) or `sh bootstrap-deploy.sh`. The [scripts](init.md#the-deployment-scripts) install coffer when it is missing and pass their arguments on. In another folder, run `npx coffer deploy setup`.

The command asks for what a deployment needs, writes it into [`coffer.yaml`](configuration.md), makes sure that the site has a repository on GitHub, sets up the host and the [workflows](#github-workflows), pushes the site and checks the first deployment. It shows each change and makes it only after you answer `y` or `yes`. Only `npm install` for a missing lock file runs without a question. It needs a terminal, [git](https://git-scm.com) and the [GitHub CLI](https://cli.github.com) `gh`, signed in with `gh auth login`.

| Option              | Meaning |
| ------------------- | ------- |
| `--site <id>`       | The site to set up. It may be left out when there is one site, or exactly one with a `deploy` block. |
| `--strategy <name>` | The strategy. Without it, that of the block, else `cloudflare-pages`. |
| `--replace-secrets` | Ask for new values of the secrets that are already stored on GitHub, or take them from the environment. |
| `--config <path>`   | The [configuration](configuration.md). Without it coffer looks for `coffer.yaml` in the working directory and its parents. |

The command does these steps:

1. It checks that git runs and that `gh auth status` succeeds. A repository, if there is one, must have the site at its root. A remote named `origin` must be on GitHub, unless another remote is.
2. It asks for the address of the site, which becomes `baseUrl`. The current address is the default. `https://example.org` is refused.
3. It asks for the settings of the strategy. For Cloudflare Pages these are the project and the branch. It writes the `deploy` block, without the values that are defaults. Comments and other keys of the file stay.
4. Without a repository, it offers `git init`, with the branch of the block as the first branch.
5. Without a GitHub remote, it offers `gh repo create --private --source . --remote origin`. The repository is named after the folder. coffer never makes a public one.
6. The strategy sets up the host and stores its secrets on GitHub. See [Cloudflare Pages](#setup).
7. It writes the [workflows](#github-workflows).
8. It runs `npm install` if there is no `package-lock.json`.
9. It lists what it will commit, then commits and pushes the branch of the block. The repository must be on that branch.
10. It waits for the run of `deploy.yml` with `gh run watch`, then runs the check of [`coffer deploy verify`](#coffer-deploy-verify). `gh run watch` does not work when `gh` is signed in with a fine-grained token.

The first commit of a repository holds every file that `.gitignore` allows. Read the list before you answer: a file with a secret must not be in it. Later, the commit holds only changes of `coffer.yaml`, `package.json`, `package-lock.json`, `.nvmrc`, `.gitignore`, `.gitattributes`, the two workflows and the scripts `write.cmd`, `write.sh`, `bootstrap-deploy.cmd` and `bootstrap-deploy.sh`. If other changes are staged, the command stops. `write.sh` and `bootstrap-deploy.sh` are committed as executable.

If you do not answer yes to the commit or the push, the files stay and the command prints the commands to do it yourself.

A change writes the whole of `coffer.yaml` again. The indentation width, the place of list items, the padding inside brackets and the line endings follow the file. The layout of other lines can still change; their values do not:

- Each indentation gets the same width, and `{ }` and `[ ]` get the same padding.
- A list stays in the column of its key only when the indentation width is two spaces.
- Spaces before a comment or a value become one space, and several blank lines become one.
- A folded (`>`) text, a string over several lines and a bracketed list over several lines are joined into longer lines.

When you do not answer yes, the command stops and changes nothing further. Changes that you confirmed before stay. While an answer is refused, the question is asked again, three times in total.

You can run it again. It does not ask for what is already set: with a `deploy` block, an address that is not the placeholder and valid settings, it only repairs what is missing, such as the remote, a secret, a workflow or a push. When nothing is missing, it changes nothing. It waits for a run only after a push; to deploy again without a change, run `gh workflow run deploy.yml`. To change a value, edit `coffer.yaml`. With `--strategy` and another strategy than that of the block, it asks for the new settings and replaces the block.

| Exit code | Meaning |
| --------- | ------- |
| 0         | The setup is done. After a push, the run succeeded and the site passed the check. |
| 1         | There is no terminal, git or `gh` is not ready, the configuration or the repository cannot be used, you did not answer yes, a command failed, the deployment run failed or did not appear, or the site did not pass the check. |
| 2         | A usage error: an unknown option, site or strategy, a missing value, or no `--site` when it is needed. |

## `coffer deploy`

```
coffer deploy [--site <id>] [--out <dir>] [--config <path>] [--dry-run]
```

Build the site first. The command takes the build in `{out}/{siteId}` and does not build again. Never deploy a build made with `--drafts`: it holds your drafts.

```sh
npx coffer build
npx coffer deploy --dry-run
npx coffer deploy
```

| Option            | Meaning |
| ----------------- | ------- |
| `--site <id>`     | The site to deploy. It may be left out when exactly one site has a `deploy` block. |
| `--out <dir>`     | The output directory of the build. The default is `dist`. |
| `--config <path>` | The [configuration](configuration.md). Without it coffer looks for `coffer.yaml` in the working directory and its parents. |
| `--dry-run`       | Check and prepare the upload, and list the files. It runs no external command and needs no credentials. |

The command does these steps:

1. It runs [`coffer check`](checks.md) on the build of the site. After a failure, nothing is uploaded.
2. It looks for the environment variables that the strategy needs. It lists each missing one and says how to get it.
3. It copies the build to a temporary directory and lets the strategy prepare the copy. The build stays unchanged.
4. It uploads the copy, prints the address and removes the copy.

| Exit code | Meaning |
| --------- | ------- |
| 0         | The site is deployed, or the dry run passed. |
| 1         | Nothing is deployed because there is no `deploy` block, the configuration is invalid, the check failed or a variable is missing; or the upload failed. |
| 2         | A usage error: an unknown option, a missing value, an unknown site, or no `--site` when several sites have a block. |

## `coffer deploy verify`

```
coffer deploy verify [--site <id>] [--config <path>]
```

The command asks the deployed site whether it answers. It works the same with every strategy, needs no build and no credentials, and runs no external command.

```console
$ npx coffer deploy verify
builtAt: 2026-12-04T09:30:00.000Z
engineVersion: 0.4.0
blog: https://blog.example.net passed the verification.
```

| Option            | Meaning |
| ----------------- | ------- |
| `--site <id>`     | The site to verify. It may be left out when exactly one site has a `deploy` block. |
| `--config <path>` | The [configuration](configuration.md). Without it coffer looks for `coffer.yaml` in the working directory and its parents. |

It fetches up to two addresses below the [`baseUrl`](configuration.md) of the site. The site passes when each is good:

- The home page, `{baseUrl}/`, answers 200. A site with [nothing at `/`](configuration.md#disable) has no home page, so the command does not request it.
- `{baseUrl}/build-info.json` answers 200 and has the [shape of a build-info file](scheduling.md#build-infojson). The command prints its `builtAt` and `engineVersion`.

Both requests have the limits of [`coffer rebuild-needed`](scheduling.md#coffer-rebuild-needed): 15 seconds, at most 3 redirects, never from `https` to `http`, and at most 256 KiB of `build-info.json`.

A `build-info.json` that is not served with [`Cache-Control: no-cache`](scheduling.md#caching) gives a warning. The site still passes.

The command sends no request for a site without a `deploy` block, or with the address `https://example.org` that [`coffer init`](init.md) writes without `--url`.

| Exit code | Meaning |
| --------- | ------- |
| 0         | The deployed site passes. |
| 1         | The site does not pass, there is no `deploy` block, the address is the placeholder or the configuration is invalid. |
| 2         | A usage error: an unknown option, a missing value, an unknown site, or no `--site` when several sites have a block. |

## GitHub workflows

[`coffer deploy setup`](#coffer-deploy-setup) writes two workflows for the sites that have a `deploy` block.

They expect a repository on GitHub with the site at its root: `coffer.yaml`, a `package.json` with a `build` script, a committed `package-lock.json` and `.nvmrc`, as [`coffer init`](init.md) and [`coffer write`](init.md#the-launchers) leave them. One pair serves all sites, so their blocks must name the same `branch`. A strategy without that setting uses `main`.

### `.github/workflows/deploy.yml`

It runs on a push to the branch, by hand and from `refresh.yml`. It checks out the newest revision of the branch, runs `npm ci` and `npm run build`, then the steps of the strategy for each site. `npm ci` installs the release that the site pins. Only one deployment runs at a time; a new run does not cancel it.

For Cloudflare Pages, the step of a site runs `npx --no-install coffer deploy --site <id>`. It takes the token and the account ID from the repository secrets that have the names of `apiTokenEnv` and `accountIdEnv`.

### `.github/workflows/refresh.yml`

It runs every hour and by hand. Its `check` job gets no secrets. It runs `npm ci` and [`npx --no-install coffer rebuild-needed --site <id>`](scheduling.md#coffer-rebuild-needed) for each site. It calls `deploy.yml`, with the secrets, only when the first output line of a site is exactly `yes`. If a command fails, the job fails and nothing is deployed.

The workflows pass only the variables of the `deploy` block. They do not fetch originals that are kept [outside git](media.md).

### ffmpeg in CI

coffer converts a [large animation](images.md#large-animations-become-videos) to a video only when ffmpeg with the `libvpx-vp9` encoder is on the `PATH`. Without it, the build publishes the animated WebP and warns. So a machine with ffmpeg and one without publish different files from the same sources: the page, the files in `img/` and the manifest differ. To publish the same files as your own build, give CI the same ffmpeg, or set [`images.animationToVideoBytes`](configuration.md#images) to `null` to never convert.

The workflows that coffer writes do not install ffmpeg. Whether the runner image has it is up to GitHub and can change. To install it, add this step to the `deploy` job of `.github/workflows/deploy.yml`, before the step that runs `npm run build`:

```yaml
      - name: Install ffmpeg
        run: sudo apt-get update && sudo apt-get install --yes ffmpeg
```

The `ffmpeg` package of Ubuntu has the `libvpx-vp9` encoder. The changed file is then yours: coffer no longer updates it (see [Your changes](#your-changes)). `refresh.yml` does not build, so it needs no ffmpeg. The [build report](images.md#large-animations-become-videos) lists each animation that was converted and each one that was not, with the reason.

### Your changes

The first line of each file holds a hash of the rest. coffer updates a file only while the hash matches; line endings do not count. A file that you changed, or wrote yourself, stays as it is, and coffer reports it.

### Limits of GitHub Actions

These are the limits of GitHub on 4 December 2026. Check the [billing page](https://docs.github.com/en/billing/concepts/product-billing/github-actions) for the current ones.

- In a public repository, the standard runners are free.
- A private repository uses the monthly allowance of its owner. It is an amount of money: 12 USD on GitHub Free, 18 USD on GitHub Pro and Team. One minute on the standard Linux runner costs 0.006 USD, so 12 USD buys 2000 minutes.
- GitHub rounds the time of each job up to a whole minute. The hourly check therefore uses at least 744 minutes (about 4.46 USD) in a month of 31 days, and twice that if it takes more than a minute. Deployments add to it.
- When the allowance is used up, GitHub blocks further runs of an account without a payment method. With a payment method, it bills them, up to the budgets that you set.
- To use less, change the schedule in `refresh.yml`. A changed file is yours: coffer no longer updates it. To stop the schedule, disable the workflow in the "Actions" tab. Do not delete the file, because coffer writes a missing file again.

GitHub [runs schedules](https://docs.github.com/en/actions/reference/workflows-and-actions/events-that-trigger-workflows#schedule) only on the default branch, and it can delay or drop a run when its load is high. In a public repository, it disables a schedule after 60 days without repository activity. Enable the workflow again in the "Actions" tab.

## Cloudflare Pages

```yaml
deploy:
  strategy: cloudflare-pages
  project: my-blog
  branch: main
  apiTokenEnv: CLOUDFLARE_API_TOKEN
  accountIdEnv: CLOUDFLARE_ACCOUNT_ID
```

| Key            | Required | Default                 | Description |
| -------------- | -------- | ----------------------- | ----------- |
| `project`      | yes      | -                       | The name of the Pages project: 1 to 58 lowercase letters, digits and `-`, with no `-` at either end. Write a name made of digits in quotes. |
| `branch`       | no       | `main`                  | The production branch: letters, digits, `.`, `_`, `-` and `/`. |
| `apiTokenEnv`  | no       | `CLOUDFLARE_API_TOKEN`  | The NAME of the environment variable that carries the API token. |
| `accountIdEnv` | no       | `CLOUDFLARE_ACCOUNT_ID` | The NAME of the environment variable that carries the account ID. |

### File size limit

Cloudflare Pages refuses a file larger than 25 MiB, so this strategy sets the default of the site setting [`maxMediaFileBytes`](configuration.md#size-limit-of-media-files) to 25 MiB (`maxFileBytes` of the strategy). A larger image file, download, SVG logo, video or trailer fails the build, before the upload, and the message names the file, its size and the limit. Set `maxMediaFileBytes` to a smaller number for a stricter limit, or to `null` to turn it off. Files that are not media, such as theme assets, are not checked.

### Secrets

Never write the token or the account ID in `coffer.yaml`. A key such as `apiToken` or `accountId` is refused. The two names must differ, and each is made of capital letters, digits and `_`.

### What is uploaded

The copy of the build changes in two ways:

- The [build manifest](build.md#the-build-manifest) is removed.
- A `_headers` file serves `build-info.json` with `Cache-Control: no-cache`, which [scheduled rebuilds](scheduling.md#caching) need. If the build has a `_headers` file, the rule is added to it, unless it is there already.

coffer then runs `npx --yes wrangler@4.171.0 pages deploy` with the project and the branch. [wrangler](https://developers.cloudflare.com/workers/wrangler/) is the tool of Cloudflare; `npx` downloads this release when it is missing. wrangler gets the token and the account ID as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in its environment, whatever the names of your variables are. They are never arguments, and coffer replaces them with `***` in the output of a failed upload.

The Pages project must exist; [`coffer deploy setup`](#setup) makes it. The address that the command prints is the one wrangler reports, or `https://<project>.pages.dev`.

### Setup

[`coffer deploy setup`](#coffer-deploy-setup) does this for Cloudflare Pages:

1. It reads the names of the repository secrets with `gh secret list`.
2. It takes the API token and the account ID from the variables of `apiTokenEnv` and `accountIdEnv`. For a variable that is not set, it says how to get the value and asks for it. What you type is not shown. You make the token yourself.
3. If the account has no Pages project of that name, it makes one with `wrangler pages project create`, with `branch` as the production branch.
4. It stores each missing secret with `gh secret set <NAME>`. A secret has the name of its variable.

The token and the account ID go only to wrangler, in its environment, and to `gh secret set`, through its standard input. coffer writes them to no file and passes them in no argument. In messages it prints `***` for them.

A stored secret stays; `--replace-secrets` replaces both. When both secrets are stored and a variable is not set, the command asks for nothing and does not check the project. To make a deleted project again, set both variables and run the setup.

### What you need

| Need         | How to get it |
| ------------ | ------------- |
| `npx`        | It comes with [Node.js](https://nodejs.org). |
| API token    | In the Cloudflare dashboard, open "My Profile", then "API Tokens". Create a custom token with the permission "Account, Cloudflare Pages, Edit" and no other permission. |
| Account ID   | Copy it from the "Workers & Pages" page of the Cloudflare dashboard. |
