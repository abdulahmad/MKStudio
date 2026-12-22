/**
 * MK3 DOS fighter files (.FTR) and the DOS/4GW .EXE they need.
 *
 * An .FTR file is "MFILE", a u16, a u32, then chunks: a 32-byte header
 * { tag[4], u16, name[8], u16, u32 size, u32 size, u32 0, u32 byte sum }
 * and its data. Frame headers sit in "FHDS" chunks (named FrmHdrs<set>),
 * 36 bytes each:
 *
 *   i16 width, height, x, y; u32 0; u32 decoded length; u32 0;
 *   u32 offset in its data chunk; u32 1; u32 packed size;
 *   u16 class (sets the bits per colour); u16 data chunk (FrDt<chunk-1><set>)
 *
 * The packed data is read as a stream of bits, most significant first, in
 * little-endian u32 words. It decodes to rows of runs: a skip, a count (0
 * ends the row), then count colour indexes. A skip is a prefix code
 * (0: 5 bits, 10: 3, 110: 6, 1110: 7, 1111: 8); after it a 0 bit ends the
 * row, else a count follows (1: 8 bits, 0: 4 bits). The first colour of a
 * run is n bits; each next one is 0 (same again), 11 (n new bits), 101
 * (one more) or 100 (one less). With 2 bits per colour every colour is
 * plain. Worked out by running the game's own decoder; nothing of it is
 * copied here.
 *
 * Colours: the .EXE holds, per fighter, a list of palette records
 * { u32 flags, u32 count, u32 pointer } whose pointer holds count VGA
 * colours (6 bits each of red, green, blue). The first record is the
 * fighter's own palette. The lists are found by their shape, and the
 * fighters by the .EXE's table of .FTR file names (same order).
 */

import type { GraFile, GraFrame, GraPalette } from './dos-gra';

/** Bits per colour for each frame class (from how the frames decode). */
export const FTR_CLASS_BITS = [
    5, 4, 4, 3, 3, 7, 7, 3, 2, 2, 2, 3, 4, 4, 6, 3, 7, 2, 6, 4, 6,
];

export function isFtr(bytes: Uint8Array): boolean {
    return (
        bytes.length > 44 &&
        String.fromCharCode(...bytes.subarray(0, 5)) === 'MFILE'
    );
}

export interface FtrChunk {
    tag: string;
    name: string;
    start: number;
    size: number;
}

export function readFtrChunks(bytes: Uint8Array): FtrChunk[] {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const out: FtrChunk[] = [];
    let p = 12;
    while (p + 32 <= bytes.length) {
        const tag = String.fromCharCode(...bytes.subarray(p, p + 4));
        const name = String.fromCharCode(...bytes.subarray(p + 6, p + 14));
        const size = v.getUint32(p + 16, true);
        if (p + 32 + size > bytes.length) break;
        out.push({ tag, name: name.replace(/\0.*$/, ''), start: p + 32, size });
        p += 32 + size;
    }
    return out;
}

/** Decodes one frame's runs (skip, count, colours...; count 0 ends a row). */
export function decodeFtrRuns(
    data: Uint8Array,
    length: number,
    bits: number,
): Uint8Array {
    const v = new DataView(data.buffer, data.byteOffset, data.length);
    const words = data.length >> 2;
    let pos = 0;
    const get = (n: number) => {
        let out = 0;
        for (let i = 0; i < n; i++) {
            const w = pos >>> 5;
            const word = w < words ? v.getUint32(w * 4, true) : 0;
            out = (out << 1) | ((word >>> (31 - (pos & 31))) & 1);
            pos++;
        }
        return out;
    };
    const out = new Uint8Array(length);
    let n = 0;
    const put = (b: number) => {
        if (n < length) out[n++] = b & 0xff;
    };
    const limit = words * 32;
    while (n < length && pos < limit) {
        // 0: 5 bits, 10: 3, 110: 6, 1110: 7, 1111: 8.
        let ones = 0;
        while (ones < 4 && get(1)) ones++;
        const skip = get([5, 3, 6, 7, 8][ones]);
        put(skip);
        if (!get(1)) {
            put(0);
            continue;
        }
        const count = get(1) ? get(8) : get(4);
        put(count);
        if (bits === 2) {
            for (let i = 0; i < count; i++) put(get(2));
            continue;
        }
        let prev = get(bits);
        put(prev);
        for (let i = 0; i < ((count - 1) & 0xff); i++) {
            // 0: same, 11: new colour, 101: one more, 100: one less.
            if (get(1)) {
                const fresh = get(1);
                if (fresh) prev = get(bits);
                else prev = (prev + (get(1) ? 1 : -1)) & 0xff;
            }
            put(prev);
        }
    }
    return out;
}

/** Runs to a width x height picture: colour index + 1, 0 see-through. */
export function ftrRunsToPixels(
    runs: Uint8Array,
    width: number,
    height: number,
): Uint8Array {
    const px = new Uint8Array(width * height);
    let p = 0;
    for (let y = 0; y < height; y++) {
        let x = 0;
        while (p + 1 < runs.length) {
            x += runs[p];
            const c = runs[p + 1];
            p += 2;
            if (!c) break;
            for (let i = 0; i < c && p < runs.length; i++, p++, x++)
                if (x >= 0 && x < width) px[y * width + x] = runs[p] + 1;
        }
    }
    return px;
}

/* ------------------------------------------------------------ the .EXE */

export interface LinearObject {
    base: number;
    bytes: Uint8Array;
}

/**
 * The objects of a DOS/4GW (LE) .EXE, loaded at their bases with their
 * 32-bit fixups applied. Empty when the file has no LE part.
 */
export function readLinearExe(exe: Uint8Array): LinearObject[] {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.length);
    const u32 = (o: number) => v.getUint32(o, true);
    const u16 = (o: number) => v.getUint16(o, true);
    // The MZ stub whose header points at the LE header (bound .EXEs carry
    // the extender first); offsets in the LE header count from that stub.
    let le = -1;
    let stub = 0;
    for (let x = 0; x + 0x40 < exe.length; x += 2) {
        if (exe[x] !== 0x4d || exe[x + 1] !== 0x5a) continue;
        const p = x + u32(x + 0x3c);
        if (
            p > x &&
            p + 0xc4 < exe.length &&
            exe[p] === 0x4c &&
            exe[p + 1] === 0x45 &&
            u32(p + 0x28) === 4096
        ) {
            le = p;
            stub = x;
            break;
        }
    }
    if (le < 0) return [];
    const pages = u32(le + 0x14);
    const pageSize = u32(le + 0x28);
    const lastPage = u32(le + 0x2c);
    const objTable = le + u32(le + 0x40);
    const objCount = u32(le + 0x44);
    const fixPages = le + u32(le + 0x68);
    const fixRecords = le + u32(le + 0x6c);
    const dataPages = stub + u32(le + 0x80);
    const objs: (LinearObject & { first: number; count: number })[] = [];
    for (let i = 0; i < objCount; i++) {
        const o = objTable + i * 24;
        const size = u32(o);
        const base = u32(o + 4);
        const first = u32(o + 12);
        const count = u32(o + 16);
        const bytes = new Uint8Array(size);
        for (let k = 0; k < count; k++) {
            const page = first + k;
            const at = dataPages + (page - 1) * pageSize;
            const len = Math.min(
                page < pages ? pageSize : lastPage,
                size - k * pageSize,
                exe.length - at,
            );
            if (len > 0) bytes.set(exe.subarray(at, at + len), k * pageSize);
        }
        objs.push({ base, bytes, first, count });
    }
    for (const obj of objs) {
        const ov = new DataView(obj.bytes.buffer);
        for (let k = 0; k < obj.count; k++) {
            const page = obj.first + k;
            let p = fixRecords + u32(fixPages + (page - 1) * 4);
            const end = fixRecords + u32(fixPages + page * 4);
            while (p < end && p + 4 < exe.length) {
                const src = exe[p];
                const flags = exe[p + 1];
                p += 2;
                let offsets: number[] = [];
                let n = 0;
                if (src & 0x20) n = exe[p++];
                else {
                    offsets = [v.getInt16(p, true)];
                    p += 2;
                }
                if ((flags & 3) !== 0) return objs; // imports: not in these files
                let target: number;
                if (flags & 0x40) {
                    target = u16(p);
                    p += 2;
                } else target = exe[p++];
                let toff = 0;
                if ((src & 0xf) !== 2) {
                    if (flags & 0x10) {
                        toff = u32(p);
                        p += 4;
                    } else {
                        toff = u16(p);
                        p += 2;
                    }
                }
                if (src & 0x20) {
                    for (let j = 0; j < n; j++)
                        offsets.push(v.getInt16(p + j * 2, true));
                    p += n * 2;
                }
                const t = objs[target - 1];
                if (!t) continue;
                for (const so of offsets) {
                    const at = k * pageSize + so;
                    if (at < 0 || at + 4 > obj.bytes.length) continue;
                    if ((src & 0xf) === 7)
                        ov.setUint32(at, t.base + toff, true);
                    else if ((src & 0xf) === 8)
                        ov.setUint32(
                            at,
                            (t.base + toff - (obj.base + at + 4)) >>> 0,
                            true,
                        );
                }
            }
        }
    }
    return objs.map(({ base, bytes }) => ({ base, bytes }));
}

function memory(objs: LinearObject[]) {
    const find = (a: number) =>
        objs.find((o) => a >= o.base && a < o.base + o.bytes.length);
    return {
        u32(a: number): number | undefined {
            const o = find(a);
            if (!o || a + 4 > o.base + o.bytes.length) return undefined;
            return new DataView(o.bytes.buffer).getUint32(a - o.base, true);
        },
        bytes(a: number, n: number): Uint8Array | undefined {
            const o = find(a);
            if (!o || a + n > o.base + o.bytes.length) return undefined;
            return o.bytes.subarray(a - o.base, a - o.base + n);
        },
    };
}

/** The .EXE's .FTR file names, in fighter order (13-byte slots). */
export function findFtrNames(objs: LinearObject[]): string[] {
    let best: string[] = [];
    for (const o of objs) {
        const s = new TextDecoder('latin1').decode(o.bytes);
        const re = /[A-Z0-9_]{1,8}\.FTR\0/g;
        for (let m = re.exec(s); m; m = re.exec(s)) {
            const names: string[] = [];
            let p = m.index;
            for (;;) {
                const slot = s.slice(p, p + 13);
                const n = slot.match(/^([A-Z0-9_]{1,8}\.FTR)\0/);
                if (!n) break;
                names.push(n[1]);
                p += 13;
            }
            if (names.length > best.length) best = names;
            re.lastIndex = p;
        }
    }
    return best;
}

export interface FtrPaletteSet {
    /** The fighter's palette records, in order (empty slots left out). */
    palettes: { colors: Uint16Array; count: number; name?: string }[];
}

/**
 * Per fighter, its palette records: a table of pointers to lists of record
 * pointers (0 for none, ended by 0xFFFFFFFF), each record { flags, count,
 * pointer to count VGA colours }.
 */
export function findFtrPalettes(objs: LinearObject[]): FtrPaletteSet[] {
    const mem = memory(objs);
    const record = (a: number) => {
        const count = mem.u32(a + 4);
        const ptr = mem.u32(a + 8);
        if (count === undefined || ptr === undefined) return undefined;
        if (count < 2 || count > 256) return undefined;
        const rgb = mem.bytes(ptr, count * 3);
        if (!rgb || rgb.some((b) => b > 63)) return undefined;
        const colors = new Uint16Array(count);
        for (let i = 0; i < count; i++)
            colors[i] =
                ((rgb[i * 3] >> 1) << 10) |
                ((rgb[i * 3 + 1] >> 1) << 5) |
                (rgb[i * 3 + 2] >> 1);
        return { colors, count };
    };
    const list = (a: number) => {
        const out: FtrPaletteSet['palettes'] = [];
        for (let j = 0; j < 40; j++) {
            const r = mem.u32(a + j * 4);
            if (r === undefined) return undefined;
            if (r === 0xffffffff) return out.length ? out : undefined;
            if (r === 0) continue;
            const rec = record(r);
            if (!rec) return undefined;
            out.push(rec);
        }
        return undefined;
    };
    let best: FtrPaletteSet[] = [];
    for (const o of objs) {
        const v = new DataView(o.bytes.buffer);
        for (let i = 0; i + 4 <= o.bytes.length; i += 4) {
            const run: FtrPaletteSet[] = [];
            for (let j = i; j + 4 <= o.bytes.length; j += 4) {
                const l = list(v.getUint32(j, true));
                if (!l) break;
                run.push({ palettes: l });
            }
            if (run.length > best.length) best = run;
            if (run.length > 1) i += (run.length - 1) * 4;
        }
    }
    return best.length >= 4 ? best : [];
}

/* ------------------------------------------------------------ frames */

function baseName(path: string): string {
    const b = path.slice(
        Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\')) + 1,
    );
    return b.replace(/\.[^.]*$/, '');
}

/**
 * Every frame of an .FTR file. Palettes: the fighter's own records from the
 * .EXE when given (class 0 frames use the first; others the first with
 * enough colours), else a grey ramp.
 */
export function readFtr(
    bytes: Uint8Array,
    file: string,
    fighter?: FtrPaletteSet,
): GraFile {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const chunks = readFtrChunks(bytes);
    const data = new Map(chunks.map((c) => [c.name, c]));
    const base = baseName(file).toUpperCase();
    const frames: GraFrame[] = [];
    const classes: number[] = [];
    for (const c of chunks) {
        const m = c.tag === 'FHDS' && c.name.match(/^FrmHdrs(\d)$/);
        if (!m) continue;
        const set = m[1];
        for (let k = 0; (k + 1) * 36 <= c.size; k++) {
            const e = c.start + k * 36;
            const width = v.getInt16(e, true);
            const height = v.getInt16(e + 2, true);
            const length = v.getUint32(e + 12, true);
            const offset = v.getUint32(e + 20, true);
            const size = v.getUint32(e + 28, true);
            const cls = v.getUint16(e + 32, true);
            const chunk = v.getUint16(e + 34, true);
            const bits = FTR_CLASS_BITS[cls];
            const d = data.get(
                `FrDt${String(chunk - 1).padStart(2, '0')}0${set}`,
            );
            if (!d || !bits || width < 1 || height < 1) continue;
            if (offset + size > d.size || width * height > 1 << 20) continue;
            const runs = decodeFtrRuns(
                bytes.subarray(d.start + offset, d.start + offset + size),
                length,
                bits,
            );
            frames.push({
                name: `${base} ${set}-${String(k).padStart(3, '0')}`,
                width,
                height,
                x: -v.getInt16(e + 4, true),
                y: -v.getInt16(e + 6, true),
                offset: d.start + offset,
                pixels: ftrRunsToPixels(runs, width, height),
            });
            classes.push(cls);
        }
    }
    const palettes: GraPalette[] = [];
    if (fighter)
        fighter.palettes.forEach((p, i) =>
            palettes.push({
                name: p.name ?? `${base} palette ${i + 1} (${p.count})`,
                colors: Uint16Array.from([0, ...p.colors]),
            }),
        );
    if (!palettes.length) {
        const grey = new Uint16Array(129);
        for (let i = 1; i < 129; i++) {
            const g = Math.min(31, i >> 2);
            grey[i] = (g << 10) | (g << 5) | g;
        }
        palettes.push({ name: 'grey', colors: grey });
    }
    frames.forEach((f, i) => {
        const need = (1 << FTR_CLASS_BITS[classes[i]]) + 1;
        let max = 0;
        for (const p of f.pixels) if (p > max) max = p;
        if (classes[i] === 0 && palettes[0].colors.length > max) f.palette = 0;
        else {
            const fit = palettes.findIndex(
                (p) => p.colors.length >= need || p.colors.length > max,
            );
            f.palette = fit < 0 ? 0 : fit;
        }
    });
    return { file, kind: 'sprites', frames, palettes, palette: 0 };
}

/**
 * The palettes for an .FTR file: its fighter's records (by its name in the
 * .EXE's list), then the first palette of each fighter listed as NOBODY
 * (they are drawn with another file's frames, ROBO's for example). A file
 * with no fighter of its own (STANCES, MISC) gets every fighter's first.
 */
export function ftrPalettesFor(
    file: string,
    names: string[],
    sets: FtrPaletteSet[],
): FtrPaletteSet | undefined {
    const n = `${baseName(file).toUpperCase()}.FTR`;
    const i = names.indexOf(n);
    const first = (j: number) => {
        const p = sets[j]?.palettes[0];
        return (
            p && {
                ...p,
                name: `${names[j].replace(/\.FTR$/, '')} ${j} (${p.count})`,
            }
        );
    };
    if (i >= 0 && sets[i]) {
        const out = [...sets[i].palettes];
        names.forEach((m, j) => {
            const p = m === 'NOBODY.FTR' && first(j);
            if (p) out.push(p);
        });
        return { palettes: out };
    }
    const all = sets.map((_, j) => first(j)).filter((p) => !!p);
    return all.length ? { palettes: all } : undefined;
}
