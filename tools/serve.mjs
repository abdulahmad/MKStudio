/**
 * Serves the built MKStudio and your local roms/ folder:
 *   pnpm iv:build && pnpm start      → http://localhost:4173/MKStudio/
 * PORT and MKSTUDIO_ROMS (another roms folder) can be set in the environment.
 */
import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { dirname, extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { romsMiddleware } from './roms-api.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const dist = resolve(here, '../packages/image-viewer/dist');
const roms = resolve(process.env.MKSTUDIO_ROMS ?? join(here, '../roms'));
const port = Number(process.env.PORT ?? 4173);
const TYPES = {
    '.html': 'text/html; charset=utf-8',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.wasm': 'application/wasm',
    '.json': 'application/json',
    '.svg': 'image/svg+xml',
    '.png': 'image/png',
    '.map': 'application/json',
};
if (!existsSync(join(dist, 'index.html'))) {
    console.error('Build first: pnpm iv:build');
    process.exit(1);
}
const api = romsMiddleware(roms);
const server = createServer((req, res) => {
    api(req, res, () => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        if (url.pathname === '/') {
            res.writeHead(302, { Location: '/MKStudio/' });
            res.end();
            return;
        }
        let p = decodeURIComponent(url.pathname.replace(/^\/MKStudio/, ''));
        if (p === '' || p.endsWith('/')) p += 'index.html';
        const full = resolve(dist, `.${p}`);
        if (
            !full.startsWith(dist + sep) ||
            !existsSync(full) ||
            !statSync(full).isFile()
        ) {
            res.statusCode = 404;
            res.end('not found');
            return;
        }
        res.setHeader(
            'Content-Type',
            TYPES[extname(full)] ?? 'application/octet-stream',
        );
        createReadStream(full).pipe(res);
    });
});
server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') {
        console.error(
            `Port ${port} is already in use: MKStudio (or something else) is already running there.\n` +
                `Open http://localhost:${port}/MKStudio/ or stop the other server, or pick another port: set PORT=4174`,
        );
        process.exit(1);
    }
    throw e;
});
server.listen(port, () => {
    console.log(
        `MKStudio: http://localhost:${port}/MKStudio/  (roms: ${roms})`,
    );
});
