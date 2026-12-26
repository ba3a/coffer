/** The contacts of a catalog (specs/catalogs.md, section 9.2). */

import { contactUrl } from './assets/contact-url.js';

/**
 * The links of the contacts. Each opens a chat or a letter with the text, where the service allows it.
 *
 * @param {import('./config.js').Contacts} contacts
 * @param {{ title: string, text: string }} message `title` is the subject of a letter.
 * @returns {{ kind: string, url: string, name: string }[]} `name` is the account as a person reads it.
 */
export function contactLinks({ telegram, whatsapp, email, instagram }, message) {
  return [
    ...(telegram === undefined ? [] : [{ kind: 'telegram', url: contactUrl('telegram', telegram, message), name: `@${telegram}` }]),
    ...(whatsapp === undefined ? [] : [{ kind: 'whatsapp', url: contactUrl('whatsapp', whatsapp, message), name: `+${whatsapp}` }]),
    ...(email === undefined ? [] : [{ kind: 'email', url: contactUrl('email', email, message), name: email }]),
    ...(instagram === undefined ? [] : [{ kind: 'instagram', url: `https://www.instagram.com/${instagram}/`, name: `@${instagram}` }]),
  ];
}
