/**
 * A source folder opened in the browser: the picked files, an index of them
 * by kind, and cached parses.
 */
import {
    applyCleanSheet,
    assembleChipSet,
    type BdbFile,
    type BddFile,
    type Board,
    type CleanName,
    type CleanSheet,
    chipRole,
    cleanSheetFor,
    Disc,
    detectBoard,
    type FolderEntry,
    type FolderIndex,
    type FoundName,
    type FrameLists,
    findFrameLists,
    fitNameMap,
    type ImageLibrary,
    indexFolder,
    type LodFile,
    latin1,
    listZip,
    locateTables,
    parseBdb,
    parseBdd,
    parseCue,
    parseImageNameMap,
    parseLod,
    readImgLibrary,
    readZipEntry,
    sectorFormatOf,
    sniffSectorFormat,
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
    /** Clean-room names shipped with MKStudio, when this program ROM has a sheet. */
    clean: (CleanName | undefined)[];
    cleanSheet?: CleanSheet;
    /** List groups: by the user's table files, else clean-room groups, else runs. */
    groups: RomGroup[];
    /** Multi-piece frames the program lists (pieces by sprite index). */
    frames: FrameLists;
    warnings: string[];
}

export interface RomGroup {
    label: string;
    from: number;
    to: number;
}

const ROM_CHUNK = 200;

/** GSP bit address of byte 0 of the program ROM. */
const PROGRAM_BASE = 0xff800000;

/**
 * The header scan takes any bytes that look like a header, so code and data
 * turn up as junk pictures. Real headers sit on a word boundary, have a DMA
 * control word with only the image bits set (MK2 layout and later), and are
 * either pointed to from somewhere in the program or sit in a table next to
 * another header (14 bytes apart, or 18 with a palette; MK1's are 12 or 16).
 */
function plausibleHeaders(
    program: Uint8Array,
    found: Metadata[],
    mk1: boolean,
): Set<Metadata> {
    const dv = new DataView(
        program.buffer,
        program.byteOffset,
        program.byteLength,
    );
    const shaped = found.filter(
        (s) =>
            s.metaAddr % 2 === 0 &&
            (mk1 ||
                (s.metaAddr + 14 <= program.length &&
                    (dv.getUint16(s.metaAddr + 12, true) & 0x807f) === 0)),
    );
    const pointers = new Set<number>();
    for (let o = 0; o + 4 <= program.length; o += 2)
        pointers.add(dv.getUint32(o, true));
    const at = new Set(shaped.map((s) => s.metaAddr));
    return new Set(
        shaped.filter(
            (s) =>
                pointers.has(PROGRAM_BASE + s.metaAddr * 8) ||
                (mk1 ? [12, 16, -12, -16] : [14, 18, -14, -18]).some((d) =>
                    at.has(s.metaAddr + d),
                ),
        ),
    );
}

function groupRomSprites(names: (string | undefined)[]): RomGroup[] {
    const groups: RomGroup[] = [];
    let i = 0;
    while (i < names.length) {
        const file = names[i];
        let j = i + 1;
        while (
            j < names.length &&
            names[j] === file &&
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
    const maps = src.index.entries.filter((e) => /\.csv$/i.test(e.path));
    if (tables.length === 0 && maps.length === 0)
        return sprites.map(() => undefined);
    // A few at a time: hundreds of requests at once can fail in the browser.
    // A table that can't be read is skipped, not allowed to stop the load.
    const texts: { file: string; text: string }[] = [];
    const unread: string[] = [];
    for (let i = 0; i < tables.length; i += 8)
        for (const r of await Promise.all(
            tables.slice(i, i + 8).map(async (t) => {
                try {
                    return {
                        file: t.path,
                        text: latin1(new Uint8Array(await readBytes(src, t))),
                    };
                } catch {
                    unread.push(t.path);
                    return undefined;
                }
            }),
        ))
            if (r) texts.push(r);
    if (unread.length)
        warnings.push(
            `Names: ${unread.length} image header tables could not be read (first: ${unread[0]})`,
        );
    const located = locateTables(program, texts);
    const names = sprites.map((s) => located.names.get(s.metaAddr));
    if (tables.length)
        warnings.push(
            `Names: ${located.tables.length} of ${tables.length} image header tables found in this program ROM; ${names.filter(Boolean).length} of ${sprites.length} images named`,
        );
    // Name maps (a CSV per program, from the disassembly) fill the rest.
    const bySize = new Map(sprites.map((s) => [s.metaAddr, s]));
    for (const m of maps) {
        let text: string;
        try {
            text = latin1(new Uint8Array(await readBytes(src, m)));
        } catch {
            warnings.push(`Names: ${m.path} could not be read`);
            continue;
        }
        const fit = fitNameMap(parseImageNameMap(text, m.path), bySize);
        if (fit.size === 0) continue;
        let added = 0;
        sprites.forEach((s, i) => {
            const hit = fit.get(s.metaAddr);
            if (hit && !names[i]) {
                names[i] = { label: hit.label, file: hit.file };
                added++;
            }
        });
        warnings.push(
            `Names: ${m.path} fits this program; it named ${added} more images`,
        );
    }
    return names;
}

export function findRomSets(src: SourceFolder): RomSetEntry[] {
    const byDir = new Map<string, string[]>();
    for (const e of src.index.entries) {
        const d = dirOf(e.path);
        byDir.set(d, [...(byDir.get(d) ?? []), e.path]);
    }
    const out: RomSetEntry[] = [];
    // Folders with only program chips (e.g. WaveNet, which shipped on UMK3's
    // graphics); paired below with the graphics of every full set found.
    const programOnly: { dir: string; board: Board; files: string[] }[] = [];
    for (const [dir, paths] of byDir) {
        const names = paths.map(fileName);
        const board = detectBoard(names);
        if (!board)
            for (const b of ['wolf', 'tunit'] as const) {
                const progs = paths.filter(
                    (p) => chipRole(b, fileName(p))?.kind === 'program',
                );
                const lanes = new Set(
                    progs.map(
                        (p) =>
                            (chipRole(b, fileName(p)) as { lane: number }).lane,
                    ),
                );
                if (lanes.size === 2 && progs.length === 2) {
                    programOnly.push({ dir, board: b, files: progs });
                    break;
                }
            }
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
    const fullSets = out.filter((e) => e.kind !== 'combined');
    for (const po of programOnly) {
        for (const donor of fullSets) {
            if (donor.kind !== po.board) continue;
            const gfx = donor.files.filter(
                (p) => chipRole(po.board, fileName(p))?.kind === 'gfx',
            );
            out.push({
                id: `${po.board}:${po.dir}+${donor.id}`,
                label: `${po.dir || src.name} · ${fileName(po.files[0])} + graphics from ${dirOf(donor.files[0]) || src.name}`,
                kind: po.board,
                files: [...po.files, ...gfx],
            });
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
        // MK1's layout has no control word, so almost any hit "draws": only
        // take it when it draws far more than the MK2/MK3 layout does.
        const results = tries.map((t) => {
            const hits = scanForSprites(
                program,
                t.start,
                gfx.length * 8,
                t.mk1,
            );
            const drawn = hits.filter((h) =>
                decodeAsRaw(h, gfx)?.some((p) => p !== 0),
            ).length;
            return { ...t, hits, drawn };
        });
        const bestOf = (mk1: boolean) =>
            results
                .filter((r) => r.mk1 === mk1)
                .sort((a, b) => b.drawn - a.drawn)[0];
        const plain = bestOf(false);
        const old = bestOf(true);
        const chosen =
            old && (!plain || old.drawn > 2 * plain.drawn) ? old : plain;
        const found: Metadata[] = chosen.hits;
        if (tries.length > 1)
            warnings.push(
                `Header layout: ${chosen.mk1 ? 'MK1 (no control word)' : 'MK2/MK3'}, graphics at ${chosen.start ? '0x02000000' : '0'}`,
            );
        const sprites: Metadata[] = [];
        const paletteOf: (number | undefined)[] = [];
        const plausible = plausibleHeaders(program, found, chosen.mk1);
        let last: number | undefined;
        for (const s of found) {
            if (!plausible.has(s)) continue;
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
                `${found.length - sprites.length} of ${found.length} scanned headers are hidden: ${found.length - plausible.size} don't look like real headers (not on a word boundary, odd control word, or nothing points to them), the rest decode to empty images`,
            );
        }
        const names = await nameRomSprites(src, program, sprites, warnings);
        const digest = await crypto.subtle.digest(
            'SHA-1',
            program as Uint8Array<ArrayBuffer>,
        );
        const sha1 = [...new Uint8Array(digest)]
            .map((b) => b.toString(16).padStart(2, '0'))
            .join('');
        const cleanSheet = cleanSheetFor(sha1);
        const clean = cleanSheet
            ? applyCleanSheet(
                  cleanSheet,
                  sprites.map((s) => s.metaAddr),
              )
            : sprites.map(() => undefined);
        const groups = groupRomSprites(
            sprites.map((_, i) => names[i]?.file ?? clean[i]?.group),
        );
        const frames = findFrameLists(
            program,
            sprites.map((m) => ({
                offset: m.metaAddr,
                width: m.width,
                height: m.height,
                xOffset: m.xOffset,
                yOffset: m.yOffset,
            })),
        );
        // A later piece of a frame can name another colour set (Sub-Zero's B
        // strips name a green one): don't let that carry on to later frames.
        let carried: number | undefined;
        sprites.forEach((s, i) => {
            const f = frames.frameOf.get(i);
            const laterPiece = f !== undefined && frames.frames[f][0] !== i;
            if (s.paletteAddr && !laterPiece) carried = s.paletteAddr;
            paletteOf[i] = s.paletteAddr ?? carried;
        });
        return {
            entry,
            program,
            gfx,
            sprites,
            paletteOf,
            names,
            clean,
            cleanSheet,
            groups,
            frames,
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
    /** Palette address to use instead of the sprite's own (a frame's). */
    palette?: number,
): ImageData | undefined {
    const meta = set.sprites[index];
    const pixels = decodeAsRaw(meta, set.gfx);
    if (!pixels || pixels.length === 0) return undefined;
    const pal = romPalette(set.program, palette ?? set.paletteOf[index]);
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
            // Disc images are read a range at a time.
            slice: (start = 0, end = size) => ({
                arrayBuffer: async () => {
                    if (end <= start) return new ArrayBuffer(0);
                    const r = await fetch(url, {
                        headers: { Range: `bytes=${start}-${end - 1}` },
                    });
                    if (!r.ok) throw new Error(`${path}: ${r.status}`);
                    const buf = await r.arrayBuffer();
                    // A server without ranges sends the whole file.
                    return r.status === 206 ? buf : buf.slice(start, end);
                },
            }),
        } as unknown as File;
    });
    const src = openSourceFolder(files);
    src.name = game.label;
    return src;
}

/** Reads a byte range of a picked or served file without reading all of it. */
function rangeReader(file: File) {
    return async (offset: number, length: number) =>
        new Uint8Array(await file.slice(offset, offset + length).arrayBuffer());
}

const WHOLE_ZIP_LIMIT = 128 * 1024 * 1024;

function wholeReader(file: File) {
    let all: Promise<Uint8Array> | undefined;
    return async (offset: number, length: number) => {
        all ??= file.arrayBuffer().then((b) => new Uint8Array(b));
        return (await all).subarray(offset, offset + length);
    };
}

const DISC_EXT = /\.(iso|bin|img)$/i;
/** Smaller .bin/.img files are ROM chips, not discs. */
const MIN_DISC_SIZE = 4 * 1024 * 1024;

function virtualFile(
    path: string,
    size: number,
    read: () => Promise<Uint8Array>,
): File {
    let bytes: Promise<ArrayBuffer> | undefined;
    const arrayBuffer = () => {
        bytes ??= read().then((b) => b.slice().buffer as ArrayBuffer);
        return bytes;
    };
    return {
        name: path.slice(path.lastIndexOf('/') + 1),
        webkitRelativePath: `disc/${path}`,
        size,
        type: '',
        lastModified: 0,
        arrayBuffer,
        text: async () => new TextDecoder().decode(await arrayBuffer()),
        bytes: async () => new Uint8Array(await arrayBuffer()),
        slice: (a = 0, b = size) => ({
            arrayBuffer: async () => (await arrayBuffer()).slice(a, b),
        }),
    } as unknown as File;
}

export interface DiscReport {
    path: string;
    files: number;
    /** Password-protected zip entries, left out. */
    locked?: number;
    error?: string;
}

/**
 * Adds the files inside CD images (.cue with its first data track, or a
 * lone .iso/.bin/.img) to the folder, under <image folder>/<image name>/.
 */
export async function expandDiscs(
    src: SourceFolder,
): Promise<{ src: SourceFolder; discs: DiscReport[] }> {
    const discs: DiscReport[] = [];
    const added = new Map<string, File>();
    const used = new Set<string>();
    const paths = [...src.files.keys()];
    const lower = new Map(paths.map((p) => [p.toLowerCase(), p]));
    const mount = async (
        imagePath: string,
        label: string,
        format: ReturnType<typeof sectorFormatOf>,
        base: number,
    ) => {
        const file = src.files.get(imagePath);
        if (!file) return;
        try {
            const read = rangeReader(file);
            const fmt = format ?? (await sniffSectorFormat(read, file.size));
            if (!fmt) return;
            const disc = new Disc(read, fmt, base);
            const list = await disc.list();
            const root = `${label.replace(/\.[^./]*$/, '')}`;
            for (const f of list) {
                const p = `${root}/${f.path}`;
                added.set(
                    p,
                    virtualFile(p, f.size, () => disc.readFile(f)),
                );
            }
            discs.push({ path: label, files: list.length });
        } catch (e) {
            discs.push({ path: label, files: 0, error: String(e) });
        }
    };
    for (const p of paths) {
        if (!/\.cue$/i.test(p)) continue;
        const text = new TextDecoder().decode(
            await src.files.get(p)?.arrayBuffer(),
        );
        const dir = dirOf(p);
        const data = parseCue(text).find((t) => sectorFormatOf(t.type));
        for (const t of parseCue(text)) {
            const tp = (dir ? `${dir}/` : '') + t.file.replace(/\\/g, '/');
            const real = lower.get(tp.toLowerCase());
            if (real) used.add(real);
        }
        if (!data) continue;
        const tp = (dir ? `${dir}/` : '') + data.file.replace(/\\/g, '/');
        const real = lower.get(tp.toLowerCase());
        if (real) await mount(real, p, sectorFormatOf(data.type), data.start);
    }
    for (const p of paths) {
        if (used.has(p) || !DISC_EXT.test(p)) continue;
        const f = src.files.get(p);
        if (!f || f.size < MIN_DISC_SIZE) continue;
        await mount(p, p, undefined, 0);
    }
    // Then zip archives, loose or on a disc (MKT PC's DOS\\MKTRIL.ZIP).
    const all = new Map([...src.files, ...added]);
    for (const [p, file] of all) {
        if (!/\.zip$/i.test(p)) continue;
        try {
            // A zip is read whole once when it's small enough: its entries
            // would otherwise cost two range requests each (hundreds for a
            // source archive full of tables), which stalled loading.
            const read =
                file.size <= WHOLE_ZIP_LIMIT
                    ? wholeReader(file)
                    : rangeReader(file);
            const entries = await listZip(read, file.size);
            const root = p.replace(/\.zip$/i, '');
            // Password-protected entries can't be read: leave them out, or
            // they stand in for loose copies of the same files and fail.
            const readable = entries.filter((e) => !e.encrypted);
            for (const e of readable) {
                const vp = `${root}/${e.path}`;
                added.set(
                    vp,
                    virtualFile(vp, e.size, () => readZipEntry(read, e)),
                );
            }
            discs.push({
                path: p,
                files: readable.length,
                locked: entries.length - readable.length || undefined,
            });
        } catch (e) {
            discs.push({ path: p, files: 0, error: String(e) });
        }
    }
    if (added.size === 0) return { src, discs };
    const files = new Map(src.files);
    for (const [p, f] of added) files.set(p, f);
    return {
        src: {
            ...src,
            files,
            index: indexFolder([...files.keys()]),
            cache: new Map(),
        },
        discs,
    };
}
