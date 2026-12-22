/**
 * The commands of the core. No plugin may take one of these names.
 */
export const CORE_COMMANDS = Object.freeze(/** @type {const} */ ([
  'init',
  'write',
  'build',
  'serve',
  'dev',
  'check',
  'deploy',
  'media',
  'hooks',
  'rebuild-needed',
  'config',
  'help',
  '--help',
  '-h',
  '--version',
  '-v',
]));

/** @typedef {typeof CORE_COMMANDS[number]} CoreCommand */
