/**
 * A source folder opened in the browser: the picked files, an index of them
 * by kind, and cached parses.
 */
import {
    applyCleanSheet,
    applyIps,
    assembleChipSet,
    type BdbFile,
    type BddFile,
    type Board,
    type CleanName,
    type CleanSheet,
    chipRole,
    chipToken,
    cleanSheetFor,
    Disc,
    detectBoard,
    type FolderEntry,
    type FolderIndex,
    type FoundName,
    type FrameLists,
    findFrameLists,
    findFtrNames,
    findFtrPalettes,
    findIffPictures,
    fitNameMap,
    ftrPalettesFor,
    type GraFile,
    type IffPicture,
    type Image,
    type ImageLibrary,
    indexFolder,
    type LodFile,
    latin1,
    listZip,
    locateTables,
    nameFromSource,
    type Palettes,
    parseBdb,
    parseBdd,
    parseCue,
    parseImageNameMap,
    parseLod,
    parseSourceHeaders,
    pickGraPalette,
    readDosGraphics,
    readFtr,
    readImgLibrary,
    readLinearExe,
    readZipEntry,
    type SourceHeader,
    sectorFormatOf,
    sniffSectorFormat,
} from '@mkstudio/formats';
import { BufferPtr } from '@mkstudio/formats/img/BufferPtr';
import { processPaletteInFormat } from '@mkstudio/formats/img/palettes';
import { processMktPcImageFile } from '../asm/mktPcImageFile';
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
    patchWithIps(files);
    return {
        name: name || 'Folder',
        index: indexFolder([...files.keys()]),
        files,
        cache: new Map(),
    };
}

/**
 * A folder holding .ips patches next to ROMs (as UMK3+ ships) opens with
 * each patch applied to the chip of the same number (u54, u63, u2...).
 * The patch files themselves leave the folder.
 */
function patchWithIps(files: Map<string, File>) {
    const patches = [...files.keys()].filter((p) => /\.ips$/i.test(p));
    for (const p of patches) {
        const chip = chipToken(p.slice(p.lastIndexOf('/') + 1));
        if (!chip) continue;
        const target = [...files.keys()].find(
            (q) =>
                !/\.ips$/i.test(q) &&
                chipToken(q.slice(q.lastIndexOf('/') + 1)) === chip,
        );
        if (!target) continue;
        const rom = files.get(target) as File;
        const patch = files.get(p) as File;
        let bytes: Promise<ArrayBuffer> | undefined;
        const arrayBuffer = () => {
            bytes ??= Promise.all([
                rom.arrayBuffer(),
                patch.arrayBuffer(),
            ]).then(([r, q]) => {
                const out = applyIps(new Uint8Array(r), new Uint8Array(q));
                return out.buffer.slice(
                    out.byteOffset,
                    out.byteOffset + out.byteLength,
                ) as ArrayBuffer;
            });
            return bytes;
        };
        files.set(target, {
            name: rom.name,
            webkitRelativePath: rom.webkitRelativePath,
            size: rom.size,
            type: '',
            lastModified: rom.lastModified,
            arrayBuffer,
            bytes: async () => new Uint8Array(await arrayBuffer()),
            slice: (start = 0, end = rom.size) => ({
                arrayBuffer: async () =>
                    (await arrayBuffer()).slice(start, end),
            }),
        } as unknown as File);
        files.delete(p);
    }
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
    if (/\.gra$/i.test(entry.path)) return loadGra(src, entry);
    if (/\.ftr$/i.test(entry.path))
        return cached(src, `img:${entry.path}`, async () => {
            const { names, sets } = await ftrPalettes(src, entry.path);
            return graLibrary(
                readFtr(
                    new Uint8Array(await readBytes(src, entry)),
                    entry.path,
                    ftrPalettesFor(entry.path, names, sets),
                ),
            );
        });
    if (/\.dat$/i.test(entry.path))
        return cached(src, `img:${entry.path}`, async () =>
            mktDatLibrary(entry.path, await readBytes(src, entry)),
        );
    if (/\.(mk3|lbm|iff|pbm)$/i.test(entry.path))
        return cached(src, `img:${entry.path}`, async () =>
            pictureLibrary(
                entry.path,
                findIffPictures(new Uint8Array(await readBytes(src, entry))),
            ),
        );
    return cached(src, `img:${entry.path}`, async () =>
        withRomPalettes(
            src,
            readImgLibrary(await readBytes(src, entry), entry.path),
        ),
    );
}

/**
 * Whether an IMG palette is a stand-in rather than the colours the game
 * uses: every colour grey, a GREY_P, or a name made from an address
 * (P0069CFD) by a tool that rebuilt the art from the ROMs.
 */
function isStandInPalette(p: Palettes): boolean {
    const name = p.paletteHeader.name.trim().toUpperCase();
    if (name === 'GREY_P' || /^P[0-9A-F]{6,8}$/.test(name)) return true;
    const d = p.paletteData;
    const n = Math.min(p.paletteHeader.numberOfColors, d.byteLength >> 1);
    let colour = false;
    for (let i = 1; i < n && !colour; i++) {
        const c = d.getUint16(i * 2, true);
        const r = (c >> 10) & 31;
        const g = (c >> 5) & 31;
        const b = c & 31;
        if (r !== g || g !== b) colour = true;
    }
    return n > 1 && !colour;
}

/** A key for an image's size and pixels (FNV-1a over the indexes). */
function pixelKey(width: number, height: number, pixels: Uint8Array): string {
    let h = 0x811c9dc5;
    for (const p of pixels) h = Math.imul(h ^ p, 0x01000193);
    return `${width}x${height}:${pixels.length}:${h >>> 0}`;
}

const pixelIndex = new WeakMap<LoadedRomSet, Map<string, number>>();

/** ROM sprites by size and pixels, to find an IMG image whose name differs. */
function romByPixels(set: LoadedRomSet): Map<string, number> {
    let m = pixelIndex.get(set);
    if (!m) {
        m = new Map();
        set.sprites.forEach((meta, i) => {
            const px = decodeAsRaw(meta, set.gfx);
            if (!px) return;
            const n = meta.paddedWidth * meta.height;
            const k = pixelKey(
                meta.paddedWidth,
                meta.height,
                Uint8Array.from(px.slice(0, n)),
            );
            if (!m?.has(k)) m?.set(k, i);
        });
        pixelIndex.set(set, m);
    }
    return m;
}

/**
 * Images whose IMG palette is a stand-in are drawn with the palette the
 * game draws them with: the same-named image in the folder's ROMs (named
 * from the user's own source), with the palette the ROMs tab picks for it.
 */
async function withRomPalettes(
    src: SourceFolder,
    lib: ImageLibrary,
): Promise<ImageLibrary> {
    const stand = lib.images.filter((im) => {
        const p = lib.palettes[im.imageHeader.palette];
        return !p || isStandInPalette(p);
    });
    if (!stand.length) return lib;
    let sets: RomSetEntry[];
    try {
        sets = findRomSets(src);
    } catch {
        return lib;
    }
    for (const entry of sets) {
        let set: LoadedRomSet;
        try {
            set = await loadRomSet(src, entry);
        } catch {
            continue;
        }
        const byName = new Map<string, number>();
        set.names.forEach((n, i) => {
            if (n && !byName.has(n.label.toUpperCase()))
                byName.set(n.label.toUpperCase(), i);
        });
        // MK1 names a fighter's palette on its stance frame (GOSTANC1A):
        // the fighter's frames start with the same letters.
        const stance = new Map<string, number>();
        set.names.forEach((n, i) => {
            const m = n?.label.toUpperCase().match(/^([A-Z0-9]+?)STAN/);
            const a = set.sprites[i].paletteAddr;
            if (m && a && !stance.has(m[1])) stance.set(m[1], a);
        });
        const stanceOf = (name: string) => {
            const n = name.trim().toUpperCase();
            let best: string | undefined;
            for (const k of stance.keys())
                if (n.startsWith(k) && (!best || k.length > best.length))
                    best = k;
            return best === undefined ? undefined : stance.get(best);
        };
        const added = new Map<number, number>();
        let hits = 0;
        for (const im of stand) {
            const i =
                byName.get(im.imageHeader.name.trim().toUpperCase()) ??
                romByPixels(set).get(
                    pixelKey(
                        im.imageHeader.xSize,
                        im.imageHeader.ySize,
                        new Uint8Array(
                            im.imageData.buffer,
                            im.imageData.byteOffset,
                            Math.min(
                                im.imageData.byteLength,
                                im.imageHeader.xSize * im.imageHeader.ySize,
                            ),
                        ),
                    ),
                );
            let max = 0;
            for (let k = 0; k < im.imageData.byteLength; k++) {
                const v = im.imageData.getUint8(k);
                if (v > max) max = v;
            }
            const fits = (a: number | undefined) => {
                const p = romPalette(set.program, a);
                return p && p.length > max ? a : undefined;
            };
            const addr =
                fits(stanceOf(im.imageHeader.name)) ??
                (i === undefined ? undefined : set.paletteOf[i]);
            const rgb = romPalette(set.program, addr);
            if (
                addr === undefined ||
                !rgb ||
                (i === undefined && addr !== stanceOf(im.imageHeader.name))
            )
                continue;
            let index = added.get(addr);
            if (index === undefined) {
                const data = new DataView(new ArrayBuffer(512));
                rgb.forEach(([r, g, b], k) => {
                    if (k < 256)
                        data.setUint16(
                            k * 2,
                            ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3),
                            true,
                        );
                });
                index = lib.palettes.length;
                lib.palettes.push({
                    paletteHeader: {
                        ...lib.palettes[0]?.paletteHeader,
                        name: `ROM ${addr.toString(16).toUpperCase()}`,
                        numberOfColors: rgb.length,
                    } as Palettes['paletteHeader'],
                    paletteData: data,
                });
                added.set(addr, index);
            }
            im.imageHeader.palette = index;
            hits++;
        }
        if (hits) {
            lib.libraryHeader.paletteCount = lib.palettes.length;
            break;
        }
    }
    return lib;
}

/** Every .GRA file of a DOS port, read with the port's .EXE (once per folder). */
function dosGraphics(src: SourceFolder) {
    return cached(src, 'dosgra', async () => {
        const gras = src.index.entries.filter((e) => /\.gra$/i.test(e.path));
        const files = new Map<string, Uint8Array>();
        for (const e of gras)
            files.set(e.path, new Uint8Array(await readBytes(src, e)));
        // The .EXE that holds the file table: try each one beside them.
        const exes = [...src.files]
            .filter(([p, f]) => /\.exe$/i.test(p) && f.size <= 16 * 1024 * 1024)
            .map(([p]) => p);
        // The .EXE that draws the most frames gives the frames; one with
        // debug information (names, palettes) names them. GOG's MK2 .EXE
        // has the tables but no debug information, for example.
        type Read = ReturnType<typeof readDosGraphics>;
        const frames = (r: Read) =>
            r.files.reduce((n, g) => n + g.frames.length, 0);
        const palettes = (r: Read) =>
            Math.max(0, ...r.files.map((g) => g.palettes.length));
        let best: Read | undefined;
        let named: Read | undefined;
        for (const path of exes) {
            const f = src.files.get(path) as File;
            const r = readDosGraphics(
                new Uint8Array(await f.arrayBuffer()),
                files,
            );
            if (!best || frames(r) > frames(best)) best = r;
            if (palettes(r) && (!named || palettes(r) > palettes(named)))
                named = r;
        }
        if (best && named && best !== named) {
            const byPlace = new Map<string, GraFile>();
            for (const g of named.files) byPlace.set(g.file, g);
            for (const g of best.files) {
                const n = byPlace.get(g.file);
                if (!n || g.kind !== 'sprites') continue;
                const names = new Map(n.frames.map((f) => [f.offset, f.name]));
                for (const f of g.frames)
                    f.name = names.get(f.offset) ?? f.name;
                g.palettes = n.palettes;
                g.palette = pickGraPalette(g.file, g.frames, g.palettes);
            }
            best.warnings = best.warnings.filter((w) => !/debug names/.test(w));
        }
        return best ?? readDosGraphics(undefined, files);
    });
}

/**
 * MK3 DOS: the fighters' palettes and .FTR names from the .EXE beside the
 * .FTR files (once per folder; none if no .EXE there has them).
 */
function ftrPalettes(src: SourceFolder, path: string) {
    const dir = dirOf(path);
    return cached(src, `ftrexe:${dir}`, async () => {
        for (const [p, f] of src.files) {
            if (!/\.exe$/i.test(p) || dirOf(p) !== dir) continue;
            if (f.size > 16 * 1024 * 1024) continue;
            const objs = readLinearExe(new Uint8Array(await f.arrayBuffer()));
            const names = findFtrNames(objs);
            if (!names.length) continue;
            return { names, sets: findFtrPalettes(objs) };
        }
        return { names: [] as string[], sets: [] };
    });
}

async function loadGra(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<ImageLibrary> {
    const { files, warnings } = await dosGraphics(src);
    const g = files.find((f) => f.file === entry.path);
    if (!g)
        throw new Error(
            `${entry.path}: not read${warnings.length ? ` (${warnings.join('; ')})` : ''}`,
        );
    return graLibrary(g);
}

/** An MKT PC/PS1 .dat sprite file (the upstream reader) as a library. */
function mktDatLibrary(path: string, buffer: ArrayBuffer): ImageLibrary {
    const { images, palettes } = processMktPcImageFile({ name: path, buffer });
    const base = path.slice(path.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
    return graLibrary({
        file: path,
        kind: 'sprites',
        frames: images.map((im, i) => ({
            name: `${base} ${String(i).padStart(3, '0')}`,
            width: im.width,
            height: im.height,
            x: im.xOffset,
            y: im.yOffset,
            offset: im.dataOffset,
            pixels: im.data,
            palette: im.paletteId < palettes.length ? im.paletteId : undefined,
        })),
        palettes: palettes.map((p, i) => ({
            name: `${base} palette ${p.id ?? i}`,
            colors: Uint16Array.from(
                p.rgb.map(
                    ([r, g, b]) =>
                        ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3),
                ),
            ),
        })),
        palette: 0,
    });
}

/** IFF pictures (MK3 DOS DATA.MK3) as a library: each with its own palette. */
function pictureLibrary(file: string, pics: IffPicture[]): ImageLibrary {
    const base = file.slice(file.lastIndexOf('/') + 1).replace(/\.[^.]*$/, '');
    return graLibrary(
        {
            file,
            kind: 'packed',
            frames: pics.map((p, i) => ({
                name: `${base} ${String(i + 1).padStart(3, '0')}`,
                width: p.width,
                height: p.height,
                x: 0,
                y: 0,
                offset: p.offset,
                pixels: p.pixels,
            })),
            palettes: pics.map((p, i) => ({
                name: `${base} ${String(i + 1).padStart(3, '0')}`,
                colors: p.colors,
            })),
            palette: 0,
        },
        true,
    );
}

/** A DOS .GRA file shown as an IMG library: frames as images, palettes as palettes. */
function graLibrary(g: GraFile, ownPalettes = false): ImageLibrary {
    const palettes = g.palettes.map((p) => {
        // 256 entries, so a pixel past the palette's end draws black.
        const data = new DataView(new ArrayBuffer(512));
        p.colors.forEach((c, i) => {
            if (i < 256) data.setUint16(i * 2, c, true);
        });
        return {
            paletteHeader: {
                name: p.name,
                numberOfColors: p.colors.length,
            } as Palettes['paletteHeader'],
            paletteData: data,
        };
    });
    const images: Image[] = g.frames.map((f, i) => ({
        imageHeader: {
            name: f.name,
            flags: 0,
            xOffset: f.x,
            yOffset: f.y,
            xSize: f.width,
            ySize: f.height,
            palette: ownPalettes ? i : (f.palette ?? g.palette),
            imageDataOffset: f.offset,
            dataPointer: 0,
            unused: 0,
            damageTable0: 0,
            damageTable1: 0,
            damageTable2: 0,
            damageTable3: 0,
            damageTable4: 0,
            damageTable5: 0,
            damageTable: [],
            frameNumber: 0,
            ptTable: 0,
            otherPalettes: 0,
        },
        imageData: new DataView(
            f.pixels.buffer,
            f.pixels.byteOffset,
            f.pixels.length,
        ),
    }));
    return {
        filename: g.file,
        buffer: new ArrayBuffer(0),
        libraryHeader: {
            imageCount: images.length,
            paletteCount: palettes.length,
            offset: 0,
            version: 0,
            sequenceCount: 0,
            scriptCount: 0,
            damageTableCount: 0,
            format: 0,
            bufferScripts: [0, 0, 0, 0],
        },
        images,
        palettes,
        sequences: [],
        scripts: [],
    };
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
    /** Sprite indexes, in ROM order (a table's images may be interleaved with another's). */
    items: number[];
}

const ROM_CHUNK = 200;

/**
 * Largest anchor offset a scanned header may have. The classic viewer's 100
 * hid real pieces (MK2 Baraka's high-kick foot sits 101 above its anchor), so
 * frames that list them came apart.
 */
const MAX_ANCHOR = 256;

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

/**
 * The palette each image is drawn with. Most headers name none: the game
 * draws a fighter's frames with the fighter's palette (from a per-fighter
 * palette table in the program), and a later piece of a frame may name the
 * fighter's other colour set (Kano's second strips name his alternate
 * colours), which is not used.
 * So: a frame uses its first piece's palette, else the last one a frame's
 * first piece named in the same table, else the palette most of its
 * fighter's frames name. Effects between frames (the laser eye, the ice
 * ball) name their own, which then don't leak into the frames after them.
 */
function fighterPalettes(
    sprites: Metadata[],
    frames: FrameLists,
    names: (FoundName | undefined)[],
    clean: (CleanName | undefined)[],
    /** Whether the palette at addr has a colour for every pixel of sprite i. */
    fits: (i: number, addr: number) => boolean,
    /** MK1: a fighter's frames draw with the palette its stance frame names. */
    byStance = false,
): (number | undefined)[] {
    const firstOf = (i: number) => {
        const f = frames.frameOf.get(i);
        return f === undefined ? undefined : frames.frames[f][0];
    };
    // The palette most frames of each fighter's table (else clean-room group) name.
    const votes = new Map<string, Map<number, number>>();
    sprites.forEach((s, i) => {
        const g = names[i]?.file ?? clean[i]?.group;
        if (!g || !s.paletteAddr || firstOf(i) !== i) return;
        const m = votes.get(g) ?? new Map<number, number>();
        m.set(s.paletteAddr, (m.get(s.paletteAddr) ?? 0) + 1);
        votes.set(g, m);
    });
    const fighter = new Map<string, number>();
    for (const [g, m] of votes)
        fighter.set(g, [...m].sort((x, y) => y[1] - x[1])[0][0]);
    // A move's frames share a name stem (a move's frames are numbered: name 1A, name 2A…): a palette
    // named in the stem carries on through it, and no further, so the ice
    // blast's palette stays off the frames after it.
    const stemOf = (i: number) =>
        names[i]?.label.replace(/\d+[A-Z]?$/i, '') || undefined;
    const stemPalette = new Map<string, number>();
    // MK1 names a fighter's palette only on its stance frame (GOSTANC1A,
    // KSTANCE1A); the fighter's other frames, wherever their table is, start
    // with the same letters.
    const stance = new Map<string, number>();
    if (byStance)
        sprites.forEach((s, i) => {
            const m = names[i]?.label.toUpperCase().match(/^([A-Z0-9]+?)STAN/);
            if (m && s.paletteAddr && !stance.has(m[1]))
                stance.set(m[1], s.paletteAddr);
        });
    const stancePalette = (i: number) => {
        const n = names[i]?.label.toUpperCase();
        if (!n) return undefined;
        let best: string | undefined;
        for (const k of stance.keys())
            if (n.startsWith(k) && (!best || k.length > best.length)) best = k;
        return best === undefined ? undefined : stance.get(best);
    };
    const out: (number | undefined)[] = [];
    let table: string | undefined;
    let lastFrame: number | undefined;
    let lastAny: number | undefined;
    // The last one named anywhere: a table that names none (MK3's second Sub-Zero
    // table, him frozen) is drawn with what came before it, as the game did.
    let prevAny: number | undefined;
    sprites.forEach((s, i) => {
        const t = names[i]?.file ?? clean[i]?.group;
        if (t !== table) {
            table = t;
            lastFrame = undefined;
            lastAny = undefined;
        }
        const first = firstOf(i);
        const own = s.paletteAddr;
        const stem = stemOf(i);
        if (own && (first === undefined || first === i)) {
            lastAny = own;
            prevAny = own;
            if (first === i) lastFrame = own;
            if (stem) stemPalette.set(stem, own);
        }
        if (first !== undefined && first !== i) return; // from its first piece
        if (own) {
            out[i] = own;
            return;
        }
        const g = names[i]?.file ?? clean[i]?.group;
        const fighterPal = g ? fighter.get(g) : undefined;
        // An effect's small palette (the laser eye's) can't colour a pose.
        const ok = (a: number | undefined) =>
            a !== undefined && fits(i, a) ? a : undefined;
        if (stem) {
            out[i] =
                ok(stemPalette.get(stem)) ??
                ok(stancePalette(i)) ??
                ok(fighterPal) ??
                ok(lastAny) ??
                ok(lastFrame) ??
                ok(prevAny) ??
                lastAny ??
                prevAny;
            return;
        }
        // No names: the previous frame's or image's.
        out[i] =
            first === undefined
                ? (ok(lastAny) ?? fighterPal ?? lastAny ?? prevAny)
                : (lastFrame ?? fighterPal ?? lastAny ?? prevAny);
    });
    sprites.forEach((_, i) => {
        const first = firstOf(i);
        if (first !== undefined && first !== i) out[i] = out[first];
    });
    return out;
}

function groupRomSprites(names: (string | undefined)[]): RomGroup[] {
    // One group per table, even where two tables' images interleave in the
    // ROM (two of UMK3's Jax tables); unnamed runs in chunks.
    const groups: RomGroup[] = [];
    const byName = new Map<string, RomGroup>();
    let i = 0;
    while (i < names.length) {
        const file = names[i];
        if (file) {
            let g = byName.get(file);
            if (!g) {
                g = { label: file, items: [] };
                byName.set(file, g);
                groups.push(g);
            }
            g.items.push(i++);
            continue;
        }
        let j = i + 1;
        while (j < names.length && !names[j] && j - i < ROM_CHUNK) j++;
        groups.push({
            label: `Unnamed headers ${i + 1}–${j}`,
            items: Array.from({ length: j - i }, (_, k) => i + k),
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
    const asm = src.index.entries.filter(
        (e) =>
            /\.asm$/i.test(e.path) &&
            (src.files.get(e.path)?.size ?? 0) <= 4 * 1024 * 1024,
    );
    if (tables.length === 0 && maps.length === 0 && asm.length === 0)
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
    // Program source (.ASM, original or rebuilt) holds its headers inline.
    if (asm.length && names.some((n) => !n)) {
        const headers: SourceHeader[] = [];
        for (let i = 0; i < asm.length; i += 8)
            for (const list of await Promise.all(
                asm.slice(i, i + 8).map(async (e) => {
                    try {
                        return parseSourceHeaders(
                            latin1(new Uint8Array(await readBytes(src, e))),
                            e.path,
                        );
                    } catch {
                        return [];
                    }
                }),
            ))
                headers.push(...list);
        const unnamed = sprites
            .filter((_, i) => !names[i])
            .map((s) => s.metaAddr);
        const found = nameFromSource(program, unnamed, headers);
        let added = 0;
        sprites.forEach((s, i) => {
            const hit = found.get(s.metaAddr);
            if (hit && !names[i]) {
                names[i] = hit;
                added++;
            }
        });
        if (added)
            warnings.push(
                `Names: ${added} more images named from ${asm.length} program source files (.ASM)`,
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
                MAX_ANCHOR,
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
        paletteOf.splice(
            0,
            paletteOf.length,
            ...fighterPalettes(
                sprites,
                frames,
                names,
                clean,
                (i, addr) => {
                    const pal = romPalette(program, addr);
                    if (!pal) return false;
                    const px = decodeAsRaw(sprites[i], gfx);
                    let max = 0;
                    if (px) for (const v of px) if (v > max) max = v;
                    return max < pal.length;
                },
                chosen.mk1,
            ),
        );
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
    // Every path's tails (a/b/c -> b/c, c), to spot unpacked copies of a disc.
    const looseTails = new Set<string>();
    for (const p of paths) {
        const parts = p.toLowerCase().split('/');
        for (let i = 1; i < parts.length; i++)
            looseTails.add(parts.slice(i).join('/'));
    }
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
            // A disc whose files already sit unpacked in the folder adds
            // nothing but a second copy of each: leave it closed.
            const copied = list.filter((f) =>
                looseTails.has(f.path.toLowerCase()),
            ).length;
            if (list.length && copied >= list.length * 0.8) {
                discs.push({
                    path: label,
                    files: 0,
                    error: 'its files are already in the folder, unpacked',
                });
                return;
            }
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
