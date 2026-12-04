# Deployment

Deployment is optional. A site says how it is deployed in the `deploy` block of its [configuration](configuration.md). Without the block, nothing deploys and nothing else changes. At present, coffer only checks the block; no command deploys yet.

```yaml
deploy:
  strategy: cloudflare-pages
  project: my-blog
```

`strategy` is required. It names the way the site is deployed, and it decides which other keys the block can have. `cloudflare-pages` is the only strategy.

A bad block is a configuration error. Every problem is listed with its key path, such as `sites[0].deploy.project`.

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

### What you need

| Need         | How to get it |
| ------------ | ------------- |
| `npx`        | It comes with [Node.js](https://nodejs.org). |
| API token    | In the Cloudflare dashboard, open "My Profile", then "API Tokens". Create a custom token with the permission "Account, Cloudflare Pages, Edit" and no other permission. |
| Account ID   | Copy it from the "Workers & Pages" page of the Cloudflare dashboard. |
