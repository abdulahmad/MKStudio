/**
 * Mortal Kombat DOS ports (MK1, MK2): .GRA graphics files.
 *
 * Two kinds of .GRA file:
 * - Packed pictures: a palette (u16 record count; each record a u16 colour
 *   count and that many 15-bit colours), then frames: u16 width, u16 height,
 *   u8 LZW code size, then GIF-style data blocks (u8 length, bytes; a 0
 *   length ends the frame). Zero bytes may sit between frames. A frame
 *   the same size as the one before holds only the pixels that change.
 * - Sprite files: run-coded sprites with no header. Their sizes, anim points
 *   and offsets live in the game's .EXE, as 12-byte records
 *   { i16 w, i16 h, i16 x, i16 y, u32 ref } where ref's top byte is the
 *   file's slot in the .EXE's file table and its low 24 bits the byte offset
 *   in that file. A run-coded sprite is u32 codes, row by row: bit 0 set is a
 *   transparent run of code>>1 pixels; else bit 1 set is code>>10 pixels of
 *   colour (code>>2)&255; else code>>2 literal pixel bytes follow, padded to
 *   4 bytes.
 *
 * File table entries in the .EXE are 24 bytes: { u32 name, u32 size,
 * u8 flags (0x12 in MK1; 2, 8... in MK2), 15 zero bytes }. The name is an offset in the data object;
 * names are found by the file's size, so the .EXE must be the one that goes
 * with the .GRA files.
 *
 * Names: the Watcom debug information some of these .EXEs keep lists every
 * global with its offset. Names are only read at run time, from the user's
 * own .EXE.
 */

export interface GraPalette {
    name: string;
    /** 15-bit colours, 0RRRRRGGGGGBBBBB. */
    colors: Uint16Array;
    /** Where its record sits in the .EXE, when known. */
    at?: number;
}

export interface GraFrame {
    name: string;
    width: number;
    height: number;
    /** Anim point (the arcade's ANIX/ANIY). */
    x: number;
    y: number;
    /** Byte offset in the .GRA file. */
    offset: number;
    /** One palette index per pixel; 0 is see-through in sprite files. */
    pixels: Uint8Array;
    /** Its own palette (index in the file's palettes), when one is named for it. */
    palette?: number;
}

export interface GraFile {
    file: string;
    kind: 'packed' | 'sprites';
    frames: GraFrame[];
    palettes: GraPalette[];
    /** Palette the frames are drawn with by default. */
    palette: number;
}

/* ------------------------------------------------------------ packed */

/** Does the file start like a packed picture (palette records)? */
export function isPackedGra(bytes: Uint8Array): boolean {
    if (bytes.length < 12) return false;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const records = v.getUint16(0, true);
    if (records < 1 || records > 16) return false;
    let p = 2;
    for (let r = 0; r < records; r++) {
        if (p + 2 > bytes.length) return false;
        const n = v.getUint16(p, true);
        if (n < 1 || n > 256) return false;
        p += 2;
        for (let i = 0; i < n; i++) {
            if (p + 2 > bytes.length) return false;
            if (v.getUint16(p, true) & 0x8000) return false;
            p += 2;
        }
    }
    // A frame header must follow.
    while (p < bytes.length && bytes[p] === 0) p++;
    if (p + 5 > bytes.length) return false;
    const w = v.getUint16(p, true);
    const h = v.getUint16(p + 2, true);
    const bits = bytes[p + 4];
    return w > 0 && w <= 1024 && h > 0 && h <= 1024 && bits >= 2 && bits <= 8;
}

/** GIF-style LZW (codes LSB first, clear = 1 << bits, end = clear + 1). */
export function decodeLzw(
    data: Uint8Array,
    minBits: number,
    outLength: number,
): Uint8Array {
    const out = new Uint8Array(outLength);
    const clear = 1 << minBits;
    const end = clear + 1;
    const prefix = new Int32Array(4096);
    const suffix = new Uint8Array(4096);
    const first = new Uint8Array(4096);
    const stack = new Uint8Array(4097);
    for (let i = 0; i < clear; i++) {
        prefix[i] = -1;
        suffix[i] = i;
        first[i] = i;
    }
    let size = minBits + 1;
    let next = clear + 2;
    let prev = -1;
    let bitBuf = 0;
    let bitCount = 0;
    let pos = 0;
    let n = 0;
    while (n < outLength) {
        while (bitCount < size && pos < data.length) {
            bitBuf |= data[pos++] << bitCount;
            bitCount += 8;
        }
        if (bitCount < size) break;
        const code = bitBuf & ((1 << size) - 1);
        bitBuf >>>= size;
        bitCount -= size;
        if (code === clear) {
            size = minBits + 1;
            next = clear + 2;
            prev = -1;
            continue;
        }
        if (code === end) break;
        let c = code;
        let sp = 0;
        if (prev >= 0 && code >= next) {
            // The code being defined: previous string plus its first byte.
            stack[sp++] = first[prev];
            c = prev;
        } else if (code >= next) break;
        while (c >= 0 && sp < 4097) {
            stack[sp++] = suffix[c];
            c = prefix[c];
        }
        while (sp > 0 && n < outLength) out[n++] = stack[--sp];
        if (prev >= 0 && next < 4096) {
            prefix[next] = prev;
            suffix[next] = first[code < next ? code : prev];
            first[next] = first[prev];
            next++;
            if (next === 1 << size && size < 12) size++;
        }
        prev = code;
    }
    return out;
}

export function readPackedGra(bytes: Uint8Array, file: string): GraFile {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const records = v.getUint16(0, true);
    let p = 2;
    const colors: number[] = [];
    for (let r = 0; r < records; r++) {
        const n = v.getUint16(p, true);
        p += 2;
        for (let i = 0; i < n; i++, p += 2) colors.push(v.getUint16(p, true));
    }
    const frames: GraFrame[] = [];
    while (p + 5 <= bytes.length) {
        while (p < bytes.length && bytes[p] === 0) p++;
        if (p + 5 > bytes.length) break;
        const offset = p;
        const width = v.getUint16(p, true);
        const height = v.getUint16(p + 2, true);
        const bits = bytes[p + 4];
        p += 5;
        if (!width || !height || width > 1024 || height > 1024) break;
        const parts: Uint8Array[] = [];
        let total = 0;
        while (p < bytes.length) {
            const len = bytes[p++];
            if (!len) break;
            parts.push(bytes.subarray(p, p + len));
            total += len;
            p += len;
        }
        const joined = new Uint8Array(total);
        let o = 0;
        for (const part of parts) {
            joined.set(part, o);
            o += part.length;
        }
        const pixels = decodeLzw(joined, bits, width * height);
        // Later frames of the same size only hold what changed (0 = keep).
        const prev = frames[frames.length - 1];
        if (prev && prev.width === width && prev.height === height)
            for (let i = 0; i < pixels.length; i++)
                if (!pixels[i]) pixels[i] = prev.pixels[i];
        frames.push({
            name: `${baseOf(file)} ${frames.length + 1}`,
            width,
            height,
            x: 0,
            y: 0,
            offset,
            pixels,
        });
    }
    return {
        file,
        kind: 'packed',
        frames,
        palettes: [{ name: baseOf(file), colors: Uint16Array.from(colors) }],
        palette: 0,
    };
}

/* ----------------------------------------------------------- sprites */

/** Decodes one run-coded sprite; undefined if the codes do not fit w x h. */
export function decodeGraSprite(
    bytes: Uint8Array,
    offset: number,
    width: number,
    height: number,
): { pixels: Uint8Array; end: number } | undefined {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const pixels = new Uint8Array(width * height);
    let p = offset;
    for (let y = 0; y < height; y++) {
        let x = 0;
        while (x < width) {
            if (p + 4 > bytes.length) return undefined;
            const code = v.getUint32(p, true);
            p += 4;
            let n: number;
            if (code & 1) n = code >>> 1;
            else if (code & 2) n = code >>> 10;
            else n = code >>> 2;
            if (n <= 0 || n > width - x) return undefined;
            const at = y * width + x;
            if (code & 1) {
                // see-through: stays 0
            } else if (code & 2) pixels.fill((code >>> 2) & 0xff, at, at + n);
            else {
                if (p + n > bytes.length) return undefined;
                pixels.set(bytes.subarray(p, p + n), at);
                p += (n + 3) & ~3;
            }
            x += n;
        }
    }
    return { pixels, end: p };
}

export interface WatcomSymbol {
    name: string;
    /** 1 = code, 2 = data (object numbers). */
    segment: number;
    offset: number;
}

const isNameByte = (b: number) =>
    (b >= 0x30 && b <= 0x39) ||
    (b >= 0x41 && b <= 0x5a) ||
    (b >= 0x61 && b <= 0x7a) ||
    b === 0x5f ||
    b === 0x24 ||
    b === 0x40;

/**
 * Global symbols from Watcom debug information appended to an .EXE:
 * entries { u32 offset, u16 segment, u16 module, u8 kind, u8 length, name }.
 * Read as chains of entries that follow each other; empty if there is none.
 */
export function readWatcomGlobals(exe: Uint8Array): WatcomSymbol[] {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.length);
    const entryAt = (p: number) => {
        if (p + 10 > exe.length) return undefined;
        const segment = v.getUint16(p + 4, true);
        const len = exe[p + 9];
        if (segment < 1 || segment > 8 || len < 1 || len > 128)
            return undefined;
        if (p + 10 + len > exe.length) return undefined;
        const c0 = exe[p + 10];
        if (c0 >= 0x30 && c0 <= 0x39) return undefined;
        for (let i = 0; i < len; i++)
            if (!isNameByte(exe[p + 10 + i])) return undefined;
        return { len, segment, offset: v.getUint32(p, true) };
    };
    const out: WatcomSymbol[] = [];
    // Debug information sits at the end of the file: search its last part.
    const from = Math.max(0, exe.length - 4 * 1024 * 1024);
    let p = from;
    while (p < exe.length - 10) {
        // A chain of at least 4 entries in a row counts as the symbol list.
        let q = p;
        let count = 0;
        while (count < 4) {
            const e = entryAt(q);
            if (!e) break;
            q += 10 + e.len;
            count++;
        }
        if (count < 4) {
            p++;
            continue;
        }
        q = p;
        for (;;) {
            const e = entryAt(q);
            if (!e) break;
            let name = '';
            for (let i = 0; i < e.len; i++)
                name += String.fromCharCode(exe[q + 10 + i]);
            out.push({ name, segment: e.segment, offset: e.offset });
            q += 10 + e.len;
        }
        p = q;
    }
    return out;
}

export interface GraTable {
    /** Offset of the data object in the .EXE file. */
    dataBase: number;
    /** File table slot -> file name (upper case, no folder). */
    slots: Map<number, string>;
}

/** Finds the .EXE's file table for these .GRA files (name -> size). */
export function findGraTable(
    exe: Uint8Array,
    sizes: Map<string, number>,
): GraTable | undefined {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.length);
    const isEntry = (o: number) =>
        o + 24 <= exe.length &&
        // Flags (0x12 in MK1; 2, 8... in MK2), then zeros.
        exe[o + 8] !== 0 &&
        exe[o + 9] === 0 &&
        exe[o + 10] === 0 &&
        exe[o + 11] === 0 &&
        v.getUint32(o + 12, true) === 0 &&
        v.getUint32(o + 16, true) === 0 &&
        v.getUint32(o + 20, true) === 0 &&
        v.getUint32(o + 4, true) > 0;
    // The run of entries whose sizes match the most .GRA files.
    const known = new Set(sizes.values());
    let best: number[] = [];
    let bestScore = 0;
    for (let o = 0; o + 24 <= exe.length; o += 4) {
        if (!isEntry(o)) continue;
        const run = [o];
        while (isEntry(run[run.length - 1] + 24))
            run.push(run[run.length - 1] + 24);
        const score = run.filter((e) =>
            known.has(v.getUint32(e + 4, true)),
        ).length;
        if (score > bestScore) {
            best = run;
            bestScore = score;
        }
        o = run[run.length - 1];
    }
    if (best.length < 2) return undefined;
    // The data object's place: the first entry's name pointer must land on
    // a ".GRA" file name whose size matches.
    const bySize = new Map<number, string[]>();
    for (const [n, s] of sizes) bySize.set(s, [...(bySize.get(s) ?? []), n]);
    const nameAt = (p: number) => {
        let s = '';
        for (let i = p; i < exe.length && i < p + 80 && exe[i]; i++)
            s += String.fromCharCode(exe[i]);
        return s;
    };
    for (let k = 0; k < best.length; k++) {
        const size = v.getUint32(best[k] + 4, true);
        const cands = bySize.get(size);
        if (!cands || cands.length !== 1) continue;
        const want = cands[0].toUpperCase();
        const ptr = v.getUint32(best[k], true);
        // Look for "...\NAME.GRA\0" in the file.
        const needle = new TextEncoder().encode(want);
        for (let i = 0; i + needle.length < exe.length; i++) {
            let ok = true;
            for (let j = 0; j < needle.length && ok; j++)
                if ((exe[i + j] & 0xdf) !== (needle[j] & 0xdf)) ok = false;
            if (!ok || exe[i + needle.length] !== 0) continue;
            let start = i;
            while (start > 0 && exe[start - 1] >= 0x20 && exe[start - 1] < 0x7f)
                start--;
            const dataBase = start - ptr;
            if (dataBase < 0) continue;
            const slots = new Map<number, string>();
            best.forEach((o, slot) => {
                const name = nameAt(dataBase + v.getUint32(o, true));
                const short = name
                    .slice(name.lastIndexOf('\\') + 1)
                    .toUpperCase();
                if (/\.GRA$/.test(short)) slots.set(slot, short);
            });
            if (slots.size >= best.length / 2) return { dataBase, slots };
        }
    }
    return undefined;
}

/** Reads a palette record { u16 count, colours } at a file offset. */
export function readGraPalette(
    exe: Uint8Array,
    at: number,
): Uint16Array | undefined {
    if (at < 0 || at + 2 > exe.length) return undefined;
    const v = new DataView(exe.buffer, exe.byteOffset, exe.length);
    const n = v.getUint16(at, true);
    if (n < 2 || n > 256 || at + 2 + n * 2 > exe.length) return undefined;
    const out = new Uint16Array(n);
    for (let i = 0; i < n; i++) {
        const c = v.getUint16(at + 2 + i * 2, true);
        if (c & 0x8000) return undefined;
        out[i] = c;
    }
    return out;
}

export interface GraSpriteRef {
    name: string;
    slot: number;
    offset: number;
    width: number;
    height: number;
    x: number;
    y: number;
    /** Where the record sits in the .EXE. */
    at: number;
    /**
     * A palette record's .EXE offset when the record carries one (a 16-byte
     * record: the 12 bytes then a u32 palette pointer).
     */
    palette?: number;
}

/**
 * Sprite records in the .EXE. With debug symbols, each data symbol whose
 * 12 bytes form a record is one (and gets its name); without, the data
 * object is searched for records whose sprite decodes.
 */
export function findGraSprites(
    exe: Uint8Array,
    table: GraTable,
    files: Map<string, Uint8Array>,
    symbols: WatcomSymbol[],
): GraSpriteRef[] {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.length);
    const recordAt = (o: number): GraSpriteRef | undefined => {
        if (o < 0 || o + 12 > exe.length) return undefined;
        const width = v.getInt16(o, true);
        const height = v.getInt16(o + 2, true);
        const x = v.getInt16(o + 4, true);
        const y = v.getInt16(o + 6, true);
        const ref = v.getUint32(o + 8, true);
        if (width < 1 || width > 400 || height < 1 || height > 300) return;
        if (x < -512 || x > 512 || y < -512 || y > 512) return;
        const name = table.slots.get(ref >>> 24);
        if (!name) return;
        const data = files.get(name);
        const offset = ref & 0xffffff;
        if (!data || offset >= data.length || offset & 3) return;
        return {
            name: '',
            slot: ref >>> 24,
            offset,
            width,
            height,
            x,
            y,
            at: o,
        };
    };
    // A u32 after the record that points at a palette (and cannot start
    // another record: its height half would be 0 or its width negative).
    const paletteAfter = (o: number): number | undefined => {
        if (o + 16 > exe.length) return undefined;
        const ptr = v.getUint32(o + 12, true);
        if (!ptr) return undefined;
        const at = table.dataBase + ptr;
        if (at >= exe.length || !readGraPalette(exe, at)) return undefined;
        return at;
    };
    const out: GraSpriteRef[] = [];
    const seen = new Set<string>();
    const fits = (r: GraSpriteRef) => {
        const data = files.get(table.slots.get(r.slot) as string) as Uint8Array;
        return !!decodeGraSprite(data, r.offset, r.width, r.height);
    };
    const data = symbols.filter((s) => s.segment === 2);
    if (data.length) {
        for (const s of data) {
            const r = recordAt(table.dataBase + s.offset);
            if (!r) continue;
            const key = `${r.slot}:${r.offset}:${r.width}:${r.height}`;
            if (seen.has(key) || !fits(r)) continue;
            seen.add(key);
            out.push({ ...r, name: s.name, palette: paletteAfter(r.at) });
        }
    }
    // Records no symbol names: searched for, in files the names missed.
    const named = new Set(out.map((r) => r.slot));
    for (let o = table.dataBase; o + 12 <= exe.length; o += 2) {
        const r = recordAt(o);
        if (!r || named.has(r.slot)) continue;
        const key = `${r.slot}:${r.offset}:${r.width}:${r.height}`;
        if (seen.has(key) || !fits(r)) continue;
        seen.add(key);
        out.push({
            ...r,
            name: `${baseOf(table.slots.get(r.slot) as string)} ${hex(r.offset)}`,
            palette: paletteAfter(o),
        });
    }
    // Background pieces: 8-byte records { u16 w, u16 h, u32 ref } with no
    // anim point, read for files nothing above found pieces in.
    const covered = new Set(out.map((r) => r.slot));
    for (let o = table.dataBase; o + 8 <= exe.length; o += 2) {
        const ref = v.getUint32(o + 4, true);
        const slot = ref >>> 24;
        if (covered.has(slot)) continue;
        const name = table.slots.get(slot);
        if (!name) continue;
        const data = files.get(name);
        const offset = ref & 0xffffff;
        const width = v.getUint16(o, true);
        const height = v.getUint16(o + 2, true);
        if (!data || offset >= data.length || offset & 3) continue;
        if (width < 1 || width > 400 || height < 1 || height > 300) continue;
        const r = { name: '', slot, offset, width, height, x: 0, y: 0, at: o };
        const key = `${slot}:${offset}:${width}:${height}`;
        if (seen.has(key) || !fits(r)) continue;
        seen.add(key);
        out.push({ ...r, name: `${baseOf(name)} ${hex(offset)}` });
    }
    return out;
}

/**
 * Lists of palettes (a data symbol ending in PALS holding u32 pointers to
 * palette records), by the list's name without PALS: background files
 * (FU1HDRS) draw with the list of the same stem (FU1PALS).
 */
export function findGraPaletteLists(
    exe: Uint8Array,
    table: GraTable,
    symbols: WatcomSymbol[],
): Map<string, GraPalette[]> {
    const v = new DataView(exe.buffer, exe.byteOffset, exe.length);
    const out = new Map<string, GraPalette[]>();
    for (const s of symbols) {
        if (s.segment !== 2 || !/PALS$/i.test(s.name)) continue;
        const list: GraPalette[] = [];
        const seen = new Set<number>();
        for (let i = 0; i < 64; i++) {
            const at = table.dataBase + s.offset + i * 4;
            if (at + 4 > exe.length) break;
            const ptr = v.getUint32(at, true);
            const colors = readGraPalette(exe, table.dataBase + ptr);
            if (!colors) break;
            if (seen.has(ptr)) continue;
            seen.add(ptr);
            list.push({
                name: `${s.name} ${list.length + 1}`,
                colors: Uint16Array.from([0, ...colors]),
            });
        }
        if (list.length)
            out.set(s.name.toUpperCase().replace(/PALS$/, ''), list);
    }
    return out;
}

/**
 * Palettes named in the debug symbols (a data symbol holding a palette
 * record). Sprite pixels count from 1, so a see-through 0 goes first.
 */
export function findGraPalettes(
    exe: Uint8Array,
    table: GraTable,
    symbols: WatcomSymbol[],
): GraPalette[] {
    const named = symbols.filter((s) => /(^|_)P$|PAL$/i.test(s.name));
    const read = (list: WatcomSymbol[], base: number) => {
        const out: GraPalette[] = [];
        for (const s of list) {
            const colors = readGraPalette(exe, base + s.offset);
            // The colours start at index 1: index 0 is see-through.
            if (colors)
                out.push({
                    name: s.name,
                    colors: Uint16Array.from([0, ...colors]),
                    at: base + s.offset,
                });
        }
        return out;
    };
    const out = read(
        named.filter((s) => s.segment === 2),
        table.dataBase,
    );
    // MK2 keeps its palettes in the code object, which sits before the data
    // object a whole number of 4 KB pages earlier: take the place where the
    // most of them read as palettes.
    const code = named.filter((s) => s.segment === 1);
    if (code.length) {
        let best: GraPalette[] = [];
        for (let k = 1; k <= 1024; k++) {
            const base = table.dataBase - k * 4096;
            if (base < 0) break;
            const got = read(code, base);
            if (got.length > best.length) best = got;
        }
        if (best.length >= code.length / 2) out.push(...best);
    }
    return out;
}

function baseOf(file: string): string {
    const b = file.slice(
        Math.max(file.lastIndexOf('/'), file.lastIndexOf('\\')) + 1,
    );
    return b.replace(/\.[^.]*$/, '');
}

function hex(n: number): string {
    return n.toString(16).toUpperCase().padStart(6, '0');
}

/**
 * The palette a sprite file is drawn with by default: one named like the
 * file, else one whose name holds the file's name (or the other way round),
 * else the smallest one with
 * enough colours for every pixel.
 */
export function pickGraPalette(
    file: string,
    frames: GraFrame[],
    palettes: GraPalette[],
): number {
    if (!palettes.length) return 0;
    const stem = baseOf(file).toUpperCase();
    const bare = (n: string) => n.toUpperCase().replace(/_?P$|PAL$/, '');
    let max = 0;
    for (const f of frames) for (const p of f.pixels) if (p > max) max = p;
    const big = (i: number) => palettes[i].colors.length > max;
    const exact = palettes.findIndex((p) => bare(p.name) === stem);
    if (exact >= 0) return exact;
    const named = palettes.findIndex(
        (p) =>
            bare(p.name).includes(stem) ||
            (bare(p.name).length >= 3 && stem.includes(bare(p.name))),
    );
    if (named >= 0) return named;
    let best = -1;
    palettes.forEach((p, i) => {
        if (
            big(i) &&
            (best < 0 || p.colors.length < palettes[best].colors.length)
        )
            best = i;
    });
    return Math.max(0, best);
}

/**
 * A frame's own palette: the longest palette name (without _P) that starts
 * the frame's name, at least 3 letters (a morph frame named like its
 * palette).
 */
export function framePalette(
    frame: string,
    palettes: GraPalette[],
): number | undefined {
    const name = frame.toUpperCase();
    let best: number | undefined;
    let bestLen = 2;
    palettes.forEach((p, i) => {
        const bare = p.name.toUpperCase().replace(/_?P$/, '');
        if (bare.length > bestLen && name.startsWith(bare)) {
            best = i;
            bestLen = bare.length;
        }
    });
    return best;
}

/**
 * Whether two frame names belong to one set: they start with the same two
 * letters (BIGHO1, BIGHO7; YTSTANC1, YTFORWD1), so a palette carried by one
 * record does not reach the next character's frames.
 */
function samePrefix(a: string, b: string): boolean {
    return a.length >= 2 && b.length >= 2 && a.slice(0, 2) === b.slice(0, 2);
}

/** Every .GRA file of a DOS port, read with its .EXE. */
export function readDosGraphics(
    exe: Uint8Array | undefined,
    files: Map<string, Uint8Array>,
): { files: GraFile[]; warnings: string[] } {
    const warnings: string[] = [];
    const out: GraFile[] = [];
    const byName = new Map<string, Uint8Array>();
    for (const [n, b] of files) byName.set(`${baseOf(n).toUpperCase()}.GRA`, b);
    const sprites = new Map<string, GraFrame[]>();
    let palettes: GraPalette[] = [];
    let lists = new Map<string, GraPalette[]>();
    // A frame's palette from its record: .EXE offset of the palette record.
    const recordPalette = new Map<GraFrame, number>();
    const recordAt = new Map<GraFrame, number>();
    if (exe) {
        const sizes = new Map<string, number>();
        for (const [n, b] of byName) sizes.set(n, b.length);
        const table = findGraTable(exe, sizes);
        if (!table) warnings.push('No .GRA file table found in the .EXE');
        else {
            const symbols = readWatcomGlobals(exe);
            palettes = findGraPalettes(exe, table, symbols);
            const known = new Set(palettes.map((p) => p.at));
            const symbolAt = new Map(
                symbols
                    .filter((s) => s.segment === 2)
                    .map((s) => [table.dataBase + s.offset, s.name]),
            );
            lists = findGraPaletteLists(exe, table, symbols);
            for (const r of findGraSprites(exe, table, byName, symbols)) {
                const name = table.slots.get(r.slot) as string;
                const data = byName.get(name) as Uint8Array;
                const d = decodeGraSprite(data, r.offset, r.width, r.height);
                if (!d) continue;
                const list = sprites.get(name) ?? [];
                const frame: GraFrame = {
                    name: r.name,
                    width: r.width,
                    height: r.height,
                    x: r.x,
                    y: r.y,
                    offset: r.offset,
                    pixels: d.pixels,
                };
                list.push(frame);
                sprites.set(name, list);
                recordAt.set(frame, r.at);
                if (r.palette !== undefined) {
                    recordPalette.set(frame, r.palette);
                    if (!known.has(r.palette)) {
                        known.add(r.palette);
                        const colors = readGraPalette(exe, r.palette);
                        if (colors)
                            palettes.push({
                                name:
                                    symbolAt.get(r.palette) ??
                                    `${r.name} palette`,
                                colors: Uint16Array.from([0, ...colors]),
                                at: r.palette,
                            });
                    }
                }
            }
            if (!symbols.length)
                warnings.push(
                    'The .EXE has no debug names: sprites are numbered',
                );
        }
    } else
        warnings.push(
            'No .EXE beside the .GRA files: only packed pictures are read',
        );
    for (const [path, bytes] of files) {
        const name = `${baseOf(path).toUpperCase()}.GRA`;
        if (isPackedGra(bytes)) {
            try {
                out.push(readPackedGra(bytes, path));
            } catch (e) {
                warnings.push(`${path}: ${String(e)}`);
            }
            continue;
        }
        const frames = (sprites.get(name) ?? []).sort(
            (a, b) => a.offset - b.offset,
        );
        if (!frames.length) continue;
        // A background file draws with its palette list first.
        const stem = baseOf(path).toUpperCase().replace(/HDRS$/, '');
        const own = lists.get(stem) ?? [];
        const all = [...own, ...palettes];
        const byAt = new Map<number, number>();
        all.forEach((p, i) => {
            if (p.at !== undefined && !byAt.has(p.at)) byAt.set(p.at, i);
        });
        // A record that carries a palette sets it for the records after it
        // (in .EXE order) until the next one, as the arcade's headers do.
        // A frame's own record palette wins, then one named like the frame
        // (WOOD1PC1 -> WOOD_P), then the one carried from records before.
        const mine = new Map<GraFrame, number>();
        const inherited = new Map<GraFrame, number>();
        let current: number | undefined;
        let carrier = '';
        for (const f of [...frames].sort(
            (a, b) => (recordAt.get(a) ?? 0) - (recordAt.get(b) ?? 0),
        )) {
            const at = recordPalette.get(f);
            if (at !== undefined) {
                current = byAt.get(at);
                carrier = f.name.toUpperCase();
                if (current !== undefined) mine.set(f, current);
            } else if (
                current !== undefined &&
                samePrefix(carrier, f.name.toUpperCase())
            )
                inherited.set(f, current);
        }
        // Only a palette with a colour for every pixel counts.
        for (const f of frames) {
            let max = 0;
            for (const p of f.pixels) if (p > max) max = p;
            const fit = (i: number | undefined) =>
                i !== undefined && all[i].colors.length > max ? i : undefined;
            f.palette =
                fit(mine.get(f)) ??
                fit(framePalette(f.name, all)) ??
                fit(inherited.get(f));
        }
        out.push({
            file: path,
            kind: 'sprites',
            frames,
            palettes: all,
            palette: own.length ? 0 : pickGraPalette(path, frames, all),
        });
    }
    return { files: out, warnings };
}
