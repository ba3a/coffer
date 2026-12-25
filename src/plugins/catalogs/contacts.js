/** The contacts of a catalog (specs/catalogs.md, section 9.2). */

/**
 * The links of the contacts. Each opens a chat or a letter with the text, where the service allows it.
 *
 * @param {import('./config.js').Contacts} contacts
 * @param {{ title: string, text: string }} message `title` is the subject of a letter.
 * @returns {{ kind: string, url: string, name: string }[]} `name` is the account as a person reads it.
 */
export function contactLinks({ telegram, whatsapp, email, instagram }, { title, text }) {
  const [subject, body] = [title, text].map(encodeURIComponent);
  return [
    ...(telegram === undefined ? [] : [{ kind: 'telegram', url: `https://t.me/${telegram}?text=${body}`, name: `@${telegram}` }]),
    ...(whatsapp === undefined ? [] : [{ kind: 'whatsapp', url: `https://wa.me/${whatsapp}?text=${body}`, name: `+${whatsapp}` }]),
    ...(email === undefined ? [] : [{ kind: 'email', url: `mailto:${encodeURIComponent(email).replace('%40', '@')}?subject=${subject}&body=${body}`, name: email }]),
    ...(instagram === undefined ? [] : [{ kind: 'instagram', url: `https://www.instagram.com/${instagram}/`, name: `@${instagram}` }]),
  ];
}
