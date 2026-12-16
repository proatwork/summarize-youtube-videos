// Paths shared by install-host.js and uninstall-host.js.
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { NATIVE_HOST_NAME } from '../extension/lib/constants.js';

export { NATIVE_HOST_NAME };

export const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const HOST_SCRIPT = join(PROJECT_ROOT, 'native-host', 'host.js');
export const LAUNCHER_NAME = 'run-host.sh';

const DEFAULT_MANIFEST_DIR = join(homedir(), 'Library', 'Application Support', 'Google', 'Chrome', 'NativeMessagingHosts');
const DEFAULT_LAUNCHER_DIR = join(PROJECT_ROOT, 'native-host');

// NATIVE_HOST_DIR / NATIVE_HOST_LAUNCHER_DIR let tests avoid the real Chrome directory and launcher.
export function manifestPath(env = process.env) {
  return resolve(env.NATIVE_HOST_DIR || DEFAULT_MANIFEST_DIR, `${NATIVE_HOST_NAME}.json`);
}

export function launcherPath(env = process.env) {
  return resolve(env.NATIVE_HOST_LAUNCHER_DIR || DEFAULT_LAUNCHER_DIR, LAUNCHER_NAME);
}
