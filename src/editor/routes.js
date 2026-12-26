import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contentTypeFor } from '../serve.js';
import { EditorInputError, NotFoundError } from '../plugins/api.js';
import { createKindDocument, editorKinds, editorWords, kindWords, missingInstance, pageTitle, redirectTarget } from './kinds.js';
import { openDocument, realFolder } from './documents.js';
import { listGroups, listPage, pageHref } from './list-page.js';
import { createDiskEvents } from './events.js';
import { listDeck } from './deck.js';
import { coverApi, deleteImageApi, locationApi, renameImageApi, setLocationApi, uploadImage } from './api-images.js';
import { documentChecksApi, publishApi } from './api-publish.js';
import { ConvertError, convertDocument } from './convert.js';
import { mediaDocument } from './media-document.js';
import { ImageActionError } from './image-actions.js';
import { RenameError } from './rename.js';
import { UploadError } from './upload.js';
import { ACCEPT_ATTRIBUTE } from './names.js';
import { THUMB_VERSION, resolveDocumentFile, thumbnailOf } from './thumbs.js';
import { problemsOfFile } from './problems.js';
import { recordRename } from './former-paths.js';
import { frontMatterForm } from './form-page.js';
import { fieldProblems, fieldSet, mergeFrontMatter, readFrontMatter, repeatedAmounts } from './front-matter.js';
import { loadText, restoreText, saveText, versionOf } from './save.js';
import { UnsafePathError, assertInside, assertSafeName } from './safe-path.js';
import {
  EDIT_PATH,
  cookieHeader,
  hasValidCookie,
  isEditorPath,
  isSameOriginWrite,
  isWriteMethod,
} from './guard.js';
import { tokensEqual } from './token.js';
import { findVendorFile, vendorImportMap } from './vendor.js';
import { BUILT_IN_PLUGINS } from '../plugins/builtin.js';
import { configJson, editorConfig, findEngineFile } from './page-config.js';

/**
 * The editor routes of one site, served below `/__coffer/edit/` by
 * `coffer dev --edit`. Every route is guarded: no valid cookie, no answer but 403.
 */

/**
 * @param {string} text
 * @returns {string}
 */
function escapeHtml(text) {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {string} type
 * @param {string | Buffer} body
 * @param {Record<string, string>} [headers]
 */
function reply(response, status, type, body, headers = {}) {
  const buffer = Buffer.from(body);
  response.writeHead(status, {
    'Content-Type': type,
    'Content-Length': String(buffer.length),
    'Cache-Control': 'no-store',
    ...headers,
  });
  response.end(buffer);
}

/**
 * @param {import('node:http').ServerResponse} response
 */
function forbidden(response) {
  reply(response, 403, 'text/plain; charset=utf-8', 'Forbidden\n');
}

/** Largest request body of the editor API. */
const MAX_BODY = 32 * 1024 * 1024;

/**
 * @param {import('node:http').IncomingMessage} request
 * @returns {Promise<Buffer>}
 */
async function readBody(request) {
  /** @type {Buffer[]} */
  const chunks = [];
  let size = 0;
  for await (const chunk of request) {
    size += chunk.length;
    if (size > MAX_BODY) throw new BodyError(413, 'The request body is too large.');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

/** Error with the status to answer. */
class BodyError extends Error {
  /**
   * @param {number} status
   * @param {string} message
   */
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {number} status
 * @param {unknown} value
 */
function json(response, status, value) {
  reply(response, status, 'application/json; charset=utf-8', JSON.stringify(value));
}

/**
 * Where an opened document lives, kept for **Save as new file**.
 *
 * @typedef {{ file: string, folder: string, check: (text: string) => string[] }} KnownPlace
 */

/**
 * @param {Map<string, KnownPlace>} known
 * @param {import('./documents.js').DocumentAddress} address
 * @param {import('./documents.js').OpenDocument} open
 */
function remember(known, address, { document, check }) {
  known.set(JSON.stringify(address), { file: document.file, folder: realFolder(dirname(document.file)), check });
}

/**
 * @param {import('node:http').IncomingMessage} request
 * @returns {Promise<any>}
 */
async function jsonBody(request) {
  try {
    return JSON.parse((await readBody(request)).toString('utf8'));
  } catch (error) {
    if (error instanceof BodyError) throw error;
    throw new BodyError(400, 'The body is not valid JSON.');
  }
}

/**
 * Answers `GET` and `PUT` of `api/{plugin}/{instance}/{kind}/{id}/document`.
 *
 * @param {() => import('./documents.js').OpenDocument} open
 * @param {import('./documents.js').DocumentAddress} address
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {Map<string, KnownPlace>} known
 */
async function documentApi(open, address, request, response, root, known) {
  try {
    const found = open();
    remember(known, address, found);
    const { file, pageUrl } = found.document;
    if (request.method === 'GET') {
      const shownFile = relative(root, file).split(sep).join('/');
      json(response, 200, { file: shownFile, pageUrl, ...loadText(file, found.check) });
      return;
    }
    const data = await jsonBody(request);
    if (typeof data?.text !== 'string' || typeof data?.baseVersion !== 'string') {
      throw new BodyError(400, 'The body needs "text" and "baseVersion" as strings.');
    }
    const result = saveText(file, data.text, data.baseVersion, found.check);
    if (!result.ok) {
      json(response, 409, { version: result.version });
      return;
    }
    json(response, 200, { version: result.version, problems: result.problems });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `POST api/{plugin}/{instance}/{kind}/{id}/restore`: writes the text of
 * a document that is gone from disk back to where it was.
 *
 * @param {import('./documents.js').DocumentAddress} address
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {Map<string, KnownPlace>} known
 * @param {(plugin: string, kind: string) => string | undefined} nounOf
 */
async function restoreApi(address, request, response, known, nounOf) {
  try {
    const [plugin, , kind, id] = address;
    assertSafeName(id);
    const data = await jsonBody(request);
    if (typeof data?.text !== 'string') throw new BodyError(400, 'The body needs "text" as a string.');
    const place = known.get(JSON.stringify(address));
    if (place === undefined) {
      const noun = nounOf(plugin, kind);
      const name = noun === undefined ? `"${id}"` : `${noun.charAt(0).toUpperCase()}${noun.slice(1)} "${id}"`;
      throw new NotFoundError(`${name} was never opened here, so its place is not known.`);
    }
    // A link put in place of the folder must not move the write elsewhere.
    if (!existsSync(place.file) && realFolder(dirname(place.file)) !== place.folder) {
      throw new UnsafePathError(`The folder of "${id}" now leads elsewhere, so the text was not written.`);
    }
    const result = restoreText(place.file, data.text, place.check);
    if (!result.ok) {
      json(response, 409, { version: result.version });
      return;
    }
    json(response, 200, { version: result.version, problems: result.problems });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `POST api/{plugin}/{instance}/{kind}/{id}/front-matter`. `fields` is the field set that the page carries; a set
 * that is not the server's gets 409. With `text` alone it reads the values of the form and
 * the other YAML out of the text. With `form` and `more` as well it writes them into the text and returns the new text.
 * Both answer with the problems of the text, sorted by field, those of the kind `warning` last, and `typesetTitle`, the title as the page shows it.
 * Nothing is written to disk: the save is the editor's own.
 *
 * @param {() => import('./documents.js').OpenDocument} open
 * @param {string} id
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function frontMatterApi(open, id, request, response) {
  try {
    const found = open();
    const data = await jsonBody(request);
    if (typeof data?.text !== 'string') throw new BodyError(400, 'The body needs "text" as a string.');
    const fields = found.target.fields(id);
    // A rebuild of `coffer dev` can change the fields under an open page.
    if (data.fields !== fieldSet(fields)) {
      throw new BodyError(409, 'The fields of this form changed after the page loaded, so the form wrote nothing. Reload the page.');
    }
    let text = data.text.replace(/\r\n/g, '\n');
    if (data.form !== undefined || data.more !== undefined) {
      if (typeof data.form !== 'object' || data.form === null || typeof data.more !== 'string') {
        throw new BodyError(400, 'The body needs "form" as an object and "more" as a string.');
      }
      text = mergeFrontMatter(text, data.form, data.more, fields);
    }
    json(response, 200, {
      text,
      ...readFrontMatter(text, fields),
      problems: [
        ...repeatedAmounts(text, fields),
        ...fieldProblems(found.check(text), fields),
        ...fieldProblems(found.warnings(text), fields).map((warning) => ({ ...warning, kind: 'warning' })),
      ],
      typesetTitle: found.typesetTitle(text),
    });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `POST api/{plugin}/{instance}/{kind}/{id}/rename`: `{ to, baseVersion }` gives the document another id.
 * The answer has the new editing page, and `notes` of the kind.
 *
 * @param {() => import('./documents.js').OpenDocument} open
 * @param {(id: string) => import('./documents.js').OpenDocument} reopen
 * @param {string} id
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 */
async function renameApi(open, reopen, id, request, response, root) {
  try {
    const data = await jsonBody(request);
    if (typeof data?.to !== 'string' || typeof data?.baseVersion !== 'string') {
      throw new BodyError(400, 'The body needs "to" and "baseVersion" as strings.');
    }
    const { target, document } = open();
    if (target.rename === undefined) throw new NotFoundError(`A document of the kind "${target.kind}" cannot be renamed.`);
    const version = versionOf(readFileSync(document.file));
    if (version !== data.baseVersion) {
      json(response, 409, { version, error: 'The file changed on disk. Reload the editor.' });
      return;
    }
    const renamed = target.rename(id, data.to);
    const { file } = reopen(renamed.id).document;
    if (file !== document.file) recordRename(root, document.file, file);
    json(response, 200, { id: renamed.id, page: pageHref(target, renamed.id), notes: renamed.notes });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Reads the body of a create request.
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {string} missing The message for a body that is not an object.
 * @returns {Promise<Record<string, unknown>>}
 */
async function createBody(request, missing) {
  let data;
  try {
    data = JSON.parse((await readBody(request)).toString('utf8'));
  } catch (error) {
    if (error instanceof BodyError) throw error;
    throw new BodyError(400, 'The body is not valid JSON.');
  }
  if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new BodyError(400, missing);
  return data;
}

/**
 * Answers `POST api/documents`: `{ plugin, instance, kind, title, values? }`.
 *
 * @param {() => import('./kinds.js').KindTarget[]} targets
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {Parameters<typeof createKindDocument>[2]} missing
 */
async function createRoute(targets, request, response, missing) {
  try {
    const data = await createBody(request, 'The body needs "plugin", "instance", "kind" and "title".');
    const { target, id } = createKindDocument(targets(), data, missing);
    const page = pageHref(target, id);
    json(response, 201, { plugin: target.plugin, instance: target.instance, kind: target.kind, id, page });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Where a Publish request goes. It reads the kinds and the address, and may throw.
 *
 * @typedef {() => { site: Record<string, any>, targets: import('./kinds.js').KindTarget[], address: import('./documents.js').DocumentAddress }} OpenPublish
 */

/**
 * Answers `GET api/{plugin}/{instance}/{kind}/{id}/publish`: the checks before Publish.
 *
 * @param {OpenPublish} open
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {import('../media/config.js').MediaConfig | undefined} media
 * @param {import('../config.js').CofferConfig | undefined} config
 */
async function publishRoute(open, response, root, media, config) {
  try {
    const { status, body } = await documentChecksApi({ ...open(), root, media, config });
    json(response, status, body);
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `POST api/{plugin}/{instance}/{kind}/{id}/publish`. Progress goes out as
 * Server-Sent Events once the checks have passed (`progress`, then `result`);
 * a refusal before that answers plain JSON with its status.
 *
 * @param {OpenPublish} open
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {import('../media/config.js').MediaConfig | undefined} media
 * @param {import('../config.js').CofferConfig | undefined} config
 */
async function publishDocumentRoute(open, request, response, root, media, config) {
  let streaming = false;
  /** @param {string} event @param {unknown} data */
  const send = (event, data) => {
    if (!streaming) {
      streaming = true;
      response.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
    }
    response.write(['event: ' + event, 'data: ' + JSON.stringify(data), '', ''].join('\n'));
  };
  try {
    let data;
    try {
      data = JSON.parse((await readBody(request)).toString('utf8'));
    } catch (error) {
      if (error instanceof BodyError) throw error;
      throw new BodyError(400, 'The body is not valid JSON.');
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new BodyError(400, 'The body needs "message" and "baseVersion".');
    const { status, body } = await publishApi({
      open,
      data,
      root,
      media,
      config,
      onProgress: (step, text) => send('progress', { step, text }),
    });
    if (streaming) {
      send('result', { status, ...body });
      response.end();
    } else {
      json(response, status, body);
    }
  } catch (error) {
    if (streaming) {
      send('result', { status: 500, error: error instanceof Error ? error.message : String(error) });
      response.end();
    } else {
      sendActionError(response, error);
    }
  }
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {unknown} error
 */
function sendActionError(response, error) {
  if (error instanceof ImageActionError) json(response, error.status, { error: error.message, ...error.extra });
  else if (error instanceof RenameError || error instanceof UploadError) json(response, error.status, { error: error.message });
  else if (error instanceof EditorInputError) json(response, error.status, { error: error.message, errors: error.errors });
  else if (error instanceof ConvertError) json(response, error.status, { error: error.message });
  else if (error instanceof NotFoundError) json(response, 404, { error: error.message });
  else if (error instanceof UnsafePathError || error instanceof URIError) json(response, 400, { error: error.message });
  else if (error instanceof BodyError) json(response, error.status, { error: error.message });
  else json(response, 500, { error: error instanceof Error ? error.message : String(error) });
}

/**
 * The error of an editing page, as text.
 *
 * @param {import('node:http').ServerResponse} response
 * @param {unknown} error
 */
function sendPageError(response, error) {
  if (error instanceof NotFoundError) reply(response, 404, 'text/plain; charset=utf-8', 'Not Found\n');
  else if (error instanceof UnsafePathError || error instanceof URIError) reply(response, 400, 'text/plain; charset=utf-8', 'Bad Request\n');
  else reply(response, 500, 'text/plain; charset=utf-8', `${error instanceof Error ? error.message : String(error)}\n`);
}

/**
 * The thumbnail of an image of a document, as WebP.
 *
 * @param {import('./media-document.js').MediaDocument} document
 * @param {string} name
 * @param {import('node:http').ServerResponse} response
 * @param {string} root Folder of the configuration file; the cache is below it.
 * @param {boolean} head
 */
async function thumbApi(document, name, response, root, head) {
  if (document.flat) throw new NotFoundError(`A flat ${document.noun} has no images.`);
  let file;
  try {
    file = resolveDocumentFile(document, name);
  } catch (error) {
    if (error instanceof UnsafePathError) throw error;
    throw new NotFoundError(`There is no image "${name}".`);
  }
  const thumb = await thumbnailOf({ file, cacheDir: join(root, '.cache') });
  if (thumb === null) {
    json(response, 404, { error: `"${name}" is not an image coffer accepts.` });
    return;
  }
  reply(response, 200, 'image/webp', head ? '' : thumb.bytes, {
    'Cache-Control': 'private, max-age=31536000, immutable',
    ETag: `"${thumb.hash}.v${THUMB_VERSION}"`,
  });
}

/**
 * Which media action an address and a method ask for.
 *
 * @param {string} rest The path below `.../{id}/`, still encoded.
 * @param {string} method
 * @returns {{ action: 'deck' | 'upload' | 'thumb' | 'rename' | 'location' | 'delete' | 'cover' | 'convert', name?: string } | undefined}
 */
function mediaAction(rest, method) {
  const readOnly = method === 'GET' || method === 'HEAD';
  const write = method === 'POST';
  if (rest === 'images') return readOnly ? { action: 'deck' } : write ? { action: 'upload' } : undefined;
  if ((rest === 'cover' || rest === 'convert') && write) return { action: rest };
  const image = /^images\/([^/]+)(?:\/(thumb|rename|location))?$/.exec(rest);
  if (image === null) return undefined;
  const [, name, action] = image;
  if (action === undefined) return method === 'DELETE' ? { action: 'delete', name } : undefined;
  const allowed = action === 'thumb' ? readOnly : action === 'rename' ? write : readOnly || write;
  return allowed ? { action: /** @type {'thumb' | 'rename' | 'location'} */ (action), name } : undefined;
}

/**
 * The body of a media action: a JSON object. `convert` may have none.
 *
 * @param {import('node:http').IncomingMessage} request
 * @param {string} missing The message for a body that is not an object.
 * @param {boolean} [optional]
 * @returns {Promise<Record<string, unknown>>}
 */
async function actionBody(request, missing, optional = false) {
  const raw = (await readBody(request)).toString('utf8');
  let data;
  try {
    data = optional && raw.trim() === '' ? {} : JSON.parse(raw);
  } catch {
    throw new BodyError(400, 'The body is not valid JSON.');
  }
  if (data === null || typeof data !== 'object') throw new BodyError(400, missing);
  return data;
}

/**
 * Answers a media action of a document (specs/plugins.md, section 11.2).
 *
 * @param {NonNullable<ReturnType<typeof mediaAction>>} asked
 * @param {() => import('./media-document.js').MediaDocument} open
 * @param {{ site: Record<string, any>, root: string, maxBytes: number | undefined, request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse }} context
 */
async function mediaApi({ action, name: encoded = '' }, open, { site, root, maxBytes, request, response }) {
  const head = request.method === 'HEAD';
  /** @param {{ status: number, body: unknown }} answer */
  const send = ({ status, body }) => json(response, status, head ? {} : body);
  try {
    const name = decodeURIComponent(encoded);
    if (action === 'deck') {
      const document = open();
      const deck = await listDeck({ document, site, root });
      // `flat` makes the page offer the conversion, so it needs a kind that converts.
      send({ status: 200, body: document.flat && document.convert !== undefined ? { ...deck, flat: true } : deck });
    } else if (action === 'upload') send(await uploadImage({ site, document: open(), request, root, maxBytes }));
    else if (action === 'thumb') await thumbApi(open(), name, response, root, head);
    else if (action === 'delete') send(await deleteImageApi({ site, document: open(), name, root }));
    else if (action === 'location' && request.method !== 'POST') send(await locationApi({ site, document: open(), name, root }));
    else if (action === 'location') {
      const data = await actionBody(request, 'The body needs "setting", "value" and "baseVersion".');
      send(setLocationApi({ document: open(), name, data }));
    } else if (action === 'rename') {
      const data = await actionBody(request, 'The body needs "to" and "baseVersion".');
      send(renameImageApi({ document: open(), name, data }));
    } else if (action === 'cover') {
      const data = await actionBody(request, 'The body needs "name" and "baseVersion".');
      send(coverApi({ document: open(), data }));
    } else {
      const { baseVersion } = await actionBody(request, 'The body must be a JSON object.', true);
      if (baseVersion !== undefined && typeof baseVersion !== 'string') throw new ConvertError(400, 'The body may hold "baseVersion" as a string.');
      const result = convertDocument({ document: open(), baseVersion });
      if (!result.ok) send({ status: 409, body: { version: result.version } });
      else send({ status: 200, body: { slug: result.id, kind: 'folder', text: result.text, version: result.version, problems: result.problems } });
    }
  } catch (error) {
    // An upload that is refused early must still be read to its end.
    if (action === 'upload') request.resume();
    if (!response.writableEnded) sendActionError(response, error);
  }
}

/** Folder of the editor's own script and styles. */
const ASSETS_DIR = fileURLToPath(new URL('./assets/', import.meta.url));

/**
 * The editor page of one document: header, the CodeMirror pane for the source,
 * and the conflict notice. The script loads the text through the API, whose
 * address the page gives, the front-matter form, the deck and Publish. `body: 'none'` hides the source pane, and then nothing inserts
 * into the text.
 *
 * @param {import('./documents.js').DocumentAddress} address
 * @param {string} title
 * @param {string | null} badge
 * @param {import('./page-config.js').EditorConfig} config
 * @param {import('../plugins/api.js').EditorDocument} document
 * @param {string} form The front-matter form, as HTML.
 * @param {string} listTitle The name of the list page.
 * @param {string | undefined} noun What the texts call the document; `document` without one.
 * @returns {string}
 */
function editorPage(address, title, badge, config, { pageUrl: previewUrl, body }, form, listTitle, noun) {
  const called = escapeHtml(noun ?? 'document');
  const api = `${EDIT_PATH}/api/${address.map(encodeURIComponent).join('/')}`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="robots" content="noindex">
<title>${escapeHtml(title)} - coffer editor</title>
<link rel="stylesheet" href="${EDIT_PATH}/assets/editor.css">
<script type="importmap">${vendorImportMap(`${EDIT_PATH}/assets`)}</script>
</head>
<body class="editor-page">
<script type="application/json" id="coffer-config">${configJson(config)}</script>
<div id="editor" data-noun="${called}" data-api="${escapeHtml(api)}" data-body="${body}">
<header class="bar">
<a href="${EDIT_PATH}/" class="back">\u2039 ${escapeHtml(listTitle)}</a>
<span class="bar-title" data-bar-title>${escapeHtml(title)}</span>
${badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ''}
<span id="status" class="status" role="status" aria-live="polite"></span>
<button type="button" id="publish" disabled>Publish</button>
</header>
${form}<div id="conflict" class="conflict" role="alert" hidden>
<strong>The file changed on disk.</strong>
<button type="button" id="load-disk">Load the version on disk</button>
<button type="button" id="overwrite">Overwrite it with mine</button>
</div>
<div id="gone" class="conflict" role="alert" hidden>
<strong id="gone-reason">The ${noun === undefined ? '' : `${called} `}file is gone.</strong>
<span>Your text is kept.</span>
<button type="button" id="save-new">Save as new file</button>
</div>
<div class="pane-tabs" role="group" aria-label="Panes">
<button type="button" data-pane-tab="source" aria-pressed="true">Source</button>
<button type="button" data-pane-tab="preview" aria-pressed="false">Preview</button>
</div>
<div class="panes" data-pane="${body === 'none' ? 'preview' : 'source'}">
<div id="source" class="source"></div>
<div id="splitter" class="splitter" role="separator" aria-orientation="vertical" aria-label="Resize the panes" tabindex="0"></div>
<section id="preview-pane" class="preview-pane" aria-label="Preview">
<iframe id="preview" class="preview" title="The page as built" src="${escapeHtml(previewUrl)}"></iframe>
<section id="problems" class="problems" aria-label="Problems of this ${called}" hidden>
<h2 id="problems-title" class="problems-title"></h2>
<ul id="problems-list" class="problems-list"></ul>
</section>
</section>
<aside id="mine" class="mine" hidden>
<div class="mine-head"><strong>Your text</strong> <button type="button" id="mine-close">Close</button></div>
<textarea id="mine-text" readonly aria-label="Your text, kept to copy from"></textarea>
</aside>
</div>
<section id="deck" class="deck" aria-label="Deck" data-noun="${called}">
<div class="deck-head"><strong>Deck</strong> <button type="button" data-deck-add>+ Add images</button> <button type="button" data-deck-insert disabled${body === 'none' ? ' hidden' : ''}>Insert</button> <button type="button" data-deck-carousel disabled${body === 'none' ? ' hidden' : ''}>Carousel</button> <button type="button" data-deck-cancel hidden>Cancel</button><span data-deck-hint class="deck-hint" role="status"></span><input type="file" data-deck-input multiple hidden accept="${ACCEPT_ATTRIBUTE}"></div>
<ul data-deck-refusals class="deck-refusals" role="alert" hidden></ul>
<ul data-deck-cards class="deck-cards"></ul>
<ul data-deck-videos class="deck-videos" aria-label="Videos" hidden></ul>
</section>
</div>
<script type="module" src="${EDIT_PATH}/assets/editor.js"></script>
</body>
</html>
`;
}

/**
 * Finds a file of the editor's own assets. Every segment must be a plain name.
 *
 * @param {string} rest The path below `assets/`.
 * @returns {string | undefined} The real path, or undefined when there is no such file.
 */
function findAsset(rest) {
  try {
    const names = rest.split('/').map((part) => assertSafeName(decodeURIComponent(part)));
    const file = join(ASSETS_DIR, ...names);
    if (!existsSync(file) || !statSync(file).isFile()) return undefined;
    return assertInside(ASSETS_DIR, file);
  } catch (error) {
    if (error instanceof UnsafePathError || error instanceof URIError) return undefined;
    throw error;
  }
}

/**
 * @typedef {Record<string, any> & { id: string, theme?: string | null, video?: import('../video/rules.js').SiteVideoConfig }} EditorSite
 *
 * @typedef {object} EditorOptions
 * @property {string} token The token of this run.
 * @property {EditorSite | (() => EditorSite)} site The site this server serves; the routes only reach its documents. A function is called on every request, so a changed configuration is seen.
 * @property {string} [root] Folder that file paths in the list are shown relative to (the folder of the configuration file).
 * @property {string} [outDir] Output folder of the site in the dev build, for the editor kinds.
 * @property {import('../media/config.js').MediaConfig} [media] The `media` block of the configuration, when it has one.
 * @property {() => import('../config.js').CofferConfig} [config] Gives the current configuration; Publish builds the site with it, and its plugins give the editor kinds.
 * @property {number} [maxUpload] Largest image upload in bytes; 100 MB when missing.
 */

/**
 * Makes the request handler of one site's editor. It has the shape of the
 * `intercept` option of `startServer`: it returns true when it has answered.
 *
 * @param {EditorOptions} options
 * @returns {((request: import('node:http').IncomingMessage, response: import('node:http').ServerResponse, url: URL) => boolean) & { recheck: () => void, close: () => void, setReport: (report: import('../report.js').ReportData | null) => void }}
 *   `recheck` tells the open editors to look at their files again; `setReport` keeps the report of the last dev build (in memory only) and sends the new problems to the open editors; `close` ends their streams.
 */
export function createEditorHandler(options) {
  const { token, root = process.cwd() } = options;
  const currentSite = () => (typeof options.site === 'function' ? options.site() : options.site);
  /** The kinds of the site, made anew for each request. */
  const kindsOf = (/** @type {Record<string, any>} */ site) =>
    editorKinds({ site, config: options.config?.(), root, outDir: options.outDir });
  /** @type {Map<string, KnownPlace>} */
  const known = new Map();
  /** @type {import('../report.js').ReportData | null} */
  let lastReport = null;
  /**
   * @param {Record<string, any>} site
   * @param {import('./documents.js').DocumentAddress} address
   */
  const open = (site, address) => openDocument(site, kindsOf(site), address, options.config?.());
  /** The words of a kind, for the messages about its documents. */
  const wordsFor = (/** @type {Record<string, any>} */ site, /** @type {string} */ plugin, /** @type {string} */ kind) =>
    kindWords(site, options.config?.(), plugin, kind);
  /**
   * The document as the media actions see it.
   *
   * @param {Record<string, any>} site
   * @param {import('./documents.js').DocumentAddress} address
   * @returns {import('./media-document.js').MediaDocument}
   */
  const openMedia = (site, address) => {
    const [plugin, instance, kind, id] = address;
    return mediaDocument({
      ...open(site, address),
      id,
      noun: wordsFor(site, plugin, kind).noun ?? 'document',
      reopen: (next) => openMedia(site, [plugin, instance, kind, next]),
    });
  };
  /**
   * The problems of one document in the last dev build: only findings whose file is that document.
   *
   * @param {...string} parts The address of the document.
   * @returns {import('./problems.js').Problem[]}
   */
  const problemsOf = (...parts) => {
    const site = currentSite();
    try {
      const { document } = open(site, /** @type {import('./documents.js').DocumentAddress} */ (parts));
      return problemsOfFile(lastReport, relative(root, document.file).split(sep).join('/'), site.id);
    } catch (error) {
      if (error instanceof NotFoundError) return [];
      throw error;
    }
  };
  /**
   * What the disk holds for a document.
   *
   * @param {...string} parts The address of the document.
   * @returns {import('./events.js').DiskState}
   */
  const diskState = (...parts) => {
    const site = currentSite();
    const address = /** @type {import('./documents.js').DocumentAddress} */ (parts);
    const [plugin, instance, kind] = address;
    /** @returns {import('./events.js').DiskState} */
    const deleted = () => {
      const { noun } = wordsFor(site, plugin, kind);
      return { state: 'missing', reason: `The ${noun === undefined ? '' : `${noun} `}file was deleted.` };
    };
    try {
      const found = open(site, address);
      remember(known, address, found);
      return { state: 'file', version: versionOf(readFileSync(found.document.file)) };
    } catch (error) {
      if (error instanceof NotFoundError) {
        const here = kindsOf(site).some((other) => other.plugin === plugin && other.instance === instance && other.kind === kind);
        if (here) return deleted();
        const word = wordsFor(site, plugin, kind).instance;
        return { state: 'missing', reason: `${word === undefined ? '' : `The ${word.toLowerCase()} `}"${instance}" is no longer in the configuration.` };
      }
      // The file vanished between the lookup and the read.
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return deleted();
      throw error;
    }
  };
  const events = createDiskEvents(diskState, problemsOf);
  const handler = (/** @type {import('node:http').IncomingMessage} */ request, /** @type {import('node:http').ServerResponse} */ response, /** @type {URL} */ url) => {
    if (!isEditorPath(url.pathname)) return false;
    const site = currentSite();

    const given = url.searchParams.get('token');
    if (given !== null && !isWriteMethod(request.method ?? 'GET')) {
      if (!tokensEqual(given, token)) {
        forbidden(response);
        return true;
      }
      // Hand the token over as a cookie and drop it from the address.
      const rest = new URLSearchParams(url.search);
      rest.delete('token');
      const query = rest.toString();
      const location = `${url.pathname}${query === '' ? '' : `?${query}`}`;
      reply(response, 303, 'text/plain; charset=utf-8', 'See Other\n', {
        'Set-Cookie': cookieHeader(token),
        Location: location,
      });
      return true;
    }

    if (!hasValidCookie(request, token)) {
      forbidden(response);
      return true;
    }
    const method = request.method ?? 'GET';
    if (isWriteMethod(method) && !isSameOriginWrite(request)) {
      forbidden(response);
      return true;
    }

    const readOnly = method === 'GET' || method === 'HEAD';
    if (readOnly && url.pathname === `${EDIT_PATH}/`) {
      try {
        const page = listPage(site.id, kindsOf(site), editorWords(site, options.config?.()));
        reply(response, 200, 'text/html; charset=utf-8', method === 'HEAD' ? '' : page);
      } catch (error) {
        sendActionError(response, error);
      }
      return true;
    }
    if (readOnly && url.pathname === `${EDIT_PATH}/api/documents`) {
      try {
        const groups = listGroups(kindsOf(site)).map(({ target, entries, error }) => {
          const { plugin, instance, kind, label } = target;
          return { plugin, instance, kind, label, entries, ...(error === undefined ? {} : { error }) };
        });
        json(response, 200, method === 'HEAD' ? {} : { groups });
      } catch (error) {
        sendActionError(response, error);
      }
      return true;
    }
    if (method === 'POST' && url.pathname === `${EDIT_PATH}/api/documents`) {
      void createRoute(() => kindsOf(site), request, response, (plugin, instance, kind) =>
        missingInstance(site, options.config?.(), plugin, instance, kind),
      );
      return true;
    }
    const apiDocument = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/([^/]+)/([^/]+)/([^/]+)/([^/]+)/(document|restore|events|problems)$`));
    if (apiDocument !== null) {
      const action = apiDocument[5];
      const allowed = action === 'document' ? method === 'GET' || method === 'PUT' : action === 'restore' ? method === 'POST' : readOnly;
      if (allowed) {
        try {
          const address = /** @type {import('./documents.js').DocumentAddress} */ (apiDocument.slice(1, 5).map((part) => decodeURIComponent(part)));
          if (action === 'document') void documentApi(() => open(site, address), address, request, response, root, known);
          else if (action === 'restore') void restoreApi(address, request, response, known, (plugin, kind) => wordsFor(site, plugin, kind).noun);
          else {
            assertSafeName(address[3]);
            if (action === 'events') events.subscribe(response, ...address);
            else json(response, 200, { problems: problemsOf(...address) });
          }
        } catch (error) {
          sendActionError(response, error);
        }
        return true;
      }
    }
    const apiMedia = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/([^/]+)/([^/]+)/([^/]+)/([^/]+)/(images(?:/.*)?|cover|convert)$`));
    const asked = apiMedia === null ? undefined : mediaAction(apiMedia[5], method);
    if (apiMedia !== null && asked !== undefined) {
      const open = () => {
        const address = /** @type {import('./documents.js').DocumentAddress} */ (apiMedia.slice(1, 5).map((part) => decodeURIComponent(part)));
        return openMedia(site, address);
      };
      void mediaApi(asked, open, { site, root, maxBytes: options.maxUpload, request, response });
      return true;
    }
    const apiPublish = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/([^/]+)/([^/]+)/([^/]+)/([^/]+)/publish$`));
    if (apiPublish !== null && (readOnly || method === 'POST')) {
      const open = () => ({
        site,
        targets: kindsOf(site),
        address: /** @type {import('./documents.js').DocumentAddress} */ (apiPublish.slice(1).map((part) => decodeURIComponent(part))),
      });
      if (readOnly) void publishRoute(open, response, root, options.media, options.config?.());
      else void publishDocumentRoute(open, request, response, root, options.media, options.config?.());
      return true;
    }
    const apiFrontMatter = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/([^/]+)/([^/]+)/([^/]+)/([^/]+)/front-matter$`));
    if (apiFrontMatter !== null && method === 'POST') {
      const address = () => /** @type {import('./documents.js').DocumentAddress} */ (apiFrontMatter.slice(1).map((part) => decodeURIComponent(part)));
      try {
        const [, , , id] = address();
        void frontMatterApi(() => open(site, address()), id, request, response);
      } catch (error) {
        sendActionError(response, error);
      }
      return true;
    }
    const apiRename = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/([^/]+)/([^/]+)/([^/]+)/([^/]+)/rename$`));
    if (apiRename !== null && method === 'POST') {
      try {
        const [plugin, instance, kind, id] = apiRename.slice(1).map((part) => decodeURIComponent(part));
        const openId = (/** @type {string} */ name) => open(site, [plugin, instance, kind, name]);
        void renameApi(() => openId(id), openId, id, request, response, root);
      } catch (error) {
        sendActionError(response, error);
      }
      return true;
    }
    const page = url.pathname.match(new RegExp(`^${EDIT_PATH}/([^/]+)/([^/]+)/([^/]+)/([^/]+)$`));
    if (readOnly && page !== null && page[1] !== 'assets' && page[1] !== 'api') {
      try {
        const address = /** @type {import('./documents.js').DocumentAddress} */ (page.slice(1).map((part) => decodeURIComponent(part)));
        const { target, document } = open(site, address);
        const listed = target.list().find((entry) => entry.id === address[3]);
        const words = editorWords(site, options.config?.());
        const form = frontMatterForm(target.fields(address[3]), words, {
          suggestions: target.suggestions(address[3]),
          coverField: target.coverField,
          id: target.rename === undefined ? undefined : address[3],
        });
        const html = editorPage(
          address,
          listed?.title ?? address[3],
          listed?.badge ?? null,
          editorConfig(site),
          document,
          form,
          pageTitle(kindsOf(site), words),
          wordsFor(site, address[0], address[2]).noun,
        );
        reply(response, 200, 'text/html; charset=utf-8', method === 'HEAD' ? '' : html);
      } catch (error) {
        sendPageError(response, error);
      }
      return true;
    }
    if (readOnly && url.pathname.startsWith(`${EDIT_PATH}/assets/`)) {
      const rest = url.pathname.slice(`${EDIT_PATH}/assets/`.length);
      const file = rest.startsWith('vendor/')
        ? findVendorFile(rest)
        : rest.startsWith('engine/')
          ? findEngineFile(rest)
          : findAsset(rest);
      if (file !== undefined) {
        const content = readFileSync(file);
        reply(response, 200, contentTypeFor(file), method === 'HEAD' ? '' : content);
        return true;
      }
    }
    // An address of an older form. It comes last, so that no route and no asset is taken for one.
    if (readOnly && url.pathname.startsWith(`${EDIT_PATH}/`)) {
      try {
        const segments = url.pathname.slice(`${EDIT_PATH}/`.length).split('/');
        if (segments.every((segment) => segment !== '')) {
          const to = redirectTarget(
            options.config?.()?.plugins ?? BUILT_IN_PLUGINS,
            kindsOf(site),
            segments.map((segment) => decodeURIComponent(segment)),
          );
          if (to !== undefined) {
            reply(response, 302, 'text/plain; charset=utf-8', 'Found\n', { Location: `${pageHref(to.target, to.id)}${url.search}` });
            return true;
          }
        }
      } catch (error) {
        sendPageError(response, error);
        return true;
      }
    }
    reply(response, 404, 'text/plain; charset=utf-8', 'Not Found\n');
    return true;
  };
  return Object.assign(handler, {
    recheck: () => events.recheck(),
    setReport: (/** @type {import('../report.js').ReportData | null} */ report) => {
      lastReport = report;
      events.sendProblems();
    },
    close: () => events.close(),
  });
}
