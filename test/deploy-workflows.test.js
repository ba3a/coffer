import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

import { parse } from 'yaml';

import { normalizeConfig } from '../src/config.js';
import { WRANGLER_VERSION } from '../src/deploy/cloudflare-pages.js';
import { STRATEGIES } from '../src/deploy/registry.js';
import { REFRESH_CRON, workflowFiles, writeWorkflows } from '../src/deploy/workflows.js';

const DEPLOY = '.github/workflows/deploy.yml';
const REFRESH = '.github/workflows/refresh.yml';

/** @param {...(Record<string, unknown> | undefined)} blocks One site per `deploy` block. */
function sitesWith(...blocks) {
  const sites = blocks.map((deploy, index) => ({
    id: ['blog', 'notes', 'shop'][index],
    baseUrl: `https://site${index}.example.net`,
    title: 'Site',
    blogs: [{ id: 'posts', dir: `content/${index}` }],
    ...(deploy ? { deploy } : {}),
  }));
  return normalizeConfig({ sites }, { file: resolve('coffer.yaml') }).sites;
}

const PAGES = { strategy: 'cloudflare-pages', project: 'secret-garden-project' };

/** @param {ReturnType<typeof sitesWith>} sites */
function generate(sites) {
  const files = workflowFiles(sites, STRATEGIES);
  const text = Object.fromEntries(files.map((file) => [file.path, file.content]));
  return { files, text, deploy: parse(text[DEPLOY] ?? ''), refresh: parse(text[REFRESH] ?? '') };
}

/** @param {{ steps: { run?: string }[] }} job */
const commands = (job) => job.steps.flatMap((step) => (step.run ? [step.run] : []));

test('sites without a deploy block get no workflow', () => {
  assert.deepEqual(workflowFiles(sitesWith(undefined), STRATEGIES), []);
});

test('deploy.yml has the triggers, one deployment at a time and the build steps', () => {
  const { files, deploy } = generate(sitesWith(PAGES));
  assert.deepEqual(files.map((file) => file.path), [DEPLOY, REFRESH]);
  assert.deepEqual(Object.keys(deploy.on).sort(), ['push', 'workflow_call', 'workflow_dispatch']);
  assert.deepEqual(deploy.on.push, { branches: ['main'] });
  assert.equal(typeof deploy.concurrency.group, 'string');
  assert.equal(deploy.concurrency['cancel-in-progress'], false);
  assert.deepEqual(deploy.permissions, { contents: 'read' });
  const { steps } = deploy.jobs.deploy;
  assert.match(steps[0].uses, /^actions\/checkout@/);
  // The tip of the branch: a deployment that waited its turn must not bring back an older revision.
  assert.equal(steps[0].with.ref, 'main');
  assert.match(steps[1].uses, /^actions\/setup-node@/);
  assert.equal(steps[1].with['node-version-file'], '.nvmrc');
  assert.deepEqual(commands(deploy.jobs.deploy), ['npm ci', 'npm run build', 'npx --no-install coffer deploy --site blog']);
  assert.deepEqual(steps.at(-1).env, {
    CLOUDFLARE_API_TOKEN: '${{ secrets.CLOUDFLARE_API_TOKEN }}',
    CLOUDFLARE_ACCOUNT_ID: '${{ secrets.CLOUDFLARE_ACCOUNT_ID }}',
  });
});

test('the branch and the names of the variables come from the settings', () => {
  const { deploy, refresh } = generate(sitesWith({ ...PAGES, branch: 'release/live', apiTokenEnv: 'PAGES_TOKEN', accountIdEnv: 'PAGES_ACCOUNT' }));
  assert.deepEqual(deploy.on.push.branches, ['release/live']);
  assert.equal(deploy.jobs.deploy.steps[0].with.ref, 'release/live');
  assert.equal(refresh.jobs.check.steps[0].with.ref, 'release/live');
  assert.deepEqual(deploy.jobs.deploy.steps.at(-1).env, {
    PAGES_TOKEN: '${{ secrets.PAGES_TOKEN }}',
    PAGES_ACCOUNT: '${{ secrets.PAGES_ACCOUNT }}',
  });
});

test('refresh.yml checks without secrets and calls deploy.yml only on yes', () => {
  const { text, refresh } = generate(sitesWith(PAGES));
  assert.deepEqual(Object.keys(refresh.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(refresh.on.schedule, [{ cron: REFRESH_CRON }]);
  assert.match(REFRESH_CRON, /^\d+ \* \* \* \*$/, 'once an hour');

  const { check, deploy } = refresh.jobs;
  assert.doesNotMatch(JSON.stringify(check), /secrets|CLOUDFLARE/);
  assert.equal(refresh.env, undefined);
  assert.equal(commands(check)[0], 'npm ci');
  assert.match(commands(check)[1], /npx --no-install coffer rebuild-needed --site blog/);
  const decide = check.steps.at(-1);
  assert.equal(decide.shell, 'bash');
  assert.equal(decide['continue-on-error'], undefined);
  assert.equal(check.outputs.needed, `\${{ steps.${decide.id}.outputs.needed }}`);

  assert.equal(deploy.needs, 'check');
  assert.equal(deploy.if, "needs.check.outputs.needed == 'yes'");
  assert.equal(deploy.uses, './.github/workflows/deploy.yml');
  assert.equal(deploy.secrets, 'inherit');
  assert.equal(text[REFRESH]?.match(/secrets/g)?.length, 1);
});

test('the workflow text names no project, tool version or host tool', () => {
  const { text } = generate(sitesWith(PAGES));
  for (const content of Object.values(text)) {
    assert.ok(!content.includes(PAGES.project));
    assert.ok(!content.includes(WRANGLER_VERSION));
    assert.doesNotMatch(content, /wrangler/i);
  }
});

test('one pair of workflows covers every site with a deploy block', () => {
  const { deploy, refresh } = generate(sitesWith(PAGES, undefined, { ...PAGES, project: 'other-project' }));
  assert.deepEqual(commands(deploy.jobs.deploy).slice(2), [
    'npx --no-install coffer deploy --site blog',
    'npx --no-install coffer deploy --site shop',
  ]);
  const script = commands(refresh.jobs.check)[1];
  assert.match(script, /rebuild-needed --site blog\b/);
  assert.match(script, /rebuild-needed --site shop\b/);
  assert.doesNotMatch(script, /--site notes/);
});

test('sites that name different branches are refused', () => {
  assert.throws(() => workflowFiles(sitesWith(PAGES, { ...PAGES, branch: 'live' }), STRATEGIES), /same branch.*blog: main.*notes: live/);
});

const hasBash = spawnSync('bash', ['-c', 'exit 0']).status === 0;

/**
 * Runs the decision script with a shell function in the place of npx. The script
 * arrives on standard input and writes relative paths, so any bash will do.
 *
 * @param {string} script
 * @param {string} npx Body of the function.
 */
function decide(script, npx) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-refresh-'));
  try {
    const input = `GITHUB_OUTPUT=output\nnpx() {\necho "$*" >> calls\n${npx}\n}\n${script}`;
    const result = spawnSync('bash', ['--noprofile', '--norc', '-s'], { cwd: dir, input, encoding: 'utf8' });
    const read = (/** @type {string} */ name) => (existsSync(join(dir, name)) ? readFileSync(join(dir, name), 'utf8') : '');
    return { status: result.status, stdout: result.stdout, output: read('output'), calls: read('calls') };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

test('the refresh decision script', { skip: !hasBash && 'bash is not available' }, async (t) => {
  const script = commands(generate(sitesWith(PAGES)).refresh.jobs.check)[1];

  await t.test('answers yes when the first line is yes', () => {
    const result = decide(script, "printf 'yes\\n- scheduled-time-passed: due\\n'");
    assert.equal(result.status, 0);
    assert.equal(result.output, 'needed=yes\n');
    assert.equal(result.calls, '--no-install coffer rebuild-needed --site blog\n');
    assert.match(result.stdout, /scheduled-time-passed/);
  });

  await t.test('answers no when the first line is anything else', () => {
    for (const answer of ['no', 'yesterday', ' yes', 'no\\nyes', '']) {
      const result = decide(script, `printf '${answer}\\n'`);
      assert.equal(result.status, 0, answer);
      assert.equal(result.output, 'needed=no\n', answer);
    }
  });

  await t.test('fails with a failing command, whatever it printed', () => {
    const result = decide(script, "printf 'yes\\n'\nreturn 1");
    assert.notEqual(result.status, 0);
    assert.equal(result.output, '');
  });

  await t.test('with several sites, one yes is enough and one failure fails', () => {
    const both = commands(generate(sitesWith(PAGES, PAGES)).refresh.jobs.check)[1];
    assert.equal(decide(both, 'case "$*" in *notes) echo yes ;; *) echo no ;; esac').output, 'needed=yes\n');
    assert.equal(decide(both, 'echo no').output, 'needed=no\n');
    const failed = decide(both, 'case "$*" in *notes) return 1 ;; *) echo yes ;; esac');
    assert.notEqual(failed.status, 0);
    assert.equal(failed.output, '');
  });
});

/** @param {(dir: string) => void} body */
function inFolder(body) {
  const dir = mkdtempSync(join(tmpdir(), 'coffer-workflows-'));
  try {
    body(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/** @param {string} dir @param {string} path */
const read = (dir, path) => readFileSync(join(dir, path), 'utf8');

/** @param {ReturnType<typeof writeWorkflows>} results */
const statuses = (results) => results.map((result) => result.status);

test('missing files are written with a marker, and a second write changes nothing', () => {
  inFolder((dir) => {
    const { files } = generate(sitesWith(PAGES));
    assert.deepEqual(statuses(writeWorkflows(dir, files)), ['created', 'created']);
    for (const { path, content } of files) {
      assert.equal(read(dir, path), content);
      assert.match(content.split('\n')[0], /^# .*sha256:[0-9a-f]{64}$/);
      assert.ok(!content.includes('\r'));
    }
    const past = new Date('2020-01-01T00:00:00Z');
    utimesSync(join(dir, DEPLOY), past, past);
    assert.deepEqual(statuses(writeWorkflows(dir, files)), ['unchanged', 'unchanged']);
    assert.equal(statSync(join(dir, DEPLOY)).mtime.getTime(), past.getTime());
  });
});

test('an unchanged generated file is updated, also with CR LF line endings', () => {
  for (const ending of ['\n', '\r\n']) {
    inFolder((dir) => {
      writeWorkflows(dir, generate(sitesWith(PAGES)).files);
      writeFileSync(join(dir, DEPLOY), read(dir, DEPLOY).replaceAll('\n', ending));
      const next = generate(sitesWith({ ...PAGES, branch: 'live' })).files;
      assert.deepEqual(statuses(writeWorkflows(dir, next)), ['updated', 'updated']);
      assert.equal(read(dir, DEPLOY), next[0].content);
      assert.deepEqual(readdirSync(join(dir, '.github', 'workflows')).sort(), ['deploy.yml', 'refresh.yml']);
    });
  }
});

test('a generated file that only differs in line endings is left alone', () => {
  inFolder((dir) => {
    const { files } = generate(sitesWith(PAGES));
    writeWorkflows(dir, files);
    const windows = read(dir, DEPLOY).replaceAll('\n', '\r\n');
    writeFileSync(join(dir, DEPLOY), windows);
    assert.deepEqual(statuses(writeWorkflows(dir, files)), ['unchanged', 'unchanged']);
    assert.equal(read(dir, DEPLOY), windows);
  });
});

test('a file that the user changed or wrote is left alone and reported', () => {
  inFolder((dir) => {
    writeWorkflows(dir, generate(sitesWith(PAGES)).files);
    const edited = `${read(dir, DEPLOY)}# mine\n`;
    writeFileSync(join(dir, DEPLOY), edited);
    writeFileSync(join(dir, REFRESH), 'name: My own\n');
    const results = writeWorkflows(dir, generate(sitesWith({ ...PAGES, branch: 'live' })).files);
    assert.deepEqual(results.map(({ path, status }) => [path, status]), [[DEPLOY, 'kept'], [REFRESH, 'kept']]);
    assert.ok(results.every((result) => result.reason));
    assert.equal(read(dir, DEPLOY), edited);
    assert.equal(read(dir, REFRESH), 'name: My own\n');
  });
});

test('a file where a folder is needed is reported and left alone', () => {
  for (const blocker of ['.github', '.github/workflows']) {
    inFolder((dir) => {
      mkdirSync(join(dir, blocker, '..'), { recursive: true });
      writeFileSync(join(dir, blocker), 'mine\n');
      const results = writeWorkflows(dir, generate(sitesWith(PAGES)).files);
      assert.deepEqual(statuses(results), ['kept', 'kept']);
      assert.ok(results.every((result) => result.reason === `${blocker} is not a folder`));
      assert.equal(read(dir, blocker), 'mine\n');
    });
  }
});

test('nothing is written through a symbolic link or junction', () => {
  inFolder((dir) => {
    const elsewhere = join(dir, 'elsewhere');
    const site = join(dir, 'site');
    mkdirSync(elsewhere);
    mkdirSync(site);
    // A junction needs no privilege on Windows; elsewhere the type is ignored.
    symlinkSync(elsewhere, join(site, '.github'), 'junction');
    assert.deepEqual(statuses(writeWorkflows(site, generate(sitesWith(PAGES)).files)), ['kept', 'kept']);
    assert.deepEqual(readdirSync(elsewhere), []);
  });
});
