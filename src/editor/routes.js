import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

import { contentTypeFor } from '../serve.js';
import { EditorInputError, NotFoundError } from '../plugins/api.js';
import { resolvePostFile } from '../plugins/blogs/editor/posts.js';
import { createKindDocument, editorKinds, editorWords, redirectTarget } from './kinds.js';
import { findDocumentTarget, isPost, openDocument, realFolder } from './documents.js';
import { listGroups, listPage, pageHref } from './list-page.js';
import { createDiskEvents } from './events.js';
import { listDeck } from './deck.js';
import { coverApi, deleteImageApi, locationApi, renameImageApi, setLocationApi, uploadImage } from './api-images.js';
import { convertApi } from './api-convert.js';
import { publishApi, publishChecksApi } from './api-publish.js';
import { ConvertError } from './convert.js';
import { ImageActionError } from './image-actions.js';
import { RenameError } from './rename.js';
import { UploadError } from './upload.js';
import { ACCEPT_ATTRIBUTE } from './names.js';
import { THUMB_VERSION, resolveDeckFile, thumbnailOf } from './thumbs.js';
import { problemsOfPost } from './problems.js';
import { typesetTitleOf } from './title-preview.js';
import { fieldProblems, mergeFrontMatter, readFrontMatter } from './front-matter.js';
import { loadText, problemsOf as textProblems, restoreText, saveText, versionOf } from './save.js';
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

/** Largest request body of the post API. */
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
 */
async function restoreApi(address, request, response, known) {
  try {
    const [plugin, , kind, id] = address;
    assertSafeName(id);
    const data = await jsonBody(request);
    if (typeof data?.text !== 'string') throw new BodyError(400, 'The body needs "text" as a string.');
    const place = known.get(JSON.stringify(address));
    if (place === undefined) {
      const name = isPost(plugin, kind) ? `Post "${id}"` : `"${id}"`;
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
 * Answers `POST api/posts/{blog}/{slug}/front-matter`. The answer also has `typesetTitle`, the title as the page shows it. With `text` alone it
 * reads the form values and the other YAML out of the text. With `form` and
 * `more` as well it writes them into the text and returns the new text. Both
 * answer with the problems of the text, found by `parsePostSource`, sorted by
 * field. Nothing is written to disk: the save is the editor's own.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function frontMatterApi(site, parts, request, response) {
  try {
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
    const source = { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir };
    let data;
    try {
      data = JSON.parse((await readBody(request)).toString('utf8'));
    } catch (error) {
      if (error instanceof BodyError) throw error;
      throw new BodyError(400, 'The body is not valid JSON.');
    }
    if (typeof data?.text !== 'string') throw new BodyError(400, 'The body needs "text" as a string.');
    let text = data.text.replace(/\r\n/g, '\n');
    if (data.form !== undefined || data.more !== undefined) {
      if (typeof data.form !== 'object' || data.form === null || typeof data.more !== 'string') {
        throw new BodyError(400, 'The body needs "form" as an object and "more" as a string.');
      }
      text = mergeFrontMatter(text, data.form, data.more);
    }
    json(response, 200, {
      text,
      ...readFrontMatter(text),
      problems: fieldProblems(textProblems(source, text, site.timezone)),
      typesetTitle: typesetTitleOf(site, blogId, source, text, site.timezone),
    });
  } catch (error) {
    if (error instanceof NotFoundError) json(response, 404, { error: error.message });
    else if (error instanceof UnsafePathError || error instanceof URIError) json(response, 400, { error: error.message });
    else if (error instanceof BodyError) json(response, error.status, { error: error.message });
    else json(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Answers `GET api/posts/{blog}/{slug}/images`: the deck of the post, as
 * `{ images, videos }`.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite & { location?: { default: string, camera: string } }} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {boolean} head
 */
async function deckApi(site, parts, response, root, head) {
  try {
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
    const deck = await listDeck({
      source: { file: found.file, slug: found.slug, kind: found.kind, dir: found.dir },
      site,
      blogDir: found.blog.dir,
      root,
    });
    reply(response, 200, 'application/json; charset=utf-8', head ? '' : JSON.stringify(found.kind === 'file' ? { ...deck, flat: true } : deck));
  } catch (error) {
    if (error instanceof NotFoundError) json(response, 404, { error: error.message });
    else if (error instanceof UnsafePathError || error instanceof URIError) json(response, 400, { error: error.message });
    else json(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Answers `POST api/posts/{blog}/{slug}/images`: one uploaded image.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {number | undefined} maxBytes
 */
async function uploadApi(site, parts, request, response, root, maxBytes) {
  try {
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    const { status, body } = await uploadImage({ site, blogId, slug, request, root, maxBytes });
    json(response, status, body);
  } catch (error) {
    request.resume();
    if (error instanceof UploadError) json(response, error.status, { error: error.message });
    else if (error instanceof NotFoundError) json(response, 404, { error: error.message });
    else if (error instanceof UnsafePathError || error instanceof URIError) json(response, 400, { error: error.message });
    else if (!response.writableEnded) json(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Answers `POST api/posts/{blog}/{slug}/images/{name}/rename`: `{ to, baseVersion }`.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id, slug and image name, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function renameApi(site, parts, request, response) {
  try {
    const [blogId, slug, name] = parts.map((part) => decodeURIComponent(part));
    let data;
    try {
      data = JSON.parse((await readBody(request)).toString('utf8'));
    } catch (error) {
      if (error instanceof BodyError) throw error;
      throw new BodyError(400, 'The body is not valid JSON.');
    }
    if (data === null || typeof data !== 'object') throw new BodyError(400, 'The body needs "to" and "baseVersion".');
    const { status, body } = renameImageApi({ site, blogId, slug, name, data });
    json(response, status, body);
  } catch (error) {
    if (error instanceof RenameError) json(response, error.status, { error: error.message });
    else if (error instanceof NotFoundError) json(response, 404, { error: error.message });
    else if (error instanceof UnsafePathError || error instanceof URIError) json(response, 400, { error: error.message });
    else if (error instanceof BodyError) json(response, error.status, { error: error.message });
    else json(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}

/**
 * Answers `POST api/posts/{blog}/{slug}/convert`: `{ baseVersion }` is optional.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function convertRoute(site, parts, request, response) {
  try {
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    const raw = (await readBody(request)).toString('utf8');
    let data;
    try {
      data = raw.trim() === '' ? {} : JSON.parse(raw);
    } catch {
      throw new BodyError(400, 'The body is not valid JSON.');
    }
    if (data === null || typeof data !== 'object') throw new BodyError(400, 'The body must be a JSON object.');
    const { status, body } = convertApi({ site, blogId, slug, data });
    json(response, status, body);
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
 */
async function createRoute(targets, request, response) {
  try {
    const data = await createBody(request, 'The body needs "plugin", "instance", "kind" and "title".');
    const { target, id } = createKindDocument(targets(), data);
    const page = pageHref(target, id);
    json(response, 201, { plugin: target.plugin, instance: target.instance, kind: target.kind, id, page });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `POST api/posts`: `{ blog, title, date?, tags?, slug? }`, a new post.
 *
 * @param {() => import('./kinds.js').KindTarget[]} targets
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function createPostRoute(targets, request, response) {
  try {
    const { blog, title, date, tags, slug } = await createBody(request, 'The body needs "blog" and "title".');
    if (typeof blog !== 'string') throw new EditorInputError(['The body needs "blog" as a string.']);
    if (typeof title !== 'string') throw new EditorInputError(['The body needs "title" as a string.']);
    const target = targets().find((other) => other.plugin === 'blogs' && other.kind === 'post' && other.instance === blog);
    if (target === undefined) throw new NotFoundError(`Blog "${blog}" not found.`);
    const { id } = target.create({ title, values: { date, tags, slug } });
    json(response, 201, { blog, slug: id });
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `GET api/posts/{blog}/{slug}/publish`: the checks before Publish.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {import('../media/config.js').MediaConfig | undefined} media
 * @param {import('../config.js').CofferConfig | undefined} config
 */
async function publishRoute(site, parts, response, root, media, config) {
  try {
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    const { status, body } = await publishChecksApi({ site, blogId, slug, root, media, config });
    json(response, status, body);
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `POST api/posts/{blog}/{slug}/publish`. Progress goes out as
 * Server-Sent Events once the checks have passed (`progress`, then `result`);
 * a refusal before that answers plain JSON with its status.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 * @param {import('../media/config.js').MediaConfig | undefined} media
 * @param {import('../config.js').CofferConfig | undefined} config
 */
async function publishPostRoute(site, parts, request, response, root, media, config) {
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
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    let data;
    try {
      data = JSON.parse((await readBody(request)).toString('utf8'));
    } catch (error) {
      if (error instanceof BodyError) throw error;
      throw new BodyError(400, 'The body is not valid JSON.');
    }
    if (data === null || typeof data !== 'object' || Array.isArray(data)) throw new BodyError(400, 'The body needs "message" and "baseVersion".');
    const { status, body } = await publishApi({
      site,
      blogId,
      slug,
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
 * Answers `POST api/posts/{blog}/{slug}/cover`: `{ name, baseVersion }`.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id and slug, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 */
async function coverRoute(site, parts, request, response) {
  try {
    const [blogId, slug] = parts.map((part) => decodeURIComponent(part));
    let data;
    try {
      data = JSON.parse((await readBody(request)).toString('utf8'));
    } catch (error) {
      if (error instanceof BodyError) throw error;
      throw new BodyError(400, 'The body is not valid JSON.');
    }
    if (data === null || typeof data !== 'object') throw new BodyError(400, 'The body needs "name" and "baseVersion".');
    const { status, body } = coverApi({ site, blogId, slug, data });
    json(response, status, body);
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `GET` and `POST api/posts/{blog}/{slug}/images/{name}/location`.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id, slug and image name, still encoded.
 * @param {import('node:http').IncomingMessage} request
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 */
async function locationRoute(site, parts, request, response, root) {
  try {
    const [blogId, slug, name] = parts.map((part) => decodeURIComponent(part));
    if (request.method === 'POST') {
      let data;
      try {
        data = JSON.parse((await readBody(request)).toString('utf8'));
      } catch (error) {
        if (error instanceof BodyError) throw error;
        throw new BodyError(400, 'The body is not valid JSON.');
      }
      if (data === null || typeof data !== 'object') throw new BodyError(400, 'The body needs "setting", "value" and "baseVersion".');
      const { status, body } = setLocationApi({ site, blogId, slug, name, data });
      json(response, status, body);
      return;
    }
    const { status, body } = await locationApi({ site, blogId, slug, name, root });
    json(response, status, request.method === 'HEAD' ? {} : body);
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * Answers `DELETE api/posts/{blog}/{slug}/images/{name}`.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id, slug and image name, still encoded.
 * @param {import('node:http').ServerResponse} response
 * @param {string} root
 */
async function deleteRoute(site, parts, response, root) {
  try {
    const [blogId, slug, name] = parts.map((part) => decodeURIComponent(part));
    const { status, body } = await deleteImageApi({ site, blogId, slug, name, root });
    json(response, status, body);
  } catch (error) {
    sendActionError(response, error);
  }
}

/**
 * @param {import('node:http').ServerResponse} response
 * @param {unknown} error
 */
function sendActionError(response, error) {
  if (error instanceof ImageActionError) json(response, error.status, { error: error.message, ...error.extra });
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
 * Answers `GET api/posts/{blog}/{slug}/images/{name}/thumb`: the thumbnail as WebP.
 *
 * @param {import('../plugins/blogs/editor/list.js').ListSite} site
 * @param {string[]} parts Blog id, slug and image name, still encoded.
 * @param {import('node:http').ServerResponse} response
 * @param {string} root Folder of the configuration file; the cache is below it.
 * @param {boolean} head
 */
async function thumbApi(site, parts, response, root, head) {
  try {
    const [blogId, slug, name] = parts.map((part) => decodeURIComponent(part));
    const found = resolvePostFile({ timezone: site.timezone, blogs: site.blogs ?? [] }, blogId, slug);
    if (found.kind !== 'folder') throw new NotFoundError('A flat post has no images.');
    let file;
    try {
      file = resolveDeckFile(found.dir, name);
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
  } catch (error) {
    if (error instanceof NotFoundError) json(response, 404, { error: error.message });
    else if (error instanceof UnsafePathError || error instanceof URIError) json(response, 400, { error: error.message });
    else json(response, 500, { error: error instanceof Error ? error.message : String(error) });
  }
}

/** Folder of the editor's own script and styles. */
const ASSETS_DIR = fileURLToPath(new URL('./assets/', import.meta.url));

/**
 * The editor page of one document: header, the CodeMirror pane for the source,
 * and the conflict notice. The script loads the text through the API, whose
 * address the page gives. A post also has the front-matter form, the deck and
 * Publish. `body: 'none'` hides the source pane.
 *
 * @param {import('./documents.js').DocumentAddress} address
 * @param {string} title
 * @param {string | null} badge
 * @param {import('./page-config.js').EditorConfig} config
 * @param {import('../plugins/api.js').EditorDocument} document
 * @returns {string}
 */
function editorPage(address, title, badge, config, { pageUrl: previewUrl, body }) {
  const [plugin, instance, kind, id] = address;
  const post = isPost(plugin, kind);
  const api = `${EDIT_PATH}/api/${address.map(encodeURIComponent).join('/')}`;
  // The routes of a post that are not yet below its new address.
  const postsApi = post ? ` data-posts-api="${escapeHtml(`${EDIT_PATH}/api/posts/${encodeURIComponent(instance)}/${encodeURIComponent(id)}`)}"` : '';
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
<div id="editor" data-api="${escapeHtml(api)}"${postsApi} data-body="${body}">
<header class="bar">
<a href="${EDIT_PATH}/" class="back">\u2039 Posts</a>
<span class="bar-title">${escapeHtml(title)}</span>
${badge ? `<span class="badge">${escapeHtml(badge)}</span>` : ''}
<span id="status" class="status" role="status" aria-live="polite"></span>
${post ? '<button type="button" id="publish" disabled>Publish</button>\n' : ''}</header>
${post ? `<section id="front-matter" class="front-matter" aria-label="Front matter">
<ul data-fm-errors class="fm-errors" role="alert" aria-label="Problems of the front matter" hidden></ul>
<div class="fm-fields">
<label class="fm-field fm-title">Title <input type="text" data-field="title" autocomplete="off" disabled><span class="fm-typeset" data-typeset-title aria-label="Title as the page shows it" hidden></span><span class="fm-error" data-error-for="title" hidden></span></label>
<label class="fm-field">Date <input type="text" data-field="date" placeholder="YYYY-MM-DD HH:mm" autocomplete="off" disabled><span class="fm-error" data-error-for="date" hidden></span></label>
<label class="fm-field">Tags <input type="text" data-field="tags" placeholder="woodworking/boxes, joinery" autocomplete="off" disabled><span class="fm-error" data-error-for="tags" hidden></span></label>
<label class="fm-field fm-summary">Summary <input type="text" data-field="summary" autocomplete="off" disabled><span class="fm-error" data-error-for="summary" hidden></span></label>
<label class="fm-check"><input type="checkbox" data-field="draft" disabled> Draft<span class="fm-error" data-error-for="draft" hidden></span></label>
</div>
<details data-fm-more class="fm-more">
<summary>More front matter (YAML)</summary>
<textarea data-field="more" rows="6" spellcheck="false" aria-label="More front matter, as YAML" disabled></textarea>
<span class="fm-error" data-error-for="more" hidden></span>
</details>
</section>
` : ''}<div id="conflict" class="conflict" role="alert" hidden>
<strong>The file changed on disk.</strong>
<button type="button" id="load-disk">Load the version on disk</button>
<button type="button" id="overwrite">Overwrite it with mine</button>
</div>
<div id="gone" class="conflict" role="alert" hidden>
<strong id="gone-reason">The ${post ? 'post ' : ''}file is gone.</strong>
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
<section id="problems" class="problems" aria-label="Problems of this ${post ? 'post' : 'document'}" hidden>
<h2 id="problems-title" class="problems-title"></h2>
<ul id="problems-list" class="problems-list"></ul>
</section>
</section>
<aside id="mine" class="mine" hidden>
<div class="mine-head"><strong>Your text</strong> <button type="button" id="mine-close">Close</button></div>
<textarea id="mine-text" readonly aria-label="Your text, kept to copy from"></textarea>
</aside>
</div>
${post ? `<section id="deck" class="deck" aria-label="Deck">
<div class="deck-head"><strong>Deck</strong> <button type="button" data-deck-add>+ Add images</button> <button type="button" data-deck-insert disabled>Insert</button><input type="file" data-deck-input multiple hidden accept="${ACCEPT_ATTRIBUTE}"></div>
<ul data-deck-refusals class="deck-refusals" role="alert" hidden></ul>
<ul data-deck-cards class="deck-cards"></ul>
<ul data-deck-videos class="deck-videos" aria-label="Videos" hidden></ul>
</section>
` : ''}</div>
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
 * @typedef {object} EditorOptions
 * @property {string} token The token of this run.
 * @property {(import('../plugins/blogs/editor/list.js').ListSite & { id: string, baseUrl?: string }) | (() => import('../plugins/blogs/editor/list.js').ListSite & { id: string, baseUrl?: string })} site The site this server serves; the routes only reach its documents. A function is called on every request, so a changed configuration is seen.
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
  const open = (site, address) => openDocument(site, kindsOf(site), address);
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
      return problemsOfPost(lastReport, relative(root, document.file).split(sep).join('/'), site.id);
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
    const post = isPost(plugin, kind);
    /** @type {import('./events.js').DiskState} */
    const deleted = { state: 'missing', reason: post ? 'The post file was deleted.' : 'The file was deleted.' };
    try {
      const found = open(site, address);
      remember(known, address, found);
      return { state: 'file', version: versionOf(readFileSync(found.document.file)) };
    } catch (error) {
      if (error instanceof NotFoundError) {
        const here = kindsOf(site).some((other) => other.plugin === plugin && other.instance === instance && other.kind === kind);
        if (here) return deleted;
        return { state: 'missing', reason: `${post ? 'The blog ' : ''}"${instance}" is no longer in the configuration.` };
      }
      // The file vanished between the lookup and the read.
      if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return deleted;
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
      void createRoute(() => kindsOf(site), request, response);
      return true;
    }
    if (readOnly && url.pathname === `${EDIT_PATH}/api/posts`) {
      try {
        const targets = kindsOf(site).filter((target) => target.plugin === 'blogs' && target.kind === 'post');
        const posts = targets.flatMap((target) =>
          // The rows of this route are those of the posts: without the `refusal` of the host.
          target.list().map(({ id, updated, refusal: _, ...entry }) => ({
            blog: target.instance,
            slug: id,
            ...(updated === undefined ? {} : { date: updated }),
            ...entry,
          })),
        );
        json(response, 200, method === 'HEAD' ? {} : { posts });
      } catch (error) {
        sendActionError(response, error);
      }
      return true;
    }
    if (method === 'POST' && url.pathname === `${EDIT_PATH}/api/posts`) {
      void createPostRoute(() => kindsOf(site), request, response);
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
          else if (action === 'restore') void restoreApi(address, request, response, known);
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
    const apiImages = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/images$`));
    if (apiImages !== null && readOnly) {
      void deckApi(site, [apiImages[1], apiImages[2]], response, root, method === 'HEAD');
      return true;
    }
    if (apiImages !== null && method === 'POST') {
      void uploadApi(site, [apiImages[1], apiImages[2]], request, response, root, options.maxUpload);
      return true;
    }
    const apiThumb = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/images/([^/]+)/thumb$`));
    if (apiThumb !== null && readOnly) {
      void thumbApi(site, [apiThumb[1], apiThumb[2], apiThumb[3]], response, root, method === 'HEAD');
      return true;
    }
    const apiRename = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/images/([^/]+)/rename$`));
    if (apiRename !== null && method === 'POST') {
      void renameApi(site, [apiRename[1], apiRename[2], apiRename[3]], request, response);
      return true;
    }
    const apiLocation = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/images/([^/]+)/location$`));
    if (apiLocation !== null && (readOnly || method === 'POST')) {
      void locationRoute(site, [apiLocation[1], apiLocation[2], apiLocation[3]], request, response, root);
      return true;
    }
    const apiDelete = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/images/([^/]+)$`));
    if (apiDelete !== null && method === 'DELETE') {
      void deleteRoute(site, [apiDelete[1], apiDelete[2], apiDelete[3]], response, root);
      return true;
    }
    const apiPublish = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/publish$`));
    if (apiPublish !== null && readOnly) {
      void publishRoute(site, [apiPublish[1], apiPublish[2]], response, root, options.media, options.config?.());
      return true;
    }
    if (apiPublish !== null && method === 'POST') {
      void publishPostRoute(site, [apiPublish[1], apiPublish[2]], request, response, root, options.media, options.config?.());
      return true;
    }
    const apiCover = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/cover$`));
    if (apiCover !== null && method === 'POST') {
      void coverRoute(site, [apiCover[1], apiCover[2]], request, response);
      return true;
    }
    const apiConvert = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/convert$`));
    if (apiConvert !== null && method === 'POST') {
      void convertRoute(site, [apiConvert[1], apiConvert[2]], request, response);
      return true;
    }
    const apiFrontMatter = url.pathname.match(new RegExp(`^${EDIT_PATH}/api/posts/([^/]+)/([^/]+)/front-matter$`));
    if (apiFrontMatter !== null && method === 'POST') {
      void frontMatterApi(site, [apiFrontMatter[1], apiFrontMatter[2]], request, response);
      return true;
    }
    const page = url.pathname.match(new RegExp(`^${EDIT_PATH}/([^/]+)/([^/]+)/([^/]+)/([^/]+)$`));
    if (readOnly && page !== null && page[1] !== 'assets' && page[1] !== 'api') {
      try {
        const address = /** @type {import('./documents.js').DocumentAddress} */ (page.slice(1).map((part) => decodeURIComponent(part)));
        const { target, document } = open(site, address);
        const listed = target.list().find((entry) => entry.id === address[3]);
        const html = editorPage(address, listed?.title ?? address[3], listed?.badge ?? null, editorConfig(site), document);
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
