import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';

import { startServer } from '../api.js';

/** Longest time one print may take. */
const TIMEOUT_MS = 90_000;

/** Raised when the PDF file cannot be made. */
export class PdfError extends Error {
  /** @param {string} message */
  constructor(message) {
    super(message);
    this.name = 'PdfError';
  }
}

/**
 * Finds a Chromium-based browser: `CHROME_PATH`, then the usual places.
 *
 * @param {Record<string, string | undefined>} env
 * @param {NodeJS.Platform} [platform]
 * @returns {string}
 * @throws {PdfError}
 */
export function findBrowser(env, platform = process.platform) {
  const advice = 'install Chrome, Chromium or Edge, set CHROME_PATH to its program, or remove "pdf" from "downloads" in cv.yaml';
  if (env.CHROME_PATH) {
    if (existsSync(env.CHROME_PATH)) return env.CHROME_PATH;
    throw new PdfError(`CHROME_PATH names "${env.CHROME_PATH}", which does not exist; ${advice}`);
  }
  /** @type {string[]} */
  let candidates;
  if (platform === 'win32') {
    candidates = [env.PROGRAMFILES, env['PROGRAMFILES(X86)'], env.LOCALAPPDATA]
      .filter((root) => root !== undefined)
      .flatMap((root) => [join(root, 'Google/Chrome/Application/chrome.exe'), join(root, 'Microsoft/Edge/Application/msedge.exe')]);
  } else if (platform === 'darwin') {
    candidates = ['Google Chrome', 'Chromium', 'Microsoft Edge'].map((app) => `/Applications/${app}.app/Contents/MacOS/${app}`);
  } else {
    const names = ['google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'microsoft-edge'];
    candidates = (env.PATH ?? '').split(delimiter).filter(Boolean).flatMap((dir) => names.map((name) => join(dir, name)));
  }
  const found = candidates.find((candidate) => existsSync(candidate));
  if (found) return found;
  throw new PdfError(`no browser was found to make the PDF; ${advice}`);
}

/**
 * @param {string} program
 * @param {string[]} args
 * @param {Record<string, string | undefined>} env
 */
function run(program, args, env) {
  return new Promise((done, failed) => {
    const child = spawn(program, args, { env, stdio: ['ignore', 'ignore', 'pipe'], timeout: TIMEOUT_MS });
    let errors = '';
    child.stderr.on('data', (chunk) => {
      errors = (errors + chunk).slice(-2000);
    });
    child.on('error', (error) => failed(new PdfError(`cannot start "${program}": ${error.message}`)));
    child.on('close', (code, signal) => {
      if (code === 0) done(undefined);
      else failed(new PdfError(`"${program}" did not make the PDF (${signal ?? `exit ${code}`}): ${errors.trim()}`));
    });
  });
}

/**
 * Prints a page of a finished build to a PDF file with a headless browser.
 *
 * @param {object} options
 * @param {string} options.outDir Output directory of the site.
 * @param {string} options.baseUrl
 * @param {string} options.pageUrl Address of the page, with the path of `baseUrl`.
 * @param {Record<string, string | undefined>} [options.env]
 * @returns {Promise<Buffer>} The PDF file.
 */
export async function printPdf({ outDir, baseUrl, pageUrl, env = process.env }) {
  const browser = findBrowser(env);
  const origin = new URL(baseUrl).origin;
  const server = await startServer({
    dir: outDir,
    port: 0,
    // The links of the file must lead to the live site, not to this server.
    transform: (content, type) =>
      type.startsWith('text/html') ? Buffer.from(content.toString('utf8').replace(/(<a\b[^>]*?\shref=")\/(?!\/)/g, `$1${origin}/`)) : content,
  });
  const profile = mkdtempSync(join(tmpdir(), 'coffer-pdf-'));
  // The browser writes the file to a folder of its own; the caller writes it to the output.
  const printed = mkdtempSync(join(tmpdir(), 'coffer-pdf-out-'));
  const file = join(printed, 'page.pdf');
  try {
    const address = new URL(pageUrl, server.url);
    await run(
      browser,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        // Nothing but this server is reached, so a print counts no visit and needs no network.
        `--host-resolver-rules=MAP * ~NOTFOUND, EXCLUDE ${address.hostname}`,
        ...(process.getuid?.() === 0 ? ['--no-sandbox'] : []),
        `--user-data-dir=${profile}`,
        '--no-pdf-header-footer',
        '--virtual-time-budget=10000',
        `--print-to-pdf=${file}`,
        address.href,
      ],
      env,
    );
    const bytes = existsSync(file) ? readFileSync(file) : Buffer.alloc(0);
    if (bytes.subarray(0, 5).toString('latin1') !== '%PDF-') throw new PdfError(`"${browser}" ended without writing a PDF`);
    return bytes;
  } finally {
    await server.close();
    // A browser may hold its profile for a moment after it ends.
    rmSync(profile, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    rmSync(printed, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  }
}
