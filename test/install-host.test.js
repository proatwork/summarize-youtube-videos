import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from 'node:fs';
import { tmpdir, userInfo } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const INSTALL = fileURLToPath(new URL('../scripts/install-host.js', import.meta.url));
const UNINSTALL = fileURLToPath(new URL('../scripts/uninstall-host.js', import.meta.url));
const HOST = fileURLToPath(new URL('../native-host/host.js', import.meta.url));
const FAKE_CLAUDE = fileURLToPath(new URL('./fixtures/fake-claude', import.meta.url));
const HOST_NAME = 'com.proatwork.transcript_summary';
const VALID_ID = 'abcdefghijklmnopabcdefghijklmnop';

// Both dirs point at temp locations so the real Chrome dir and real launcher are never touched.
function setup(t) {
  const root = mkdtempSync(join(tmpdir(), 'install-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const env = {
    ...process.env,
    NATIVE_HOST_DIR: join(root, 'NativeMessagingHosts'),
    NATIVE_HOST_LAUNCHER_DIR: join(root, 'launcher'),
    CLAUDE_BIN: FAKE_CLAUDE,
  };
  return {
    env,
    manifestFile: join(env.NATIVE_HOST_DIR, `${HOST_NAME}.json`),
    launcherFile: join(env.NATIVE_HOST_LAUNCHER_DIR, 'run-host.sh'),
  };
}

const run = (script, args, env) => spawnSync(process.execPath, [script, ...args], { env, encoding: 'utf8' });

test('a valid ID writes the manifest and an executable launcher', (t) => {
  const { env, manifestFile, launcherFile } = setup(t);
  const res = run(INSTALL, [VALID_ID], env);
  assert.equal(res.status, 0, res.stderr);

  const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
  assert.deepEqual(manifest, {
    name: HOST_NAME,
    description: manifest.description,
    path: launcherFile,
    type: 'stdio',
    allowed_origins: [`chrome-extension://${VALID_ID}/`],
  });
  assert.equal(typeof manifest.description, 'string');

  assert.equal(statSync(launcherFile).mode & 0o777, 0o755);
  const launcher = readFileSync(launcherFile, 'utf8');
  assert.match(launcher, /^#!\/bin\/sh\n/);
  assert.ok(launcher.includes(`CLAUDE_BIN='${FAKE_CLAUDE}'`));
  assert.ok(launcher.includes(`exec '${process.execPath}' '${HOST}' "$@"`));
  assert.match(res.stdout, /Wrote manifest/);
  assert.ok(res.stdout.includes(manifestFile));
});

test('the generated launcher actually starts the host', (t) => {
  const { env, launcherFile } = setup(t);
  assert.equal(run(INSTALL, [VALID_ID], env).status, 0);
  // Empty stdin = immediate disconnect: the host should exit 0 without output.
  const res = spawnSync(launcherFile, [`chrome-extension://${VALID_ID}/`], { input: '', env: { PATH: '/usr/bin:/bin' } });
  assert.equal(res.status, 0, String(res.stderr));
  assert.equal(res.stdout.length, 0);
});

test('the launcher sets USER when the environment lacks it', (t) => {
  const { env, launcherFile } = setup(t);
  assert.equal(run(INSTALL, [VALID_ID], env).status, 0);
  // Replace the exec line with one that prints USER, so the check does not depend on host.js.
  const launcher = readFileSync(launcherFile, 'utf8').replace(/^exec .*$/m, 'echo "$USER"');
  const res = spawnSync('/bin/sh', ['-c', launcher], { env: { PATH: '/usr/bin:/bin' } });
  assert.equal(res.status, 0, String(res.stderr));
  assert.equal(String(res.stdout).trim(), userInfo().username);
});

for (const [name, args] of Object.entries({
  'no ID': [],
  'too short': ['abcdefghijklmnop'],
  'letters outside a-p': ['abcdefghijklmnopabcdefghijklmnoz'],
  uppercase: [VALID_ID.toUpperCase()],
})) {
  test(`an invalid ID (${name}) exits non-zero and writes nothing`, (t) => {
    const { env, manifestFile, launcherFile } = setup(t);
    const res = run(INSTALL, args, env);
    assert.notEqual(res.status, 0);
    assert.match(res.stderr, /extension ID/);
    assert.equal(existsSync(manifestFile), false);
    assert.equal(existsSync(launcherFile), false);
  });
}

test('a missing claude on PATH exits non-zero with a clear message', (t) => {
  const { env, manifestFile } = setup(t);
  delete env.CLAUDE_BIN;
  env.PATH = '/nonexistent';
  const res = run(INSTALL, [VALID_ID], env);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /could not find the claude CLI/);
  assert.equal(existsSync(manifestFile), false);
});

test('a CLAUDE_BIN that is not an executable file exits non-zero', (t) => {
  const { env, manifestFile } = setup(t);
  env.CLAUDE_BIN = join(env.NATIVE_HOST_DIR, 'no-such-claude');
  const res = run(INSTALL, [VALID_ID], env);
  assert.notEqual(res.status, 0);
  assert.match(res.stderr, /CLAUDE_BIN is not an executable file/);
  assert.equal(existsSync(manifestFile), false);
});

test('uninstall removes the manifest and launcher, and is fine when they are absent', (t) => {
  const { env, manifestFile, launcherFile } = setup(t);
  assert.equal(run(INSTALL, [VALID_ID], env).status, 0);

  const first = run(UNINSTALL, [], env);
  assert.equal(first.status, 0, first.stderr);
  assert.equal(existsSync(manifestFile), false);
  assert.equal(existsSync(launcherFile), false);

  const second = run(UNINSTALL, [], env);
  assert.equal(second.status, 0, second.stderr);
});
