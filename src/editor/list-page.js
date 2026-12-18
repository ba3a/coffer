/**
 * The list page of the editor: the documents of every kind, one group for each
 * instance, and the forms to create one. Rows are made on the server, so the
 * list reads without scripts; the script adds the filter and the forms.
 *
 * Every text of a plugin is escaped.
 */

import { escapeHtml } from '../plugins/api.js';
import { EDIT_PATH } from './guard.js';
import { MULTILINE_TYPES } from './kinds.js';

/** @typedef {import('./kinds.js').KindTarget} KindTarget */
/** @typedef {import('./kinds.js').ListedEntry} ListedEntry */
/** @typedef {{ target: KindTarget, entries: ListedEntry[], error?: string }} Group */

/**
 * The editing page of a document, when it has one. Only posts have one so far.
 *
 * @param {Pick<KindTarget, 'plugin' | 'kind' | 'instance'>} target
 * @param {string} id
 * @returns {string | undefined}
 */
export function pageHref(target, id) {
  if (target.plugin !== 'blogs' || target.kind !== 'post') return undefined;
  return `${EDIT_PATH}/${encodeURIComponent(target.instance)}/${encodeURIComponent(id)}`;
}

/** @param {unknown} error */
const messageOf = (error) => (error instanceof Error ? error.message : String(error));

/**
 * The entries of each target; a failing kind gives its message, so that the
 * other groups still show.
 *
 * @param {KindTarget[]} targets
 * @returns {Group[]}
 */
export function listGroups(targets) {
  return targets.map((target) => {
    try {
      return { target, entries: target.list() };
    } catch (error) {
      return { target, entries: [], error: messageOf(error) };
    }
  });
}

/**
 * A row shows all the entry has. An error or a refusal is a line below, and
 * takes the link away; only an entry without a title shows its file instead.
 *
 * @param {KindTarget} target
 * @param {ListedEntry} entry
 * @returns {string}
 */
function row(target, entry) {
  const tags = entry.tags ?? [];
  const file = entry.file === undefined ? '' : `<code>${escapeHtml(entry.file)}</code>`;
  const problems = [entry.error, entry.refusal].filter((problem) => problem !== undefined);
  const lines = problems.map((problem) => `<div class="post-error">${escapeHtml(problem)}</div>\n`).join('');
  if (entry.title === undefined) {
    const name = entry.file ?? entry.id;
    return `<li class="post post-broken" data-filter="${escapeHtml(name.toLowerCase())}">
<div class="post-title">${file || escapeHtml(name)}</div>
${lines}</li>`;
  }
  const filter = escapeHtml(`${entry.title} ${tags.join(' ')}`.toLowerCase());
  const text = escapeHtml(entry.title);
  const href = problems.length === 0 ? pageHref(target, entry.id) : undefined;
  const title = href === undefined ? `<span>${text}</span>` : `<a href="${href}">${text}</a>`;
  const badge = entry.badge ? `<span class="badge">${escapeHtml(entry.badge)}</span>` : '';
  const where = entry.id === '' ? '' : `${escapeHtml(target.instance)} / ${escapeHtml(entry.id)}`;
  const meta = [escapeHtml((entry.updated ?? '').slice(0, 10)), where, file, escapeHtml(tags.join(', '))];
  return `<li class="post" data-filter="${filter}">
<div class="post-title">${title}${badge}</div>
<div class="post-meta">${meta.filter(Boolean).join(' \u00b7 ')}</div>
${lines}</li>`;
}

/**
 * @param {Group} group
 * @param {import('../render/i18n.js').Translator} words
 * @returns {string}
 */
function section({ target, entries, error }, words) {
  const heading = `${escapeHtml(target.instance)} \u00b7 ${escapeHtml(words.t(target.label))}`;
  const failed = error === undefined ? '' : `<p class="post-error">${escapeHtml(error)}</p>\n`;
  return `<section class="group" data-plugin="${escapeHtml(target.plugin)}" data-instance="${escapeHtml(target.instance)}" data-kind="${escapeHtml(target.kind)}">
<h2 class="group-title">${heading}</h2>
${failed}<ul class="posts">
${entries.map((entry) => row(target, entry)).join('\n')}
</ul>
</section>`;
}

/**
 * @param {import('../plugins/api.js').CreateField} field
 * @param {import('../render/i18n.js').Translator} words
 * @returns {string}
 */
function input(field, words) {
  const label = escapeHtml(field.label === undefined ? field.key : words.t(field.label));
  const key = escapeHtml(field.key);
  const attributes = `name="value:${key}" data-value="${key}"`;
  // A checkbox always has a value: `required` on it would force a check mark.
  if (field.type === 'boolean') return `<label><input type="checkbox" ${attributes}${field.default === true ? ' checked' : ''}> ${label}</label>`;
  const required = field.required ? ' required' : '';
  if (field.type === 'enum') {
    const options = ['', ...(field.values ?? [])]
      .map((value) => `<option value="${escapeHtml(value)}"${value === field.default ? ' selected' : ''}>${escapeHtml(value)}</option>`)
      .join('');
    return `<label>${label} <select ${attributes}${required}>${options}</select></label>`;
  }
  const placeholder = field.placeholder === undefined ? '' : ` placeholder="${escapeHtml(field.placeholder)}"`;
  const start = field.default === undefined ? undefined : escapeHtml(Array.isArray(field.default) ? field.default.join(', ') : String(field.default));
  if (MULTILINE_TYPES.has(field.type)) {
    // HTML drops a line break right after the tag, so one is given to drop.
    return `<label>${label} <textarea ${attributes}${placeholder}${required} autocomplete="off">\n${start ?? ''}</textarea></label>`;
  }
  const type = field.type === 'number' ? 'number" step="any' : 'text';
  const value = start === undefined ? '' : ` value="${start}"`;
  return `<label>${label} <input type="${type}" ${attributes}${value}${placeholder}${required} autocomplete="off"></label>`;
}

/**
 * One form for the instances of a kind that ask for the same fields.
 *
 * @param {KindTarget[]} targets
 * @param {import('../render/i18n.js').Translator} words
 * @returns {string}
 */
function createForms(targets, words) {
  /** @type {Map<string, { first: KindTarget, fields: import('../plugins/api.js').CreateField[], instances: string[] }>} */
  const forms = new Map();
  /** @type {string[]} */
  const failures = [];
  for (const target of targets.filter((candidate) => candidate.canCreate)) {
    try {
      const fields = target.createFields();
      const key = JSON.stringify([target.plugin, target.kind, fields]);
      const form = forms.get(key) ?? { first: target, fields, instances: [] };
      form.instances.push(target.instance);
      forms.set(key, form);
    } catch (error) {
      failures.push(`<p class="post-error">${escapeHtml(messageOf(error))}</p>`);
    }
  }
  /** @type {Set<string>} */
  const ids = new Set();
  const html = [...forms.values()].map(({ first, fields, instances }) => {
    let id = `new-${first.kind}`;
    for (let n = 2; ids.has(id); n += 1) id = `new-${first.kind}-${n}`;
    ids.add(id);
    /** @param {string} suffix @param {string} fallback */
    const word = (suffix, fallback) => escapeHtml(words.has(`${first.label}_${suffix}`) ? words.t(`${first.label}_${suffix}`) : fallback);
    const options = instances.map((instance) => `<option value="${escapeHtml(instance)}">${escapeHtml(instance)}</option>`).join('');
    return `<details id="${id}" class="new-post">
<summary>${word('new', `New in ${words.t(first.label)}`)}</summary>
<form id="${id}-form" class="new-post-form" data-plugin="${escapeHtml(first.plugin)}" data-kind="${escapeHtml(first.kind)}">
<label>${word('instance', 'In')} <select name="instance">${options}</select></label>
<label>Title <input type="text" name="title" required autocomplete="off"></label>
${fields.map((field) => input(field, words)).join('\n')}
<button type="submit">${word('create', 'Create')}</button>
<p class="new-post-error" role="alert" hidden></p>
</form>
</details>`;
  });
  const all = [...failures, ...html];
  return all.length === 0 ? '' : `<div id="new-documents">\n${all.join('\n')}\n</div>`;
}

/**
 * @param {string} siteId
 * @param {KindTarget[]} targets
 * @param {import('../render/i18n.js').Translator} words
 * @returns {string}
 */
export function listPage(siteId, targets, words) {
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>Posts - coffer editor</title>
<link rel="stylesheet" href="${EDIT_PATH}/assets/editor.css">
</head>
<body>
<h1>Posts of ${escapeHtml(siteId)}</h1>
${createForms(targets, words)}
<input id="filter" class="filter" type="search" placeholder="Filter by title or tag" aria-label="Filter by title or tag" autocomplete="off">
${listGroups(targets).map((group) => section(group, words)).join('\n')}
<script type="module" src="${EDIT_PATH}/assets/list.js"></script>
</body>
</html>
`;
}
