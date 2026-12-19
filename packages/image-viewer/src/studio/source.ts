/**
 * A source folder opened in the browser: the picked files, an index of them
 * by kind, and cached parses.
 */
import {
    assembleChipSet,
    type BdbFile,
    type BddFile,
    type Board,
    chipRole,
    detectBoard,
    type FolderEntry,
    type FolderIndex,
    type FoundName,
    type ImageLibrary,
    indexFolder,
    type LodFile,
    latin1,
    locateTables,
    parseBdb,
    parseBdd,
    parseLod,
    readImgLibrary,
} from '@mkstudio/formats';
import { BufferPtr } from '@mkstudio/formats/img/BufferPtr';
import { processPaletteInFormat } from '@mkstudio/formats/img/palettes';
import { supportedRoms } from '../plugins/arcade-roms/RomInfo';
import {
    decodeAsRaw,
    type Metadata,
    scanForSprites,
} from '../plugins/arcade-roms/roms';

export interface SourceFolder {
    name: string;
    index: FolderIndex;
    files: Map<string, File>;
    cache: Map<string, Promise<unknown>>;
}

function relPath(file: File): string {
    const p = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    // Drop the picked folder's own name so paths are relative to it.
    const slash = p.indexOf('/');
    return slash >= 0 ? p.slice(slash + 1) : p;
}

export function openSourceFolder(fileList: Iterable<File>): SourceFolder {
    const files = new Map<string, File>();
    let name = '';
    for (const f of fileList) {
        if (!name && f.webkitRelativePath)
            name = f.webkitRelativePath.split('/')[0];
        files.set(relPath(f), f);
    }
    return {
        name: name || 'Folder',
        index: indexFolder([...files.keys()]),
        files,
        cache: new Map(),
    };
}

function cached<T>(
    src: SourceFolder,
    key: string,
    make: () => Promise<T>,
): Promise<T> {
    let p = src.cache.get(key) as Promise<T> | undefined;
    if (!p) {
        p = make();
        src.cache.set(key, p);
    }
    return p;
}

export function readBytes(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<ArrayBuffer> {
    return cached(src, `bytes:${entry.path}`, async () => {
        const f = src.files.get(entry.path);
        if (!f) throw new Error(`missing file ${entry.path}`);
        return f.arrayBuffer();
    });
}

export function loadImg(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<ImageLibrary> {
    return cached(src, `img:${entry.path}`, async () =>
        readImgLibrary(await readBytes(src, entry), entry.path),
    );
}

export function loadLod(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<LodFile> {
    return cached(src, `lod:${entry.path}`, async () =>
        parseLod(await readBytes(src, entry)),
    );
}

export function loadBackground(
    src: SourceFolder,
    bdb: FolderEntry,
    bdd: FolderEntry,
): Promise<{ bdb: BdbFile; bdd: BddFile }> {
    return cached(src, `bg:${bdb.path}`, async () => ({
        bdb: parseBdb(await readBytes(src, bdb)),
        bdd: parseBdd(await readBytes(src, bdd)),
    }));
}

/** Folder part of a path, for grouping lists. */
export function dirOf(path: string): string {
    const i = path.lastIndexOf('/');
    return i >= 0 ? path.slice(0, i) : '';
}

export function fileName(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}

/** A ROM set found in the folder: Wolf unit chips, or combined MKLK-style files. */
export interface RomSetEntry {
    id: string;
    label: string;
    kind: Board | 'combined';
    files: string[];
    mk1?: boolean;
}

export interface LoadedRomSet {
    entry: RomSetEntry;
    program: Uint8Array;
    gfx: Uint8Array;
    sprites: Metadata[];
    /** Palette address in force for each sprite (the last one a header named). */
    paletteOf: (number | undefined)[];
    /** Names from the user's own image header tables, by sprite index. */
    names: (FoundName | undefined)[];
    /** List groups: one per table file where names are known, else runs of headers. */
    groups: RomGroup[];
    warnings: string[];
}

export interface RomGroup {
    label: string;
    from: number;
    to: number;
}

const ROM_CHUNK = 200;

function groupRomSprites(names: (FoundName | undefined)[]): RomGroup[] {
    const groups: RomGroup[] = [];
    let i = 0;
    while (i < names.length) {
        const file = names[i]?.file;
        let j = i + 1;
        while (
            j < names.length &&
            names[j]?.file === file &&
            (file || j - i < ROM_CHUNK)
        )
            j++;
        groups.push({
            label: file ?? `Unnamed headers ${i + 1}–${j}`,
            from: i,
            to: j,
        });
        i = j;
    }
    return groups;
}

/** Reads the folder's image header tables (TBL) and finds them in the program ROM. */
async function nameRomSprites(
    src: SourceFolder,
    program: Uint8Array,
    sprites: Metadata[],
    warnings: string[],
): Promise<(FoundName | undefined)[]> {
    const tables = src.index.byKind.table;
    if (tables.length === 0) return sprites.map(() => undefined);
    const texts = await Promise.all(
        tables.map(async (t) => ({
            file: t.path,
            text: latin1(new Uint8Array(await readBytes(src, t))),
        })),
    );
    const located = locateTables(program, texts);
    const names = sprites.map((s) => located.names.get(s.metaAddr));
    const named = names.filter(Boolean).length;
    warnings.push(
        `Names: ${located.tables.length} of ${tables.length} image header tables found in this program ROM; ${named} of ${sprites.length} images named`,
    );
    return names;
}

export function findRomSets(src: SourceFolder): RomSetEntry[] {
    const byDir = new Map<string, string[]>();
    for (const e of src.index.entries) {
        const d = dirOf(e.path);
        byDir.set(d, [...(byDir.get(d) ?? []), e.path]);
    }
    const out: RomSetEntry[] = [];
    for (const [dir, paths] of byDir) {
        const names = paths.map(fileName);
        const board = detectBoard(names);
        if (board) {
            const files = paths.filter((p) => chipRole(board, fileName(p)));
            const prog =
                files.find(
                    (p) => chipRole(board, fileName(p))?.kind === 'program',
                ) ?? dir;
            out.push({
                id: `${board}:${dir}`,
                label: `${dir || src.name} · ${board === 'wolf' ? 'Wolf unit' : 'T unit'} · ${fileName(prog)}`,
                kind: board,
                files,
            });
        }
        for (const info of supportedRoms) {
            const cpu = paths.find(
                (p) => fileName(p).toLowerCase() === info.cpuFile,
            );
            const gfx = paths.find(
                (p) => fileName(p).toLowerCase() === info.gfxFile,
            );
            if (cpu && gfx) {
                out.push({
                    id: `combined:${cpu}`,
                    label: info.name,
                    kind: 'combined',
                    files: [cpu, gfx],
                    mk1: info.mk1Mode,
                });
            }
        }
    }
    return out;
}

export function loadRomSet(
    src: SourceFolder,
    entry: RomSetEntry,
): Promise<LoadedRomSet> {
    return cached(src, `rom:${entry.id}`, async () => {
        const read = async (p: string) => {
            const f = src.index.entries.find((e) => e.path === p);
            if (!f) throw new Error(`missing ${p}`);
            return new Uint8Array(await readBytes(src, f));
        };
        let program: Uint8Array;
        let gfx: Uint8Array;
        const warnings: string[] = [];
        if (entry.kind !== 'combined') {
            const chips = await Promise.all(
                entry.files.map(async (p) => ({
                    name: fileName(p),
                    bytes: await read(p),
                })),
            );
            const set = assembleChipSet(entry.kind, chips);
            program = set.program;
            gfx = set.gfx;
            warnings.push(...set.warnings);
        } else {
            program = await read(entry.files[0]);
            gfx = await read(entry.files[1]);
        }
        // Header layout and graphics base: combined files say which; for chip
        // sets the T unit runs both MK1's (no control word) and MK2's layout,
        // so try each and keep the one where most headers draw something.
        const tries: { mk1: boolean; start: number }[] =
            entry.kind === 'combined'
                ? [{ mk1: !!entry.mk1, start: entry.mk1 ? 0x0200_0000 : 0 }]
                : entry.kind === 'tunit'
                  ? [
                        { mk1: false, start: 0 },
                        { mk1: false, start: 0x0200_0000 },
                        { mk1: true, start: 0 },
                        { mk1: true, start: 0x0200_0000 },
                    ]
                  : [{ mk1: false, start: 0 }];
        let found: Metadata[] = [];
        let best = -1;
        for (const t of tries) {
            const hits = scanForSprites(
                program,
                t.start,
                gfx.length * 8,
                t.mk1,
            );
            const drawn = hits.filter((h) =>
                decodeAsRaw(h, gfx)?.some((p) => p !== 0),
            ).length;
            if (drawn > best) {
                best = drawn;
                found = hits;
                if (tries.length > 1)
                    warnings.push(
                        `Header layout: ${t.mk1 ? 'MK1 (no control word)' : 'MK2/MK3'}, graphics at ${t.start ? '0x02000000' : '0'}`,
                    );
            }
        }
        if (warnings.length > 1) {
            // keep only the chosen layout's note
            const notes = warnings.filter((w) => w.startsWith('Header layout'));
            const rest = warnings.filter((w) => !w.startsWith('Header layout'));
            warnings.length = 0;
            warnings.push(...rest, ...notes.slice(-1));
        }
        const sprites: Metadata[] = [];
        const paletteOf: (number | undefined)[] = [];
        let last: number | undefined;
        for (const s of found) {
            if (s.paletteAddr) last = s.paletteAddr;
            // Like the classic viewer, drop hits that decode to nothing.
            const pixels = decodeAsRaw(s, gfx);
            if (!pixels || pixels.length === 0 || pixels.every((p) => p === 0))
                continue;
            sprites.push(s);
            paletteOf.push(last);
        }
        if (found.length !== sprites.length) {
            warnings.push(
                `${found.length - sprites.length} of ${found.length} scanned headers decode to empty images and are hidden`,
            );
        }
        const names = await nameRomSprites(src, program, sprites, warnings);
        const groups = groupRomSprites(names);
        return {
            entry,
            program,
            gfx,
            sprites,
            paletteOf,
            names,
            groups,
            warnings,
        };
    });
}

const paletteCache = new WeakMap<
    Uint8Array,
    Map<number, [number, number, number, number][]>
>();

export function romPalette(
    program: Uint8Array,
    addr: number | undefined,
): [number, number, number, number][] | undefined {
    if (addr === undefined) return undefined;
    let m = paletteCache.get(program);
    if (!m) {
        m = new Map();
        paletteCache.set(program, m);
    }
    let p = m.get(addr);
    if (!p) {
        try {
            const { rgb } = processPaletteInFormat(
                new BufferPtr(program, addr),
                '',
                'XRGB1555',
            );
            p = rgb.length > 0 && rgb.length <= 256 ? rgb : [];
        } catch {
            p = [];
        }
        m.set(addr, p);
    }
    return p.length ? p : undefined;
}

/** Decodes one scanned ROM sprite to RGBA, or undefined if it cannot be read. */
export function romSpriteImage(
    set: LoadedRomSet,
    index: number,
): ImageData | undefined {
    const meta = set.sprites[index];
    const pixels = decodeAsRaw(meta, set.gfx);
    if (!pixels || pixels.length === 0) return undefined;
    const pal = romPalette(set.program, set.paletteOf[index]);
    const rgba = new Uint8ClampedArray(meta.paddedWidth * meta.height * 4);
    for (let i = 0; i < pixels.length && i * 4 < rgba.length; i++) {
        const c = pixels[i];
        if (c === 0) continue;
        const e = pal?.[c];
        if (e) {
            rgba[i * 4] = e[0];
            rgba[i * 4 + 1] = e[1];
            rgba[i * 4 + 2] = e[2];
        } else {
            const v = (c * 4) & 0xff;
            rgba[i * 4] = v;
            rgba[i * 4 + 1] = v;
            rgba[i * 4 + 2] = v;
        }
        rgba[i * 4 + 3] = 255;
    }
    return new ImageData(rgba, meta.paddedWidth, meta.height);
}

/** A game folder from the local roms/ folder (only when run on your own computer). */
export interface LocalGame {
    id: string;
    label: string;
    files: { path: string; size: number }[];
}

const ROMS_API = '/api/roms';

/** Lists roms/ games, or [] when the page is not served with a roms folder. */
export async function fetchLocalGames(): Promise<LocalGame[]> {
    try {
        const res = await fetch(ROMS_API, { cache: 'no-store' });
        if (!res.ok) return [];
        const type = res.headers.get('content-type') ?? '';
        if (!type.includes('json')) return [];
        const body = (await res.json()) as { games?: LocalGame[] };
        return body.games ?? [];
    } catch {
        return [];
    }
}

/**
 * Opens a roms/ game like a picked folder. Files are fetched only when read,
 * through the same arrayBuffer()/text() calls a picked File answers.
 */
export function openLocalGame(game: LocalGame): SourceFolder {
    const files = game.files.map(({ path, size }) => {
        const name = path.slice(path.lastIndexOf('/') + 1);
        const url = `${ROMS_API}/file?game=${encodeURIComponent(game.id)}&path=${encodeURIComponent(path)}`;
        let bytes: Promise<ArrayBuffer> | undefined;
        const arrayBuffer = () => {
            bytes ??= fetch(url).then((r) => {
                if (!r.ok) throw new Error(`${path}: ${r.status}`);
                return r.arrayBuffer();
            });
            return bytes;
        };
        return {
            name,
            webkitRelativePath: `${game.id}/${path}`,
            size,
            type: '',
            lastModified: 0,
            arrayBuffer,
            text: async () => new TextDecoder().decode(await arrayBuffer()),
            bytes: async () => new Uint8Array(await arrayBuffer()),
        } as unknown as File;
    });
    const src = openSourceFolder(files);
    src.name = game.label;
    return src;
}
