// The questions of `coffer deploy setup`. Tests replace this service.
import { createInterface } from 'node:readline';

/**
 * @typedef {object} Prompt
 * @property {(question: string, fallback?: string) => Promise<string | undefined>} ask
 *   Resolves to the line as typed (empty for the default), or undefined when the input is closed.
 * @property {(question: string) => Promise<boolean>} confirm True only for a yes.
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
  return {
    ask: (question, fallback) => line(`${question}${fallback === undefined ? '' : ` [${fallback}]`}: `),
    confirm: async (question) => /^\s*y(es)?\s*$/i.test((await line(`${question} [y/N]: `)) ?? ''),
  };
}
