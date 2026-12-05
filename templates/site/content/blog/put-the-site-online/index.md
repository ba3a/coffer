---
title: Put the site online
date: 2026-01-03
tags: [guide/upkeep]
summary: The deployment script, step by step, with GitHub and Cloudflare Pages.
---

This step is optional. A script puts your site on Cloudflare Pages, a hosting service, and keeps it up to date from a repository on GitHub.

## Before you start

You need:

- Node.js 24 or newer and git.
- A GitHub account, and the GitHub command line tool `gh`. Sign in once with `gh auth login`.
- A Cloudflare account.

Git must know your name and email address, which it records in each commit. Set them once, with your own values:

```
git config --global user.name "Sam Example"
git config --global user.email "sam@example.org"
```

## Start the script

On Windows, double-click `bootstrap-deploy.cmd` in the folder of your site. On other systems, run this in a terminal:

```
sh bootstrap-deploy.sh
```

The script runs `coffer deploy setup`. It asks questions and shows each change before it makes it. To confirm a change, type `y` or `yes`. Any other answer to such a question stops the script. The changes that you confirmed before stay, and you can start the script again.

## The questions

On a new site, the script asks these questions in this order. It skips what is already in place.

### The address

`Address of the site "blog" (https://...)`

Give the address where readers will find the site. It starts with `https://`. The script refuses the placeholder `https://example.org`. A Cloudflare Pages project usually has an address made of its name and `.pages.dev`, such as `https://my-blog.pages.dev`. So choose the name of the project now.

`Make this change?` writes the address into `coffer.yaml` as `baseUrl`. If your site already has this address and you keep it, there is nothing to confirm.

### The project and the branch

`Name of the Cloudflare Pages project`

Use lowercase letters, digits and hyphens.

`Git branch that is deployed`

Press Enter to keep `main`.

`Make this change?` writes a `deploy` block into `coffer.yaml`.

### The repository

`Make a git repository here?` appears when the folder has none.

`Create a private repository on GitHub, named after this folder?` appears when the repository is not on GitHub yet. The script never makes a public repository. Keep it private: your original photos can hold the place where they were taken, and your drafts can be there too. If your folder already has a repository on GitHub, check yourself that it is private.

### The token and the account ID

GitHub needs two values to upload your site to Cloudflare. The script says where to find them.

`Cloudflare API token (the input is hidden; or stop and set CLOUDFLARE_API_TOKEN)`

Make the token yourself. In the Cloudflare dashboard, open "My Profile", then "API Tokens". Create a custom token with the permission "Account, Cloudflare Pages, Edit" and no other permission. Paste it into the terminal. You do not see what you paste.

`Cloudflare account ID (the input is hidden; or stop and set CLOUDFLARE_ACCOUNT_ID)`

Copy the Account ID from the "Workers & Pages" page of the Cloudflare dashboard.

If an environment variable with the name in the question is already set, the script uses its value and does not ask.

`Make the project?` appears when your account has no Pages project of that name.

`Store the secrets?` stores both values as secrets of your GitHub repository. The script writes them to no file. Do not write them in `coffer.yaml` or in a post.

### The workflows and the push

`Write the workflows?` adds two files in `.github/workflows`. `deploy.yml` builds and uploads the site after each push. `refresh.yml` looks once an hour for scheduled posts that are due.

`Commit and push?` comes with a list of files. The first commit holds every file that `.gitignore` does not exclude. Read the list before you answer: it must not hold a password or another secret.

## The result

The script waits for the first run on GitHub, then asks your site whether it answers. At the end you see lines like these:

```
builtAt: 2026-03-14T18:30:00.000Z
engineVersion: {{version}}
blog: https://my-blog.pages.dev passed the verification.
blog: the deployment setup is done.
```

If Cloudflare gave your project another address, change `baseUrl` in `coffer.yaml` and start the script again.

From now on, **Publish** in the editor updates the site on the web. You can start the script again at any time. It repairs what is missing.

## Actions minutes

GitHub runs the workflows with its service GitHub Actions. A private repository uses the monthly Actions allowance of its owner. On 4 December 2026, GitHub Free included 12 USD of use a month, which is 2000 minutes on the standard Linux machine. The hourly check alone uses at least 744 minutes in a month of 31 days, and each deployment adds to it. Check the current limits on the billing pages of GitHub.

To stop the hourly check, disable the **Refresh** workflow in the "Actions" tab of your repository. Do not delete its file, because the script would write it again. A scheduled post then appears only after a deployment that runs on or after its date.

## Public repositories

GitHub disables schedules in a public repository after 60 days without activity. This affects you only if you make your repository public. Scheduled posts then stay off the site until the next deployment. To start the hourly check again, enable the **Refresh** workflow in the "Actions" tab.
