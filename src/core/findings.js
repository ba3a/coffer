/**
 * The findings of rendered texts, as build warnings and report entries.
 */

/**
 * The reporters of one site.
 *
 * @param {{ siteId: string, warnings: string[], report: Pick<import('../report.js').Report, 'addHeadingChange'> }} options `warnings`: the build warnings, which the reporters add to.
 */
export function createFindings({ siteId, warnings, report }) {
  /**
   * Adds the features the providers of a text's videos lack to the build
   * warnings, as `{file}:{line}:{column}: {message}`.
   *
   * @param {string} shown How findings name the text's file.
   * @param {{ videoWarnings: readonly import('../video/types.js').VideoWarning[] }} rendered
   */
  const reportVideoWarnings = (shown, rendered) => {
    for (const warning of rendered.videoWarnings) warnings.push(`${shown}:${warning.line}:${warning.column}: ${warning.message}`);
  };

  /**
   * Adds the unpaired quotes that typography kept as typed to the build
   * warnings, as `{file}:{line}: {message}`, and lists the headings whose
   * case it changed in the report.
   *
   * @param {string} shown How findings name the text's file.
   * @param {{ typographyWarnings: readonly import('../typography/rehype.js').TypographyWarning[], typographyHeadingChanges?: readonly import('../typography/rehype.js').HeadingChange[] }} rendered
   * @param {string | null} [field] The field of the file that holds the text, such as `work[0].summary`. A warning
   *   then names it as `{file}: {field}: {message}`, because a line of one text means nothing in the file.
   */
  const reportTypographyWarnings = (shown, rendered, field = null) => {
    for (const change of rendered.typographyHeadingChanges ?? []) {
      report.addHeadingChange({ site: siteId, file: shown, line: change.line, before: change.before, after: change.after });
    }
    for (const warning of rendered.typographyWarnings) {
      if (field !== null) warnings.push(`${shown}: ${field}: ${warning.message}`);
      else warnings.push(`${shown}${warning.line === undefined ? '' : `:${warning.line}`}: ${warning.message}`);
    }
  };

  return { reportVideoWarnings, reportTypographyWarnings };
}
