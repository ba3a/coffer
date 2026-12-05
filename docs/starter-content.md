# The starter content

The posts of a [new site](init.md) are its manual. A user reads them in the preview.

The owner of the site deletes them when they are no longer needed: delete their folders in `content/blog`. No post links to another, so deleting any of them breaks nothing. The tags of the manual are in `content/blog/tags.yaml`; replace them with your own.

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
