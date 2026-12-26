# Catalogs

A catalog shows the things that you make, with prices. It serves two kinds of site:

- **A showcase.** A card for each type of piece, examples with their prices, and your contacts.
- **A shop window.** Things with prices, sizes, extras and kits, and a basket that writes a message. The buyer sends the message to you in a chat or by email.

The site stays static. It takes no payment, keeps no orders and counts no stock.

The [example site](build.md#the-example-site) has a catalog of this kind, the shop of a woodworker. This is its part of `example/coffer.yaml`:

```yaml
catalogs:
  - id: shop
    dir: content/shop
    prefix: shop
    title: Shop
    nav: true
    currency: EUR
    fields:
      - { key: wood, type: string }
      - { key: care, type: text, name: Care and use }
    contacts:
      telegram: tove_marlowe_example
      whatsapp: "12025550100"
      instagram: tove.marlowe.example
      email: orders@tove-marlowe.example
    basket:
      send: [telegram, whatsapp, email]
      delivery: [Pickup at the shed, By post]
      allergens: true
```

`npm run example` builds it. The index is at `/shop/`.

## Configuration

| Key | Default | Description |
| --- | --- | --- |
| `id` | required | Name of the catalog: letters, digits, `.`, `_` and `-`. |
| `dir` | `{contentDir}/{id}` | Folder of the items, inside the content directory, also with links followed. A written value is relative to `coffer.yaml`. |
| `prefix` | the `id` | Address of the index; the items are below it. Set it to the empty string (`prefix: ""`) to make the catalog the [front page](home.md#another-page-at-the-root-of-the-site). |
| `title` | the `id` | Title of the index and of the navigation entry. |
| `nav` | `false` | Adds an entry to the navigation, beside those of the collections. |
| `search` | `false` | Adds the published items to the [full-text index](full-text-search.md#what-is-indexed), with the filter `catalog` = the id. |
| `currency` | required | An ISO 4217 code, such as `EUR`. |
| `decimals` | the usual number for the currency | Decimals of a price, 0 to 3, see [Decimals](#decimals). |
| `entryPages` | `true` | `true`: each entry has a page. `false`: the entries are sections of the page of their card. |
| `fields` | none | Facts about an item, such as the wood or the ingredients. They are written as the [fields of a collection](collections.md#fields). A field cannot have the name of a [key of an item](#items). |
| `latestPosts` | `5` | How many posts an item lists, 0 to 50. |
| `contacts` | none | See [Contacts](#contacts). |
| `basket` | off | A mapping turns the basket on, see [The basket](#the-basket). |

An unknown key fails the build. Two catalogs cannot have the same `prefix`, also with a different letter case. `disable: [catalogs]` turns all catalogs off (see [Configuration](configuration.md#disable)).

### Decimals

The usual number of decimals is 2 for the euro and 0 for the yen. A currency such as the Armenian dram (`AMD`) has 2 by that rule, although nobody writes them. Set `decimals: 0` for it:

```yaml
catalogs:
  - id: kitchen
    currency: AMD
    decimals: 0
```

A written price with more decimals fails the build. A whole price is shown without decimals: "€24", but "€24.50".

### Contacts

| Key | Value |
| --- | --- |
| `telegram`, `instagram` | A user name without `@`. |
| `whatsapp` | The international number, digits only, in quotes: `"12025550100"`. |
| `email` | An email address. |

The index, the page of each item and the basket show the contacts. On the page of an item, the links of Telegram, WhatsApp and email open with a text that names the item. Instagram does not accept a text.

> **A contact is public.** A WhatsApp contact publishes your phone number: everyone can read it on the page and in the address of the link. Use a number that you can give to strangers, or leave `whatsapp` out.

## Items

Each item is a Markdown file, `{dir}/{slug}/index.md` or `{dir}/{slug}.md`. All items are in one folder:

```text
content/shop/
  index.md
  care/
    index.md
  care-kit/
    index.md
    kit.jpg
  oil/
    index.md
    bottle.jpg
  cloth.md
```

- A **card** is an item without `in`. It has a card on the index and a page. A new folder with an `index.md` is a new card; there is no list to maintain.
- An **entry** is an item with `in: {card}`. It belongs to that card, and shows on its page.
- `{dir}/index.md` is optional. Its `title` and its text introduce the catalog on the index. It has no other key.

This is `content/shop/oil/index.md` of the example:

```markdown
---
title: Walnut oil
in: care
summary: 250 ml, for boxes, boards and spoons.
order: 1
price: 14
care: Keep it in the dark. It is made from nuts.
---

![A bottle of golden oil with an empty label.](bottle.jpg)
```

| Key | Meaning |
| --- | --- |
| `title` | Required. |
| `in` | The slug of the card of an entry. |
| `summary` | The short text of the card or of the row. |
| `order` | A number: the position, lower first. Items without it come last, by title. |
| `listed` | `false` keeps an entry out of the price list on its card. The entry stays on the page of the card. |
| `tags` | Tags of the blogs, see [Posts about an item](#posts-about-an-item). |
| `draft`, `date` | As for an [item of a collection](collections.md#items). When a card is a draft or scheduled, its entries are not published either. |
| `price`, `rate`, `unit`, `min`, `max`, `step`, `sizes`, `from`, `up_to`, `ask`, `extras` | See [Prices](#prices). |
| `components`, `optional` | See [Kits](#kits). |
| `available`, `order_from`, `order_by`, `notice` | See [Availability](#availability). |

A wrong value fails the build. An unknown key gives a warning. Each message names the file and the key.

### Addresses

| Address | Page |
| --- | --- |
| `/{prefix}/` | The index. |
| `/{prefix}/{card}/` | A card. |
| `/{prefix}/{entry}/` | An entry, with `entryPages: true`. |
| `/{prefix}/{card}/#{entry}` | An entry, with `entryPages: false`. |
| `/{prefix}/basket/` | The basket, when it is on. No item can then have the slug `basket`. |

With `entryPages: true`, an entry keeps its address when you move it to another card. A link to the Markdown file of an item becomes its address, from any text of the site.

A link can also lead to a heading in the text of an item. An entry with a page has the usual ids: `bowl.md#care` leads to the heading "Care". With `entryPages: false`, several entries share a page, so the id starts with the slug of the entry and a colon: `bowl.md#bowl:care`. In the text of the entry itself, write `#care`.

### Pictures

An item has no key for pictures: they are in its text. The rules for [pictures](images.md) and for the [location and camera data](location-policy.md) of a post apply.

- The photos of a card are the slides of the [carousels](carousels.md) in its text. Without a carousel, the photo is the first picture of the text.
- A card without a picture of its own shows the first photo of each of its entries.
- On the index, a finger swipes the photos and the arrow keys scroll them. With a mouse, the photo follows the pointer.

## Prices

An item has one form of price:

| Form | Keys | Example | Shown as |
| --- | --- | --- | --- |
| Fixed | `price` | `price: 24` | "€24" |
| By amount | `rate`, `unit` and `min`; optionally `price`, `max` and `step` | `rate: 8`, `unit: kg`, `min: 0.5` | "from €4, €8 per kg" |
| By size | `sizes` | `sizes: { Small: 12, Large: 20 }` | "from €12"; the page lists all sizes |
| From | `price` and `from: true` | `price: 24`, `from: true` | "from €24" |
| Range | `price` and `up_to` | `price: 24`, `up_to: 60` | "€24 – €60" |
| By agreement | `ask: true` | `ask: true` | "Price by agreement" |

- **By amount.** `rate` is the price of one `unit`. `price` is a constant part, which is added once. `min` and `max` are the smallest and the largest amount, and `step` (default 1) is the distance between two amounts. Without `max` there is no upper limit.
- **By size.** Each size needs a price. A size without one, such as `sizes: { Small: 12, Large: }`, fails the build.
- **Two forms** in one item, such as `sizes` with `ask`, fail the build.
- The language of the site decides how a price is written.

**Extras** are things that a buyer can add, each with a price. An extra without a price is by agreement:

```yaml
price: 24
extras: { Engraved initials: 6, A shape of your own: }
```

A card shows its own price. Without one, it lists its entries with their prices, at most 6. With `entryPages: false` it shows the lowest price of its entries, as "from €12".

Without a basket, an item can have no price at all, and its page shows none. With a basket, each entry and each card without entries needs a price, or `ask: true`, before you publish it. A draft without one gives a warning.

### Incomplete prices

Some keys need another key: `from` and `up_to` need `price`; `unit`, `min`, `max` and `step` need `rate`. Without it, the build does not fail. It hides the price and warns:

```text
content/shop/oil/index.md: up_to: has no effect without "price"; the price is hidden
```

The item stays on the site without a price, and nobody can put it into the basket. Its extras stay listed. An item with an incomplete price cannot be part of a kit.

## Kits

A kit is an item that holds other items of the catalog, usually for less money. This is a kit of the example:

```markdown
---
title: Oil and wax
in: care
summary: Both together, enough for one year.
order: 4
price: 19.5
components: [oil, wax]
optional: { cloth: 3 }
---

![The bottle of oil beside the tin of wax.](kit.jpg)

Oil first, wait a day, then wax.
```

- `components` lists the slugs of what the kit always holds. A slug that is there twice counts twice.
- `optional` lists what a buyer can add to the kit, with the price in the kit. A slug without a price has its usual price.
- The kit, its components and its optional components need a fixed price. A kit cannot hold another kit.
- coffer calculates the **saving**: the sum of the components minus the price of the kit. You do not write it. When there is no saving, the build warns.
- A published kit cannot hold a draft or a scheduled item.

The page of a kit has a table of its components with their prices, the sum and the saving. The page of a component names the kits that hold it.

## Availability

| Key | Meaning | The page says |
| --- | --- | --- |
| `available: false` | It cannot be ordered now. | "Not available now" |
| `order_from: 2026-10-01` | The first day to order. | "Orders from Oct 1, 2026", until that day |
| `order_by: 2026-12-10` | The last day to order. | "Order by Dec 10, 2026", then "Orders are closed" |
| `notice: 5` | Whole days that you need to make it. | "Order 5 days ahead" |

An item that cannot be ordered keeps its page, its card and its price, but nobody can put it into the basket. The days are in the time zone of the site.

`build-info.json` has the next of these dates, so that a [scheduled rebuild](scheduling.md) changes the page in time. The script of the basket also compares the dates with the clock, so an old page takes no late order.

A kit has its own availability. The build warns when a kit can be ordered and one of its components cannot.

## Posts about an item

With `tags: [workshop/boxes]`, the page of an item lists the newest posts with this tag or a [tag below it](tags.md), from every blog of the site. `latestPosts` limits the list. Below it, each tag links to its page in the blog.

`sharp things` and `sharp-things` are the same tag. A tag that no published post has gives a warning. With `entryPages: false`, an entry has no page, so `tags` on an entry fails the build.

## The basket

| Key of `basket` | Default | Description |
| --- | --- | --- |
| `send` | required | Where the message can go: a list of `telegram`, `whatsapp` and `email`. Each must be in `contacts`. The first is the main button. |
| `delivery` | none | Ways to receive an order, shown as a choice. |
| `allergens` | `false` | Adds the checkbox "I have allergies". While it is ticked, the buyer must name the allergens before sending. |

On the page of an item, a buyer chooses the amount or the size, the extras and the count. The page of the basket has the lines, the total, a field for something that is not in the catalog, the wanted day, the way to receive the order and a comment. The earliest day is today plus the longest `notice` in the basket. An earlier day, or one that is not complete, stops the sending with a message at the field.

When the lines hold every component of a kit that can be ordered and has a saving, the page offers the kit. The buyer decides: the page never changes a line by itself.

### The message

The page shows the message as it will be sent, in the language of the site:

```text
Hello! I would like to order:

1. Cooking spoon: from €30 (Engraved initials: €6; A shape of your own: by agreement)
2. Oil and wax: €22.50 (with Polishing cloth)

Approximate total: from €52.50
Day: January 15, 2027
Delivery: By post
Allergens: nuts
Comment: Please call first.
```

The total is approximate, because you agree on the order in the chat. "from" says that a price is open, for example that of an extra by agreement.

A button opens the chat or the letter with this message. **The buyer still has to press Send there, and the site cannot know whether that happened.** So the basket stays until the buyer empties it. **Copy the message** is for an app that does not take the text.

### What is stored

The browser of the buyer keeps the lines: slugs, choices and counts, under the key `coffer-catalog-{site id}-{catalog id}` of `localStorage`. It does not keep the allergens, the comment, the free text, the day or the way to receive the order: they are gone when the page is left. The site itself receives and stores nothing.

- No prices are kept. An old basket shows the prices of today.
- A line whose item, size or extra no longer exists, or cannot be ordered now, stays as "No longer available". It is not in the total or the message, and the buyer can remove it.
- When the browser blocks the storage, the basket works until the page is left, and the page says so.

The message is in the address that the button opens. So Telegram, WhatsApp or the mail program gets all of it, the allergens too.

## Without a script

Everything except the basket works without JavaScript: the photos scroll, and the pages show every price, size, extra, component and contact. The controls that add to the basket stay hidden. The page of the basket shows a sentence that says so, and the contacts.

## Templates

A theme replaces these templates as it does [other templates](themes.md):

| Template | Variables | Blocks |
| --- | --- | --- |
| `catalog-index.njk` | `catalog` (`id`, `title`, `url`), `cards` (`url`, `title`, `summary`, `price`, `photos`, `entries`, `more`), `contacts`, `basket`, `page.content` (the introduction) | `heading`, `introduction`, `cards`, `contacts` |
| `catalog-item.njk` | `catalog`, `item`, `card` (the card of an entry), `fields`, `entries`, `sections` (the entries with `entryPages: false`), `contacts`, `basket`, `posts`, `tagLinks`, `searchable`, `page.content` (the text) | `body`, `fields`, `components`, `entries`, `options`, `kits`, `basket`, `contacts`, `posts` |
| `catalog-basket.njk` | `catalog`, `basket`, `send`, `delivery`, `allergens`, `contacts` | `heading`, `basket`, `contacts` |

The parts of the pages are templates too: `catalog-card.njk`, `catalog-price.njk`, `catalog-contacts.njk`, `catalog-availability.njk`, `catalog-fields.njk`, `catalog-kit.njk`, `catalog-kits.njk`, `catalog-add.njk` and `catalog-basket-link.njk`. A comment at the top of each says what it gets.

For one catalog, a theme can add `catalogs/{id}/index.njk`, `catalogs/{id}/item.njk` and `catalogs/{id}/basket.njk`; they win over the generic templates. Such a template can extend the generic one:

```njk
{% extends "catalog-item.njk" %}
{% block body %}<div class="shop-text">{{ page.content | safe }}</div>{% endblock %}
```

The scripts find the parts of the basket by their class names, field names and `data-` attributes. Keep them when you replace `catalog-add.njk`, `catalog-basket-link.njk`, `catalog-kits.njk` or `catalog-basket.njk`.

The texts are the UI strings `catalogs.*`, in English and Russian (see [Themes and UI strings](themes.md)).

## Editor

[`coffer dev --edit`](editor.md#catalog-items) lists, creates, edits and publishes cards and entries. Prices, extras, sizes and kits have controls in the form, so you write no YAML. Edit `{dir}/index.md` in a text editor.

## Limits

- No payment, accounts, stock counts or list of orders.
- No minimum order, no delivery prices, and no extra with a price by weight.
- No feed of a catalog. Write a post about a new item, and use its tag.
- One language for each catalog, that of the site.
- Telegram, WhatsApp and mail programs limit the length of a message. For a very long order, **Copy the message** is safer.

The manifest lists the catalogs under `catalogs`: the items with their pages, form of price, kits and dates (see [Building a site](build.md#the-build-manifest)).
