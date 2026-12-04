// The questions of `coffer deploy setup`. Tests replace this service.
import { createInterface } from 'node:readline';
import { Writable } from 'node:stream';

/**
 * @typedef {object} Prompt
 * @property {(question: string, fallback?: string) => Promise<string | undefined>} ask
 *   Resolves to the line as typed (empty for the default), or undefined when the input is closed.
 * @property {(question: string) => Promise<boolean>} confirm True only for a yes.
 * @property {(question: string) => Promise<string | undefined>} askSecret
 *   Like `ask`, for a credential: what is typed is not shown.
 */

/**
 * @param {NodeJS.ReadableStream} [input]
 * @param {NodeJS.WritableStream} [output]
 * @returns {Prompt}
 */
export function terminalPrompt(input = process.stdin, output = process.stdout) {
  /** @param {string} text @returns {Promise<string | undefined>} */
  const line = (text) =>
    new Promise((resolve) => {
      // One interface per question, so that the terminal is free between them.
      const reader = createInterface({ input, output });
      reader.on('close', () => resolve(undefined));
      reader.on('SIGINT', () => reader.close());
      reader.question(text, (answer) => {
        resolve(answer);
        reader.close();
      });
    });
  /** @param {string} text @returns {Promise<string | undefined>} */
  const hidden = (text) =>
    new Promise((resolve) => {
      output.write(text);
      // readline echoes what is typed into its output, so it gets one that drops everything.
      const nowhere = new Writable({ write: (_chunk, _encoding, done) => done() });
      const terminal = Boolean(/** @type {{ isTTY?: boolean }} */ (input).isTTY);
      const reader = createInterface({ input, output: nowhere, terminal, historySize: 0 });
      /** @type {string | undefined} */
      let typed;
      reader.on('close', () => {
        output.write('\n');
        resolve(typed);
      });
      reader.on('SIGINT', () => reader.close());
      reader.once('line', (answer) => {
        typed = answer;
        reader.close();
      });
    });
  return {
    askSecret: (question) => hidden(`${question}: `),
    ask: (question, fallback) => line(`${question}${fallback === undefined ? '' : ` [${fallback}]`}: `),
    confirm: async (question) => /^\s*y(es)?\s*$/i.test((await line(`${question} [y/N]: `)) ?? ''),
  };
}
