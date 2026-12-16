// Usage: npm run uninstall-host
// Removes the native messaging host manifest and the generated launcher. Missing files are fine.
import { rm } from 'node:fs/promises';

import { launcherPath, manifestPath } from './host-paths.js';

async function main() {
  for (const file of [manifestPath(), launcherPath()]) {
    await rm(file, { force: true });
    process.stdout.write(`Removed (if present): ${file}\n`);
  }
}

main().catch((err) => {
  process.stderr.write(`uninstall-host: ${err.message}\n`);
  process.exit(1);
});
