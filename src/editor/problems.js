/**
 * The problems of one document: the errors and warnings of the last dev build
 * whose file is the open document. Other files never appear.
 */

/**
 * @typedef {object} Problem
 * @property {'error' | 'warning' | 'heading'} kind `heading` is a heading whose case typography changed.
 * @property {string} message
 * @property {number} [line] 1-based line in the file.
 * @property {number} [column] 1-based column; only with `line`.
 */

/**
 * Splits a build warning written as `{file}:{line}:{column}: {message}`,
 * `{file}:{line}: {message}` or `{file}: {message}`.
 *
 * @param {string} text
 * @returns {{ file: string, line?: number, column?: number, message: string } | undefined}
 */
export function parseLocated(text) {
  const match = /^(.+?):(?:(\d+):(?:(\d+):)?)? (.*)$/s.exec(text);
  if (match === null) return undefined;
  const result = { file: match[1], message: match[4] };
  if (match[2] === undefined) return result;
  return {
    ...result,
    line: Number(match[2]),
    ...(match[3] === undefined ? {} : { column: Number(match[3]) }),
  };
}

/**
 * @param {import('../report.js').ReportData | null | undefined} report The last dev build's report, kept in memory.
 * @param {string} file Path of the open file, relative to the configuration file, with forward slashes.
 * @param {string} [siteId] Findings of another site are left out.
 * @returns {Problem[]} Ordered by line; findings without a line come first.
 */
export function problemsOfFile(report, file, siteId) {
  if (report === null || report === undefined) return [];
  /** @type {Problem[]} */
  const found = [];
  /**
   * @param {'error' | 'warning'} kind
   * @param {readonly import('../report.js').ReportIssue[]} issues
   */
  const add = (kind, issues) => {
    for (const issue of issues) {
      if (siteId !== undefined && issue.site !== undefined && issue.site !== siteId) continue;
      /** @type {{ file?: string, line?: number, column?: number, message: string }} */
      let at = issue;
      if (issue.file === undefined) {
        // Warnings of the build are text: the location is in front of the message.
        const parsed = parseLocated(issue.message);
        if (parsed === undefined) continue;
        at = parsed;
      }
      if (at.file !== file) continue;
      found.push({
        kind,
        message: at.message,
        ...(at.line === undefined ? {} : { line: at.line }),
        ...(at.line === undefined || at.column === undefined ? {} : { column: at.column }),
      });
    }
  };
  add('error', report.errors);
  add('warning', report.warnings);
  for (const change of report.headingChanges) {
    if (change.file !== file) continue;
    if (siteId !== undefined && change.site !== undefined && change.site !== siteId) continue;
    found.push({
      kind: 'heading',
      message: `Typography changed the heading ${JSON.stringify(change.before)} to ${JSON.stringify(change.after)}`,
      ...(change.line === undefined ? {} : { line: change.line }),
    });
  }
  return found
    .map((problem, index) => ({ problem, index }))
    .sort((a, b) => (a.problem.line ?? 0) - (b.problem.line ?? 0) || a.index - b.index)
    .map(({ problem }) => problem);
}
