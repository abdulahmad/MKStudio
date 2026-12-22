/**
 * The local roms/ folder, served to MKStudio.
 *
 * roms/ holds one folder per game (mk1, mk2, mk3, umk3, wavenet, mkt-n64,
 * mkt-pc, mkt-ps1, or any other name). Each can hold ROM chips, combined ROM
 * files, disc files and source folders, or links to them. Nothing in roms/ is
 * committed: it is git-ignored. This only runs on your own computer, under the
 * dev server or `pnpm start`.
 *
 *   GET /api/roms                       → { games: [{ id, label, files: [{ path, size }] }] }
 *   GET /api/roms/file?game=ID&path=P   → the file's bytes
 */
import { createReadStream, existsSync, readdirSync, statSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';

export const GAME_LABELS = {
    mk1: 'Mortal Kombat (arcade)',
    mk2: 'Mortal Kombat II (arcade)',
    mk3: 'Mortal Kombat 3 (arcade)',
    umk3: 'Ultimate Mortal Kombat 3 (arcade)',
    umk3plus: 'UMK3 Plus (arcade hack)',
    wavenet: 'UMK3 WaveNet (arcade)',
    'mkt-n64': 'MK Trilogy (N64)',
    'mkt-pc': 'MK Trilogy (PC)',
    'mkt-ps1': 'MK Trilogy (PS1)',
    'mkt-win-gog': 'MK Trilogy (Windows, GOG)',
    'mk1-dos': 'Mortal Kombat (DOS)',
    'mk2-dos': 'Mortal Kombat II (DOS)',
    'mk3-dos': 'Mortal Kombat 3 (DOS)',
    'mk3-pc': 'Mortal Kombat 3 (PC disc)',
    'mk3-ps1': 'Mortal Kombat 3 (PS1 disc)',
    'umk3-saturn': 'Ultimate MK3 (Saturn disc)',
    // Other Midway games whose art (IMG/BDB/LOD) MKStudio also reads.
    narc: 'NARC (art source)',
    smashtv: 'Smash TV (art source)',
    trog: 'Trog (art source)',
    'total-carnage': 'Total Carnage (art source)',
    'nba-jam': 'NBA Jam (art source)',
    'nba-jam-te': 'NBA Jam Tournament Edition (art source)',
    'nba-hangtime': 'NBA Hangtime (art source)',
    'revolution-x': 'Revolution X (art source)',
    'wwf-wrestlemania': 'WWF WrestleMania (art source)',
    'open-ice': 'NHL Open Ice (art source)',
};
const ORDER = Object.keys(GAME_LABELS);

/** Lists files under dir (following links), paths relative to dir with '/'. */
function walk(dir, rel = '', out = [], depth = 0) {
    if (depth > 12) return out;
    let names;
    try {
        names = readdirSync(dir);
    } catch {
        return out;
    }
    for (const name of names) {
        if (name.startsWith('.')) continue;
        const full = join(dir, name);
        let st;
        try {
            st = statSync(full); // follows symlinks and junctions
        } catch {
            continue;
        }
        const path = rel ? `${rel}/${name}` : name;
        if (st.isDirectory()) walk(full, path, out, depth + 1);
        else if (st.isFile()) out.push({ path, size: st.size });
    }
    return out;
}

export function listGames(romsDir) {
    if (!existsSync(romsDir)) return [];
    const games = [];
    for (const id of readdirSync(romsDir)) {
        const dir = join(romsDir, id);
        try {
            if (id.startsWith('.') || !statSync(dir).isDirectory()) continue;
        } catch {
            continue;
        }
        const files = walk(dir);
        if (files.length === 0) continue;
        games.push({ id, label: GAME_LABELS[id] ?? id, files });
    }
    const rank = (id) => {
        const i = ORDER.indexOf(id);
        return i < 0 ? ORDER.length : i;
    };
    games.sort((a, b) => rank(a.id) - rank(b.id) || a.id.localeCompare(b.id));
    return games;
}

/** Connect/Express-style middleware: (req, res, next). */
export function romsMiddleware(romsDir) {
    const root = resolve(romsDir);
    return (req, res, next) => {
        const url = new URL(req.url ?? '/', 'http://localhost');
        const path = url.pathname.replace(/^\/MKStudio/, '');
        if (path === '/api/roms') {
            res.setHeader('Content-Type', 'application/json');
            res.setHeader('Cache-Control', 'no-store');
            res.end(JSON.stringify({ games: listGames(root) }));
            return;
        }
        if (path === '/api/roms/file') {
            const game = url.searchParams.get('game') ?? '';
            const rel = url.searchParams.get('path') ?? '';
            const base = resolve(root, game);
            const full = resolve(base, rel);
            // Stay inside roms/<game>/ (links inside it are followed by the walk).
            if (
                !game ||
                game.includes('/') ||
                game.includes('\\') ||
                !base.startsWith(root + sep) ||
                !full.startsWith(base + sep)
            ) {
                res.statusCode = 400;
                res.end('bad path');
                return;
            }
            let st;
            try {
                st = statSync(full);
            } catch {
                st = undefined;
            }
            if (!st?.isFile()) {
                res.statusCode = 404;
                res.end('not found');
                return;
            }
            res.setHeader('Content-Type', 'application/octet-stream');
            res.setHeader('Accept-Ranges', 'bytes');
            const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? '');
            if (range) {
                const start = Number(range[1]);
                const end = Math.min(
                    range[2] ? Number(range[2]) : st.size - 1,
                    st.size - 1,
                );
                if (start > end) {
                    res.statusCode = 416;
                    res.setHeader('Content-Range', `bytes */${st.size}`);
                    res.end();
                    return;
                }
                res.statusCode = 206;
                res.setHeader(
                    'Content-Range',
                    `bytes ${start}-${end}/${st.size}`,
                );
                res.setHeader('Content-Length', String(end - start + 1));
                createReadStream(full, { start, end }).pipe(res);
                return;
            }
            res.setHeader('Content-Length', String(st.size));
            createReadStream(full).pipe(res);
            return;
        }
        next();
    };
}
