// What the parts of `coffer deploy setup` share.

/** Ends the setup; the message is for the user. */
export class SetupError extends Error {
  /** @param {string} message @param {1 | 2} [code] */
  constructor(message, code = 1) {
    super(message);
    this.code = code;
  }
}

export const declined = () => new SetupError('stopped without a yes. Nothing further was changed.');

/**
 * @param {import('./prompt.js').Prompt} prompt
 * @param {string} question
 */
export async function confirmed(prompt, question) {
  if (!(await prompt.confirm(question))) throw declined();
}

/**
 * @param {import('./strategy.js').CommandRunner} runner
 * @param {string} dir
 */
export function commandsIn(runner, dir) {
  /** @param {string} command @param {string[]} args */
  const call = (command, args) =>
    // The messages of git are read, so they must not be translated.
    runner(command, args, { cwd: dir, capture: true, env: { GIT_TERMINAL_PROMPT: '0', LC_ALL: 'C' } });
  /** @param {string} command @param {string[]} args @param {import('../run-command.js').RunResult} result */
  const failure = (command, args, result) =>
    new SetupError(`${command} ${args.join(' ')} failed:\n${(result.error ?? `${result.stdout}${result.stderr}`).trimEnd()}`);
  /** @param {string} command @param {string[]} args */
  const must = async (command, args) => {
    const result = await call(command, args);
    if (result.code !== 0) throw failure(command, args, result);
    return result.stdout;
  };
  /**
   * Runs a command on the terminal of the user, who sees its progress and can
   * answer it.
   *
   * @param {string} command
   * @param {string[]} args
   */
  const show = (command, args) => runner(command, args, { cwd: dir });
  return { call, failure, must, show };
}

/** @typedef {ReturnType<typeof commandsIn>} Commands */
