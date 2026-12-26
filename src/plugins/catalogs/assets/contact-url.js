/** The addresses that open a chat or a letter with a text (specs/catalogs.md, section 9.2). The build and the browser use this one file. */

/**
 * @param {'telegram' | 'whatsapp' | 'email'} kind
 * @param {string} account The user name, the number or the address.
 * @param {{ title: string, text: string }} message `title` is the subject of a letter.
 */
export function contactUrl(kind, account, { title, text }) {
  if (kind === 'telegram') return `https://t.me/${account}?text=${encodeURIComponent(text)}`;
  if (kind === 'whatsapp') return `https://wa.me/${account}?text=${encodeURIComponent(text)}`;
  // A line of a letter ends with both characters (RFC 6068).
  const body = text.replaceAll('\n', '\r\n');
  return `mailto:${encodeURIComponent(account).replace('%40', '@')}?subject=${encodeURIComponent(title)}&body=${encodeURIComponent(body)}`;
}
