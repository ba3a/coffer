// The interface of a deployment strategy. This module holds types only.

/**
 * The `deploy` block of a site: the name of its strategy beside the settings of
 * that strategy, with the defaults applied.
 *
 * @typedef {Record<string, unknown> & { strategy: string }} DeployConfig
 */

/**
 * @typedef {object} SettingProblem
 * @property {string} key Key below `deploy`, such as `project`.
 * @property {string} message
 */

/**
 * @typedef {object} SettingsResult
 * @property {SettingProblem[]} problems Every problem of the settings.
 * @property {Record<string, unknown>} value The settings with the defaults applied; used only when there is no problem.
 */

/**
 * A setting that `coffer deploy setup` asks for.
 *
 * @typedef {object} SettingQuestion
 * @property {string} key Key below `deploy`.
 * @property {string} question What to ask, without punctuation at the end.
 * @property {string} [default] What `validate` applies without the key.
 */

/**
 * A tool or an environment variable that a strategy needs.
 *
 * @typedef {object} Requirement
 * @property {'tool' | 'env'} kind
 * @property {string} name Name of the program or of the variable.
 * @property {string} help How to get it.
 */

/**
 * @typedef {import('../run-command.js').RunOptions} CommandOptions
 *   `input` is the way to hand over a secret without an argument or a file.
 */

/** @typedef {(command: string, args: string[], options: CommandOptions) => Promise<import('../run-command.js').RunResult>} CommandRunner */

/**
 * What a strategy works with. Tests replace the runner, so they need no network
 * or account.
 *
 * @typedef {object} DeployContext
 * @property {DeployConfig} settings The `deploy` block of the site.
 * @property {Record<string, string | undefined>} env The environment that credentials are read from.
 * @property {CommandRunner} runner Runs external commands.
 */

/**
 * What the setup of a strategy works with, once coffer.yaml and the GitHub
 * repository are ready. The strategy shows each change and makes it only after a yes.
 *
 * @typedef {DeployContext & {
 *   dir: string,
 *   io: import('../cli.js').Io,
 *   prompt: import('./prompt.js').Prompt,
 *   replaceSecrets: boolean,
 *   writeWorkflows: () => Promise<void>,
 * }} SetupContext
 *   `dir` is the folder of the site. `replaceSecrets` asks for new values of
 *   secrets that are stored. `writeWorkflows` writes the CI workflows of the
 *   sites, after a yes.
 */

/**
 * What the CI steps of a site are made from.
 *
 * @typedef {object} WorkflowContext
 * @property {string} site Id of the site.
 * @property {DeployConfig} settings The `deploy` block of the site.
 */

/**
 * One way to deploy a site.
 *
 * @typedef {object} DeployStrategy
 * @property {string} name The value of `deploy.strategy`.
 * @property {number} maxFileBytes The largest file in bytes that the host takes; the default of the site setting `maxMediaFileBytes`.
 * @property {SettingQuestion[]} settings What `coffer deploy setup` asks for, in order.
 * @property {(settings: Record<string, unknown>) => SettingsResult} validate Checks the block without its `strategy` key.
 * @property {(settings?: Record<string, unknown>) => Requirement[]} requirements Without settings, the defaults apply.
 * @property {(context: SetupContext) => Promise<void>} [setup] Creates the target, stores the CI secrets and writes the workflows. Safe to run again; throws an Error with a message, free of secrets, when it cannot or gets no yes.
 * @property {(siteDir: string) => Promise<void>} prepare Changes a copy of the built site for the host. Runs no command.
 * @property {(siteDir: string, context: DeployContext) => Promise<string>} deploy Uploads and returns the address; throws an Error with a message, free of secrets, when it cannot.
 * @property {(context: WorkflowContext) => Record<string, unknown>[]} [workflow] The CI steps that are specific to the host. They follow the build.
 */

/**
 * Strategies by name.
 *
 * @typedef {Readonly<Record<string, DeployStrategy>>} StrategyRegistry
 */

export {};
