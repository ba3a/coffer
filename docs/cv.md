# The CV

A site with `{contentDir}/cv.yaml` gets:

- a CV page at `/cv/`, listed in the navigation and the sitemap;
- the downloads of the CV, as DOCX and PDF files;
- a profile at the top of the home page: photo, name, role, place, availability, contacts and a link to the CV;
- a schema.org `Person` as JSON-LD on the home page and the CV page.

Without the file, nothing changes.

## `cv.yaml`

The keys are those of [JSON Resume](https://jsonresume.org/schema), plus `basics.availability` and `downloads`.

```yaml
downloads: [pdf, docx]
basics:
  name: Tove Marlowe
  label: Joiner and tool maker
  image: portrait.jpg
  email: tove@example.org
  location: { city: Bremen, countryCode: DE }
  availability: Takes on small commissions
  summary: |
    I make **small wooden things**.
  profiles:
    - { network: GitHub, url: "https://github.example/tove-marlowe" }
work:
  - name: Marlowe Workshop
    position: Joiner
    startDate: 2021-04
    highlights:
      - Built **120 boxes** to order.
skills:
  - { name: Wood, keywords: [Dovetails, Veneer] }
```

| Key | Content (`*` is required) |
| --- | --- |
| `downloads` | List of `pdf` and `docx`. Default `[docx]`. `[]` offers no file. |
| `basics` * | `name` *, `label`, `image`, `email`, `phone`, `url`, `summary`, `availability`, `location` (`city`, `region`, `countryCode`), `profiles` (`network` *, `url` *, `username`) |
| `work` | `name` * (the employer), `position` *, `startDate` *, `endDate`, `location`, `url`, `description` (of the employer), `summary`, `highlights`, `keywords` |
| `projects` | `name` *, `url`, `type`, `roles`, `startDate`, `endDate`, `description`, `highlights`, `keywords` |
| `education` | `institution` *, `area`, `studyType`, `url`, `startDate`, `endDate` |
| `skills` | `name` *, `keywords` |
| `languages` | `language` *, `fluency` |
| `certificates` | `name` *, `issuer`, `date`, `url` |
| `meta` | `version`, `lastModified`, `canonical`. About the file; not published. |

- Entries are shown in the order of the file.
- In a `[...]` list, quote a text that has a comma: `keywords: ["Joints (tenon, mitre)"]`. YAML splits it otherwise, and a split inside parentheses fails the build.
- A date is `YYYY`, `YYYY-MM` or `YYYY-MM-DD`; the page shows the month and the year. An entry with a start and no end is still running. A running `work` entry is the `worksFor` of the `Person`.
- `summary`, `description` and `highlights` are Markdown: paragraphs, bulleted lists, bold, italics, code and links. Anything else fails the build, because the DOCX file could not show it. A link can name a section of the page: `#experience`, `#projects`, `#education`, `#skills`, `#languages` or `#certificates`. A link to a page of the site is checked like the links of every text: a page that does not exist fails the build, and the finding names `cv.yaml`.
- A `location.region` that names the country is not followed by the country again.
- An unknown key fails the build, so nothing you write is left out without a message.
- `image` is a file in the content directory. It goes through the [image pipeline](images.md), so an animated photo stays an animation, with the [location and camera policy](location-policy.md) of the site.

The CV and its files are public. Do not put in `cv.yaml` what you do not want to publish, and remember that git keeps earlier versions.

## Downloads

The files are written beside the page, named after you: `cv/tove-marlowe-cv.pdf` and `.docx` (`cv.*` when the name has no Latin letters). [`coffer check`](checks.md) fails when a listed file is missing or is not of its type.

**DOCX** is made by coffer, with Word's own heading and list styles, so that programs that read CVs find the structure. It has no photo, and its text is not [typeset](typography.md).

**PDF** is the CV page, printed by a headless Chrome, Chromium or Edge, so it looks as your theme prints the page. coffer looks for the program in `CHROME_PATH`, then in the usual places (on Linux, on `PATH`). A build that lists `pdf` and finds no browser fails. Links in the file lead to the live site. The print reaches no other host. GitHub's `ubuntu-latest` runners have Chrome.

## Address and theme

`urls.cv` in [`coffer.yaml`](configuration.md) moves the page (default `cv`). The build fails when a blog, the projects or another page is at the address.

The page is `cv.njk` (blocks `profile` and `sections`); the profile is `partials/profile.njk`, also used by the `profile` block of `home.njk`. With a profile, the home page's heading is your name instead of the title of `home.md`, which stays the title of the document. Both templates receive `cv`. Print rules for the page are in the default stylesheet. The words are the `cv.*` and `nav.cv` [UI strings](themes.md).

A site with a blog at its root has no home page, so it has no profile there; the CV page is built all the same.
