/** The photos of a card (specs/catalogs.md, section 4.2): those of the body of its item, or of its entries. */

import { addressPath, cardPicture, itemMediaLookup } from '../api.js';
import { discoveredBy, entriesOf } from './discover.js';
import { folderOf } from './items.js';
import { textsOf } from './prepare.js';

/** @typedef {import('./items.js').Item} Item */

/** An image of a text as its author wrote it, with the item that has it. @typedef {{ item: Item, src: string, alt: string }} Photo */

/** @param {any} ctx @param {Item} item @returns {Photo[]} The slides of the carousels of the body, else its first picture. */
function ownPhotos(ctx, item) {
  const images = textsOf(ctx, item).body?.images ?? [];
  const slides = images.filter(({ carousel }) => carousel);
  return (slides.length > 0 ? slides : images.slice(0, 1)).map(({ src, alt }) => ({ item, src, alt }));
}

/**
 * The photos of a card, published for its index page.
 *
 * @param {any} ctx
 * @param {Item} card
 * @param {string} pageUrl The page that shows the card.
 */
export async function photosOf(ctx, card, pageUrl) {
  const own = ownPhotos(ctx, card);
  const photos = own.length > 0 ? own : entriesOf(discoveredBy(ctx).items, card).flatMap((entry) => ownPhotos(ctx, entry).slice(0, 1));
  const folder = folderOf(ctx.instance.options);
  const pictures = [];
  for (const { item, src, alt: written } of photos) {
    // The picture is a link, which needs a name.
    const alt = written.trim() === '' ? item.title : written;
    const found = itemMediaLookup(ctx, folder, item.file).locate(src, 'image');
    if (found !== null && 'file' in found) {
      const { page } = textsOf(ctx, item);
      pictures.push(await cardPicture(ctx, { file: found.file, reference: addressPath(src), alt, page, pageUrl, notConvertible: 'it is a photo of a card of a catalog' }));
    } else {
      // A remote picture, as the text shows it.
      pictures.push({ src, alt });
    }
  }
  return pictures;
}
