/**
 * One command from a fresh clone: `npm run go`.
 *
 * MKStudio is a pnpm workspace (npm cannot install it: its dependencies use
 * pnpm's `catalog:`). This runs the pinned pnpm through npx, so pnpm need
 * not be installed: it installs dependencies when they are missing or older
 * than the lock file, builds the viewer, then starts the local server
 * (http://localhost:4173). Extra arguments: `--install` forces the install,
 * `--no-build` skips the build.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
const pnpm = (pkg.packageManager ?? 'pnpm@10').split('+')[0];

function run(cmd, cmdArgs) {
    console.log(`\n> ${cmd} ${cmdArgs.join(' ')}`);
    const r = spawnSync(cmd, cmdArgs, {
        cwd: root,
        stdio: 'inherit',
        // npx is a .cmd file on Windows.
        shell: process.platform === 'win32',
    });
    if (r.status !== 0) {
        console.error(`\nFailed: ${cmd} ${cmdArgs.join(' ')}`);
        process.exit(r.status ?? 1);
    }
}

const pn = (...a) => run('npx', ['--yes', pnpm, ...a]);

const marker = join(root, 'node_modules', '.modules.yaml');
const lock = join(root, 'pnpm-lock.yaml');
const stale =
    !existsSync(marker) ||
    (existsSync(lock) && statSync(lock).mtimeMs > statSync(marker).mtimeMs);
if (args.includes('--install') || stale) pn('install');
if (!args.includes('--no-build')) pn('iv:build');
run('node', ['tools/serve.mjs']);
