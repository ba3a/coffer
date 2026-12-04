# Deployment

Deployment is optional. A site says how it is deployed in the `deploy` block of its [configuration](configuration.md). Without the block, nothing deploys and nothing else changes. With it, [`coffer deploy`](#coffer-deploy) uploads a finished build.

```yaml
deploy:
  strategy: cloudflare-pages
  project: my-blog
```

`strategy` is required. It names the way the site is deployed, and it decides which other keys the block can have. `cloudflare-pages` is the only strategy.

A bad block is a configuration error. Every problem is listed with its key path, such as `sites[0].deploy.project`.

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

### Secrets

Never write the token or the account ID in `coffer.yaml`. A key such as `apiToken` or `accountId` is refused. The two names must differ, and each is made of capital letters, digits and `_`.

### What is uploaded

The copy of the build changes in two ways:

- The [build manifest](build.md#the-build-manifest) is removed.
- A `_headers` file serves `build-info.json` with `Cache-Control: no-cache`, which [scheduled rebuilds](scheduling.md#caching) need. If the build has a `_headers` file, the rule is added to it, unless it is there already.

coffer then runs `npx --yes wrangler@4.171.0 pages deploy` with the project and the branch. [wrangler](https://developers.cloudflare.com/workers/wrangler/) is the tool of Cloudflare; `npx` downloads this release when it is missing. wrangler gets the token and the account ID as `CLOUDFLARE_API_TOKEN` and `CLOUDFLARE_ACCOUNT_ID` in its environment, whatever the names of your variables are. They are never arguments, and coffer replaces them with `***` in the output of a failed upload.

The Pages project must exist. Make it once in the "Workers & Pages" page of the Cloudflare dashboard. The address that the command prints is the one wrangler reports, or `https://<project>.pages.dev`.

### What you need

| Need         | How to get it |
| ------------ | ------------- |
| `npx`        | It comes with [Node.js](https://nodejs.org). |
| API token    | In the Cloudflare dashboard, open "My Profile", then "API Tokens". Create a custom token with the permission "Account, Cloudflare Pages, Edit" and no other permission. |
| Account ID   | Copy it from the "Workers & Pages" page of the Cloudflare dashboard. |
