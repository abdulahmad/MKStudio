import { describe, expect, it } from '@rstest/core';
import {
    applyCleanSheet,
    applyIps,
    assembleChipSet,
    assembleWolfSet,
    buildIrw,
    chipPosition,
    chipToken,
    cleanSheetFor,
    Disc,
    decodeDmaControl,
    decodeFtrRuns,
    decodeGraSprite,
    decodeHeader,
    decodeLzw,
    decodeOkiAdpcm,
    detectBoard,
    encodeHeader,
    findFrameLists,
    findFtrNames,
    findIffPictures,
    findRiffWaves,
    findStrikeTable,
    fitNameMap,
    ftrRunsToPixels,
    headerPattern,
    indexFolder,
    isIrw,
    listZip,
    locateTables,
    lodImagesByLibrary,
    looksLikeWolfSet,
    nameFromSource,
    nameSoundStreams,
    parseBdb,
    parseBdd,
    parseCue,
    parseHeaderTable,
    parseIhdr,
    parseImageNameMap,
    parseIrw,
    parseLod,
    parsePlaylistFile,
    parseSoundList,
    parseSourceHeaders,
    playlistTimeline,
    readImgLibrary,
    readZipEntry,
    renderBackground,
    rgb555ToRgba,
    sameButTrack,
    sniffSectorFormat,
    tunitChipRole,
    WOLF_BANK_SIZE,
    wolfChipRole,
} from '../src/index';
import { BDB_TEXT, LOD_TEXT, makeBdd, makeImg, TABLE_TEXT } from './fixtures';

describe('LOD', () => {
    const lod = parseLod(LOD_TEXT);

    it('reads libraries and their images', () => {
        expect(lod.libraries.map((l) => l.key)).toEqual(['SHAPES', 'DOTS']);
        expect(Object.fromEntries(lodImagesByLibrary(lod))).toEqual({
            SHAPES: ['BOX01', 'BOX02', 'BOX03'],
            DOTS: ['DOT1'],
        });
    });

    it('tracks directive state per image group', () => {
        expect(lod.images[0].state).toEqual({ PPP: '6' });
        expect(lod.images[2].state).toEqual({ PPP: '6', Z: true });
    });

    it('reads the load address with a bank in place of the end', () => {
        expect(lod.images[0].address).toMatchObject({
            start: 0x2000000,
            bank: 1,
        });
        expect(lod.images[0].address?.end).toBeUndefined();
    });

    it('keeps the header layout, backgrounds and comments', () => {
        expect(lod.headerLayout).toBe(
            'SIZX:W,SIZY:W,ANIX:W,ANIY:W,SAG:L,CTRL:W,PAL:L',
        );
        expect(lod.backgrounds).toEqual(['c:\\art\\set1\\field']);
        expect(lod.items.filter((i) => i.kind === 'comment')).toHaveLength(2);
        expect(lod.warnings).toEqual([]);
    });
});

describe('image headers', () => {
    const fields = parseIhdr();

    it('round-trips a header through bytes', () => {
        const values = {
            SIZX: 31,
            SIZY: 124,
            ANIX: 26,
            ANIY: -14,
            SAG: 0xf52c4a,
            CTRL: 0x6580,
            PAL: 0x1234,
        };
        const bytes = encodeHeader(values, fields);
        expect(bytes.length).toBe(18);
        expect(decodeHeader(bytes, 0, fields)).toEqual(values);
        const short = decodeHeader(bytes, 0, fields, false);
        expect(short.PAL).toBeUndefined();
    });

    it('decodes the DMA control word', () => {
        const c = decodeDmaControl(0x6580);
        expect(c.bitsPerPixel).toBe(6);
        expect(c.compressed).toBe(true);
        expect(c.leadingMultiplier).toBe(2);
        expect(c.trailingMultiplier).toBe(2);
        expect(c.flipX).toBe(false);
        expect(decodeDmaControl(0x0010).bitsPerPixel).toBe(8);
        expect(decodeDmaControl(0x0010).flipX).toBe(true);
    });

    it('parses a table file', () => {
        const t = parseHeaderTable(TABLE_TEXT);
        expect(t.warnings).toEqual([]);
        expect(t.headers.map((h) => h.label)).toEqual(['BOX01', 'BOX02']);
        expect(t.headers[0].values).toEqual({
            SIZX: 31,
            SIZY: 124,
            ANIX: 26,
            ANIY: -14,
            SAG: 0xf52c4a,
            CTRL: 0x6580,
        });
        expect(t.headers[0].symbols).toEqual({ PAL: 'BOX_P' });
        expect(t.headers[0].hasLast).toBe(true);
        expect(t.headers[1].hasLast).toBe(false);
    });
});

describe('IRW', () => {
    const data1 = Uint8Array.of(1, 2, 3, 4, 5, 6);
    const data2 = Uint8Array.of(0xff, 0xff);
    const file = buildIrw('01/02/03', [
        { startAddress: 0x2000000, data: data1 },
        { startAddress: 0x2000030, data: data2, bank: 1 },
    ]);

    it('detects and parses records', () => {
        expect(isIrw(file)).toBe(true);
        const irw = parseIrw(file);
        expect(irw.header.version).toBe('01/02/03');
        expect(irw.header.checksumOk).toBe(true);
        expect(irw.warnings).toEqual([]);
        expect(irw.records).toHaveLength(2);
        expect(irw.records[0].startAddress).toBe(0x2000000);
        expect([...irw.records[0].data]).toEqual([...data1]);
        expect(irw.records[1].bank).toBe(1);
        for (const r of irw.records)
            expect(r.computedChecksum).toBe(r.checksum);
    });

    it('reads an unfinished record (byte count 0) as the rest of the file', () => {
        const unfinished = file.slice(0, 44 + 24 + data1.length);
        new DataView(unfinished.buffer).setUint32(44 + 4, 0, true);
        const irw = parseIrw(unfinished);
        expect(irw.records).toHaveLength(1);
        expect(irw.records[0].byteCount).toBe(data1.length);
        expect(irw.warnings).toHaveLength(1);
    });

    it('warns on a truncated record', () => {
        const irw = parseIrw(file.subarray(0, file.length - 1));
        expect(irw.records).toHaveLength(1);
        expect(irw.warnings.length).toBeGreaterThan(0);
    });
});

describe('backgrounds', () => {
    const bdb = parseBdb(BDB_TEXT);
    const bdd = parseBdd(makeBdd());

    it('parses the block file', () => {
        expect(bdb.name).toBe('FIELD');
        expect(bdb.modules.map((m) => m.name)).toEqual(['BACK', 'FRONT']);
        expect(bdb.blocks[1]).toEqual({
            flags: 0x4010,
            x: 14,
            y: 20,
            image: 0,
            palette: 1,
        });
        expect(bdb.blocks[2].image).toBe(0xa);
        expect(bdb.warnings).toEqual([]);
    });

    it('parses the data file', () => {
        expect(bdd.warnings).toEqual([]);
        expect(bdd.images.map((i) => [i.id, i.width, i.height])).toEqual([
            [0, 2, 2],
            [0xa, 1, 1],
        ]);
        expect(bdd.palettes.map((p) => p.name)).toEqual(['RED_P', 'BLUE_P']);
        expect(rgb555ToRgba(bdd.palettes[0].colors[1])).toEqual([
            255, 0, 0, 255,
        ]);
    });

    it('renders blocks with flips and transparency', () => {
        const r = renderBackground(bdb, bdd);
        expect([r.originX, r.originY, r.width, r.height]).toEqual([
            10, 20, 6, 51,
        ]);
        const px = (x: number, y: number) => [
            ...r.rgba.subarray(
                (y * r.width + x) * 4,
                (y * r.width + x) * 4 + 4,
            ),
        ];
        expect(px(0, 0)).toEqual([255, 0, 0, 255]); // block 0, pixel 1 = red
        expect(px(1, 0)).toEqual([0, 0, 0, 0]); // pixel 0 is transparent
        expect(px(5, 0)).toEqual([0, 0, 255, 255]); // block 1 flipped: pixel 1 lands on the right
        expect(px(0, 50)).toEqual([0, 0, 255, 255]);
        const front = renderBackground(bdb, bdd, { modules: ['FRONT'] });
        expect([front.width, front.height]).toEqual([1, 1]);
        const noFlip = renderBackground(bdb, bdd, { applyFlips: false });
        expect([...noFlip.rgba.subarray(4 * 4, 4 * 4 + 4)]).toEqual([
            0, 0, 255, 255,
        ]);
    });
});

describe('IMG', () => {
    it('reads a library', () => {
        const lib = readImgLibrary(makeImg(), 'TEST.IMG');
        expect(lib.images).toHaveLength(1);
        const { imageHeader, imageData } = lib.images[0];
        expect(imageHeader.name).toBe('SQUARE');
        expect([
            imageHeader.xSize,
            imageHeader.ySize,
            imageHeader.xOffset,
            imageHeader.yOffset,
        ]).toEqual([4, 2, 1, 2]);
        expect(imageHeader.palette).toBe(0);
        expect(imageData.getUint8(1)).toBe(1);
        expect(lib.palettes).toHaveLength(1);
        expect(lib.palettes[0].paletteHeader.name).toBe('GREY_P');
        expect(lib.palettes[0].paletteHeader.numberOfColors).toBe(2);
    });
});

describe('folder index', () => {
    const idx = indexFolder([
        'ART/SET1/SHAPES.IMG',
        'ART/SET2/shapes.img',
        'ART/SET2/DOTS.IMG',
        'ART/SET1/FIELD.BDB',
        'ART/SET1/FIELD.BDD',
        'ART/SET2/LONE.BDB',
        'BUILD/TEST.LOD',
        'BUILD/OUT.IRW',
        'BUILD/TEST.TBL',
        'README.TXT',
    ]);

    it('sorts files by kind', () => {
        expect(idx.byKind.img).toHaveLength(3);
        expect(idx.byKind.lod.map((e) => e.key)).toEqual(['TEST']);
        expect(idx.byKind.table).toHaveLength(1);
        expect(idx.byKind.other.map((e) => e.path)).toEqual(['README.TXT']);
    });

    it('pairs backgrounds by folder and name', () => {
        expect(idx.backgrounds.map((b) => [b.key, !!b.bdb, !!b.bdd])).toEqual([
            ['FIELD', true, true],
            ['LONE', true, false],
        ]);
    });

    it('resolves DOS paths from a LOD', () => {
        expect(idx.resolve('C:\\ART\\SET1\\SHAPES.IMG')?.path).toBe(
            'ART/SET1/SHAPES.IMG',
        );
        expect(idx.resolve('D:\\ART\\SET2\\SHAPES.IMG')?.path).toBe(
            'ART/SET2/shapes.img',
        );
        expect(idx.resolve('c:\\art\\set1\\field', 'bdb')?.path).toBe(
            'ART/SET1/FIELD.BDB',
        );
        expect(idx.resolve('C:\\NOWHERE\\MISSING.IMG')).toBeUndefined();
    });
});

describe('Wolf unit ROM sets', () => {
    const chip = (name: string, fill: number, size = 4) => ({
        name,
        bytes: Uint8Array.from({ length: size }, (_, i) => fill + i),
    });

    it('reads board positions from file names', () => {
        expect(chipPosition('game_u54.bin')).toBe(54);
        expect(chipPosition('x-u133.bin')).toBe(133);
        expect(chipPosition('notes.txt')).toBeUndefined();
        expect(wolfChipRole('a-u131.bin')).toEqual({
            kind: 'gfx',
            bank: 0,
            lane: 2,
        });
        expect(wolfChipRole('a-u110.bin')).toEqual({
            kind: 'gfx',
            bank: 5,
            lane: 3,
        });
    });

    it('interleaves program and graphics chips', () => {
        const chips = [
            chip('p-u54.bin', 0x10),
            chip('p-u63.bin', 0x20),
            chip('g-u133.bin', 0xa0),
            chip('g-u132.bin', 0xb0),
            chip('g-u131.bin', 0xc0),
            chip('g-u130.bin', 0xd0),
            chip('g-u113.bin', 0x50, 2),
        ];
        expect(looksLikeWolfSet(chips.map((c) => c.name))).toBe(true);
        const set = assembleWolfSet(chips);
        expect([...set.program]).toEqual([
            0x10, 0x20, 0x11, 0x21, 0x12, 0x22, 0x13, 0x23,
        ]);
        expect([...set.gfx.subarray(0, 8)]).toEqual([
            0xa0, 0xb0, 0xc0, 0xd0, 0xa1, 0xb1, 0xc1, 0xd1,
        ]);
        expect(set.banks).toEqual([0, 5]);
        expect(set.gfx.length).toBe(5 * WOLF_BANK_SIZE + 8);
        expect(set.gfx[5 * WOLF_BANK_SIZE]).toBe(0x50); // u113 is lane 0
        expect(set.gfx[5 * WOLF_BANK_SIZE + 3]).toBe(0); // u110 missing
        expect(set.warnings.filter((w) => w.includes('bank 5'))).toHaveLength(
            3,
        );
    });
});

describe('T unit ROM sets', () => {
    const chip = (name: string, fill: number, size = 2) => ({
        name,
        bytes: Uint8Array.from({ length: size }, (_, i) => fill + i),
    });

    it('detects the board and lays out banks by chip size', () => {
        const chips = [
            chip('game_rom_uj12.uj12', 0x10),
            chip('game_rom_ug12.ug12', 0x20),
            chip('x_ug14.ug14', 0xa0),
            chip('x_uj14.uj14', 0xb0),
            chip('x_ug19.ug19', 0xc0),
            chip('x_uj19.uj19', 0xd0),
            chip('x_ug17.ug17', 0xe0),
        ];
        const names = chips.map((c) => c.name);
        expect(detectBoard(names)).toBe('tunit');
        expect(detectBoard(['a-u54.bin', 'a-u63.bin', 'a-u133.bin'])).toBe(
            'wolf',
        );
        expect(detectBoard(['readme.txt'])).toBeUndefined();
        expect(tunitChipRole('x_uj20.uj20')).toEqual({
            kind: 'gfx',
            bank: 1,
            lane: 3,
        });
        const set = assembleChipSet('tunit', chips);
        expect([...set.program]).toEqual([0x10, 0x20, 0x11, 0x21]);
        expect([...set.gfx.subarray(0, 8)]).toEqual([
            0xa0, 0xb0, 0xc0, 0xd0, 0xa1, 0xb1, 0xc1, 0xd1,
        ]);
        expect(set.banks).toEqual([0, 2]);
        expect(set.gfx.length).toBe(2 * 8 + 8);
        expect(set.gfx[16]).toBe(0xe0);
    });
});

describe('names from image header tables', () => {
    it('finds a table in a program ROM and names its headers', () => {
        const { headers } = parseHeaderTable(TABLE_TEXT);
        const bytes = headers.flatMap((h) =>
            headerPattern(h).map((b) => b ?? 0xaa),
        );
        const program = new Uint8Array(64 + bytes.length + 16);
        program.set(bytes, 64);
        const r = locateTables(program, [
            { file: 'BOX.TBL', text: TABLE_TEXT },
        ]);
        expect(r.missing).toEqual([]);
        expect(r.tables).toEqual([{ file: 'BOX.TBL', offset: 64, count: 2 }]);
        expect(r.names.get(64)?.label).toBe('BOX01');
        // BOX01 has a palette (18 bytes), so BOX02 starts 18 bytes later.
        expect(r.names.get(82)?.label).toBe('BOX02');
    });
    it('reports a table that is not in the ROM', () => {
        const r = locateTables(new Uint8Array(256), [
            { file: 'BOX.TBL', text: TABLE_TEXT },
        ]);
        expect(r.missing).toEqual(['BOX.TBL']);
        expect(r.names.size).toBe(0);
    });
});

function makeIso(): Uint8Array {
    const iso = new Uint8Array(21 * 2048);
    const rec = (
        at: number,
        lba: number,
        size: number,
        flags: number,
        name: number[],
    ) => {
        const len = 33 + name.length + ((33 + name.length) % 2);
        iso[at] = len;
        new DataView(iso.buffer).setUint32(at + 2, lba, true);
        new DataView(iso.buffer).setUint32(at + 10, size, true);
        iso[at + 25] = flags;
        iso[at + 32] = name.length;
        iso.set(name, at + 33);
        return len;
    };
    const pvd = 16 * 2048;
    iso.set([1, 0x43, 0x44, 0x30, 0x30, 0x31, 1], pvd);
    rec(pvd + 156, 18, 2048, 2, [0]);
    let p = 18 * 2048;
    p += rec(p, 18, 2048, 2, [0]);
    p += rec(p, 18, 2048, 2, [1]);
    p += rec(
        p,
        20,
        2048,
        2,
        [...'ART'].map((c) => c.charCodeAt(0)),
    );
    p = 20 * 2048;
    p += rec(p, 20, 2048, 2, [0]);
    p += rec(p, 18, 2048, 2, [1]);
    rec(
        p,
        19,
        5,
        0,
        [...'FILE.DAT;1'].map((c) => c.charCodeAt(0)),
    );
    iso.set(
        [...'HELLO'].map((c) => c.charCodeAt(0)),
        19 * 2048,
    );
    return iso;
}

function toRaw(iso: Uint8Array, size: number, data: number): Uint8Array {
    const n = iso.length / 2048;
    const raw = new Uint8Array(n * size);
    for (let s = 0; s < n; s++)
        raw.set(iso.subarray(s * 2048, (s + 1) * 2048), s * size + data);
    return raw;
}

describe('disc images', () => {
    it('parses a cue sheet', () => {
        const t = parseCue(
            'FILE "Game (Track 01).bin" BINARY\n  TRACK 01 MODE2/2352\n    INDEX 01 00:00:00\nFILE "Game (Track 02).bin" BINARY\n  TRACK 02 AUDIO\n    INDEX 00 00:00:00\n    INDEX 01 00:02:00\n',
        );
        expect(t.map((x) => [x.file, x.type, x.start])).toEqual([
            ['Game (Track 01).bin', 'MODE2/2352', 0],
            ['Game (Track 02).bin', 'AUDIO', 150],
        ]);
    });
    for (const [label, size, data] of [
        ['iso', 2048, 0],
        ['mode 2 raw', 2352, 24],
        ['mode 1 raw', 2352, 16],
    ] as const) {
        it(`lists and reads files (${label})`, async () => {
            const img =
                size === 2048 ? makeIso() : toRaw(makeIso(), size, data);
            const read = async (o: number, n: number) => img.slice(o, o + n);
            const fmt = await sniffSectorFormat(read, img.length);
            expect(fmt).toEqual({ size, data });
            const disc = new Disc(read, fmt as { size: number; data: number });
            const files = await disc.list();
            expect(files).toEqual([{ path: 'ART/FILE.DAT', lba: 19, size: 5 }]);
            expect(
                new TextDecoder().decode(await disc.readFile(files[0])),
            ).toBe('HELLO');
        });
    }
});

describe('zip archives', () => {
    it('lists and reads stored and deflated entries', async () => {
        const { deflateRawSync } = await import('node:zlib');
        const enc = (t: string) => new TextEncoder().encode(t);
        const files = [
            { name: 'ART/A.DAT', data: enc('stored bytes'), method: 0 },
            { name: 'ART/B.DAT', data: enc('deflated '.repeat(20)), method: 8 },
            // Password protected (flag bit 0): listed as such, not read.
            { name: 'ART/C.DAT', data: enc('locked'), method: 0, flags: 1 },
        ];
        const parts: number[] = [];
        const central: number[] = [];
        const le = (n: number, w: number) =>
            Array.from({ length: w }, (_, i) => (n >>> (8 * i)) & 0xff);
        for (const f of files) {
            const body = f.method
                ? new Uint8Array(deflateRawSync(f.data))
                : f.data;
            const name = [...enc(f.name)];
            const offset = parts.length;
            parts.push(
                ...le(0x04034b50, 4),
                ...le(20, 2),
                0,
                0,
                ...le(f.method, 2),
                0,
                0,
                0,
                0,
                ...le(0, 4),
                ...le(body.length, 4),
                ...le(f.data.length, 4),
                ...le(name.length, 2),
                0,
                0,
                ...name,
                ...body,
            );
            central.push(
                ...le(0x02014b50, 4),
                ...le(20, 2),
                ...le(20, 2),
                ...le(f.flags ?? 0, 2),
                ...le(f.method, 2),
                0,
                0,
                0,
                0,
                ...le(0, 4),
                ...le(body.length, 4),
                ...le(f.data.length, 4),
                ...le(name.length, 2),
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                0,
                ...le(0, 4),
                ...le(offset, 4),
                ...name,
            );
        }
        const cdOffset = parts.length;
        const zip = new Uint8Array([
            ...parts,
            ...central,
            ...le(0x06054b50, 4),
            0,
            0,
            0,
            0,
            ...le(files.length, 2),
            ...le(files.length, 2),
            ...le(central.length, 4),
            ...le(cdOffset, 4),
            0,
            0,
        ]);
        const read = async (o: number, n: number) => zip.slice(o, o + n);
        const entries = await listZip(read, zip.length);
        expect(entries.map((e) => e.path)).toEqual([
            'ART/A.DAT',
            'ART/B.DAT',
            'ART/C.DAT',
        ]);
        expect(entries.map((e) => e.encrypted)).toEqual([false, false, true]);
        await expect(readZipEntry(read, entries[2])).rejects.toThrow(
            'password protected',
        );
        const dec = new TextDecoder();
        expect(dec.decode(await readZipEntry(read, entries[0]))).toBe(
            'stored bytes',
        );
        expect(dec.decode(await readZipEntry(read, entries[1]))).toBe(
            'deflated '.repeat(20),
        );
    });
});

describe('clean-room names', () => {
    it('names images by group and order', () => {
        const sheet = {
            game: 'Test',
            revision: '1',
            programSha1: 'ab',
            note: '',
            groups: [
                {
                    name: 'Box',
                    from: '000010',
                    to: '000030',
                    images: { '0x000030': 'Box lid' },
                },
            ],
        };
        expect(applyCleanSheet(sheet, [0x8, 0x10, 0x20, 0x30])).toEqual([
            undefined,
            { group: 'Box', name: 'Box · 1' },
            { group: 'Box', name: 'Box · 2' },
            { group: 'Box', name: 'Box lid' },
        ]);
        expect(
            cleanSheetFor('DE875E52AB8820AD032C892472F3112071491A26')?.game,
        ).toBe('Mortal Kombat 3');
    });
});

describe('strike tables', () => {
    it('finds the table by its shape and reads the boxes', () => {
        const p = new Uint8Array(4096);
        const dv = new DataView(p.buffer);
        const addr = (off: number) => 0xff800000 + off * 8;
        // 8 fighter lists of 2 strikes each, the strikes right after each list.
        const lists: number[] = [];
        let o = 1024;
        for (let f = 0; f < 8; f++) {
            lists.push(o);
            const s0 = o + 8;
            dv.setUint32(o, addr(s0), true);
            dv.setUint32(o + 4, addr(s0 + 16), true);
            for (let k = 0; k < 2; k++) {
                const at = s0 + k * 16;
                for (const [i, v] of [
                    80 + f,
                    20,
                    40 + k,
                    30,
                    1,
                    2,
                    3,
                ].entries())
                    dv.setInt16(at + i * 2, v, true);
            }
            o = s0 + 32;
        }
        // 13 entries; some fighters share a list, as the robots do.
        const order = [0, 1, 2, 3, 4, 5, 6, 7, 7, 1, 2, 3, 0];
        order.forEach((f, i) => dv.setUint32(64 + i * 4, addr(lists[f]), true));
        const t = findStrikeTable(p);
        expect(t?.offset).toBe(64);
        expect(t?.fighters.length).toBe(13);
        expect(t?.fighters[4].strikes[1]).toMatchObject({
            index: 1,
            x: 84,
            y: 20,
            width: 41,
            height: 30,
        });
    });
});

describe('sound lists', () => {
    // Made-up regions in both list layouts; addresses differ from the "ROM".
    const lst = [
        'File                    Length    Length',
        'Name        Address     bytes     frames    seconds',
        'ALPHA       0x50E10E       744        49    0:00.376  15.816   X',
        'BRAVO       0x50E3F6       976        52    0:00.399  19.551   X',
    ].join('\n');
    const loc = [
        "'U3.ROM', 0x100000,0x7400,0xA25E",
        "CHARLIE ,    0x00000E,     8398,       171, 'X -v3.50 '",
        "DELTA   ,    0x0020DC,     8398,       171, 'X -v3.25 '",
    ].join('\n');

    it('reads .LST and .LOC rows', () => {
        const r = [...parseSoundList(lst, 'a.lst'), ...parseSoundList(loc)];
        expect(r.map((x) => x.name)).toEqual([
            'ALPHA',
            'BRAVO',
            'CHARLIE',
            'DELTA',
        ]);
        expect(r[0]).toMatchObject({
            address: 0x50e10e,
            bytes: 744,
            frames: 49,
            file: 'a.lst',
        });
    });

    it('names streams by frames and stored length, unique only', () => {
        const regions = [...parseSoundList(lst), ...parseSoundList(loc)];
        const names = nameSoundStreams(
            [
                { address: 0x20e64, frames: 49, bytes: 743 },
                { address: 0x2114c, frames: 52, bytes: 975 },
                { address: 0x100000, frames: 171, bytes: 8398 },
            ],
            regions,
        );
        expect(names.get(0x20e64)?.name).toBe('ALPHA');
        expect(names.get(0x2114c)?.name).toBe('BRAVO');
        // Two regions fit: left unnamed.
        expect(names.has(0x100000)).toBe(false);
    });
});

describe('multi-piece frames', () => {
    // Program: three made-up headers at byte offsets 0x100, 0x110, 0x120, then
    // a frame list (pieces 0 and 1) and an animation list (0 and 2, which overlap).
    const program = new Uint8Array(0x200);
    const dv = new DataView(program.buffer);
    const ptr = (offset: number) => 0xff800000 + offset * 8;
    const headers = [
        { offset: 0x100, width: 20, height: 80, xOffset: 18, yOffset: -8 },
        { offset: 0x110, width: 36, height: 80, xOffset: -2, yOffset: -8 },
        { offset: 0x120, width: 30, height: 80, xOffset: 15, yOffset: -8 },
    ];
    dv.setUint32(0x40, ptr(0x100), true);
    dv.setUint32(0x44, ptr(0x110), true);
    dv.setUint32(0x48, 0, true);
    dv.setUint32(0x60, ptr(0x100), true);
    dv.setUint32(0x64, ptr(0x120), true);
    dv.setUint32(0x68, 0, true);

    it('finds frames whose pieces tile, not animations', () => {
        const { frames, frameOf } = findFrameLists(program, headers);
        expect(frames).toEqual([[0, 1]]);
        expect(frameOf.get(1)).toBe(0);
        expect(frameOf.has(2)).toBe(false);
    });
});

describe('image name maps', () => {
    const csv = [
        '# a note',
        'header_addr,header_words,width,height,name,table',
        'FF800800,7,10,20,ALPHA,A.TBL',
        'FF800900,7,12,20,BRAVO,',
        'FF800A00,7,5,5,CHARLIE,A.TBL',
    ].join('\n');

    it('reads rows as program byte offsets', () => {
        const m = parseImageNameMap(csv, 'names.csv');
        expect(m.map((x) => [x.offset, x.label, x.file])).toEqual([
            [0x100, 'ALPHA', 'A.TBL'],
            [0x120, 'BRAVO', 'names.csv'],
            [0x140, 'CHARLIE', 'A.TBL'],
        ]);
    });

    it('keeps names only for a program the map fits', () => {
        const m = parseImageNameMap(csv, 'names.csv');
        const fits = fitNameMap(
            m,
            new Map([
                [0x100, { width: 10, height: 20 }],
                [0x120, { width: 12, height: 20 }],
            ]),
        );
        expect([...fits.keys()]).toEqual([0x100, 0x120]);
        const other = fitNameMap(
            m,
            new Map([[0x100, { width: 1, height: 1 }]]),
        );
        expect(other.size).toBe(0);
    });
});

describe('DCS playlists', () => {
    const PLS = [
        'SOUNDCALLS',
        '\t0\timmed\t0',
        '\t5\timmed\t5\t; first tune',
        'END',
        'TRANSITION',
        'END',
        '; ****************************',
        '; *        Music             *',
        '; ****************************',
        "\tplaylist\t5, 0, 'Tune A; intro then loop'",
        '\t0\tsetvol\t0, 100',
        "\t0\tplay\t0, 'alpha', 1",
        '\t10\tloopstart\t0',
        "\t0\tplay\t0, 'bravo', 1",
        '\t20\tloopend',
        '\t65535\tend',
        '\tend',
        '; ****************************',
        '; *        Hits              *',
        '; ****************************',
        "\tplaylist\t6, 1, 'Hit'",
        "\t0\tplay\t1, 'charlie', 1",
        '\t0\tend',
        '\tend',
        "\tplaylist\t7, 2, 'Hit'",
        "\t0\tplay\t2, 'charlie', 1",
        '\t0\tend',
        '\tend',
        "\tplaylist\t8, 0, 'Hold'",
        "\t0\tplay\t0, 'delta', 0",
        '\t65535\tend',
        '\tend',
    ].join('\r\n');
    const frames: Record<string, number> = {
        alpha: 10,
        bravo: 20,
        charlie: 7,
        delta: 30,
    };

    it('reads calls, playlists, sections and events', () => {
        const f = parsePlaylistFile(PLS, 'x.pls');
        expect(f.calls).toEqual([
            { call: 0, kind: 'immed', playlist: 0, comment: undefined },
            { call: 5, kind: 'immed', playlist: 5, comment: 'first tune' },
        ]);
        expect(f.playlists.map((p) => [p.number, p.section])).toEqual([
            [5, 'Music'],
            [6, 'Hits'],
            [7, 'Hits'],
            [8, 'Hits'],
        ]);
        expect(f.playlists[0].description).toBe('Tune A; intro then loop');
        expect(f.playlists[0].events[1]).toMatchObject({
            wait: 0,
            op: 'play',
            args: [0, 'alpha', 1],
        });
    });

    it('lays a playlist out in time', () => {
        const f = parsePlaylistFile(PLS);
        const t = playlistTimeline(f.playlists[0], (n) => frames[n], 100);
        expect(t.loops).toBe(true);
        expect(t.length).toBe(30);
        expect(t.plays.slice(0, 3)).toEqual([
            { track: 0, region: 'alpha', start: 0, end: 10, repeat: 1 },
            { track: 0, region: 'bravo', start: 10, end: 30, repeat: 1 },
            { track: 0, region: 'bravo', start: 30, end: 50, repeat: 1 },
        ]);
        const hold = playlistTimeline(f.playlists[3], (n) => frames[n]);
        expect(hold.loops).toBe(true);
        expect(hold.length).toBe(30);
        expect(hold.plays[0].end).toBe(Number.POSITIVE_INFINITY);
        const hit = playlistTimeline(f.playlists[1], (n) => frames[n]);
        expect(hit).toMatchObject({ loops: false, length: 7, tracks: [1] });
    });

    it('spots the same playlist written for each track', () => {
        const f = parsePlaylistFile(PLS);
        expect(sameButTrack(f.playlists[1], f.playlists[2])).toBe(true);
        expect(sameButTrack(f.playlists[0], f.playlists[1])).toBe(false);
    });
});

describe('source header names', () => {
    const asm = [
        'ALPHA',
        '\t.word\t10,20,1,2',
        '\t.long\t01000000h',
        'BRAVO:\t.word 4,4,0,0',
        '\t.long 01000100h ; comment',
        'CHARLIE',
        '\t.word 4,4,0,0',
        '\t.long 01000100h',
        'NOTHDR',
        '\t.word 1,2,3',
        '\tmovi a0,a1',
    ].join('\n');
    it('reads labelled headers', () => {
        const h = parseSourceHeaders(asm, 'x.asm');
        expect(h.map((x) => x.label)).toEqual(['ALPHA', 'BRAVO', 'CHARLIE']);
        expect(h[0].values).toEqual([10, 20, 1, 2, 0x1000000]);
    });
    it('matches ROM headers by their bytes', () => {
        const prog = new Uint8Array(64);
        const v = new DataView(prog.buffer);
        const put = (o: number, w: number, h: number, sag: number) => {
            v.setUint16(o, w, true);
            v.setUint16(o + 2, h, true);
            v.setUint32(o + 8, sag, true);
        };
        put(0, 4, 4, 0x1000100);
        put(16, 4, 4, 0x1000100);
        put(32, 9, 9, 0x2000000);
        const m = nameFromSource(
            prog,
            [0, 16, 32],
            parseSourceHeaders(asm, 'x.asm'),
        );
        expect(m.get(0)?.label).toBe('BRAVO');
        expect(m.get(16)?.label).toBe('CHARLIE');
        expect(m.has(32)).toBe(false);
    });
});

describe('IPS and OKI ADPCM', () => {
    it('applies records and runs', () => {
        const enc = (s: string) => [...s].map((c) => c.charCodeAt(0));
        const patch = new Uint8Array([
            ...enc('PATCH'),
            0,
            0,
            1,
            0,
            2,
            0xaa,
            0xbb,
            0,
            0,
            6,
            0,
            0,
            0,
            3,
            0x11,
            ...enc('EOF'),
        ]);
        expect([...applyIps(new Uint8Array(8), patch)]).toEqual([
            0, 0xaa, 0xbb, 0, 0, 0, 0x11, 0x11, 0x11,
        ]);
    });
    it('finds chip numbers in names', () => {
        expect(chipToken('game_u54.ips')).toBe('u54');
        expect(chipToken('x-u2.bin')).toBe('u2');
        expect(chipToken('program.bin')).toBeUndefined();
    });
    it('decodes ADPCM nibbles', () => {
        const pcm = decodeOkiAdpcm(new Uint8Array([0x77, 0x00]));
        expect(pcm.length).toBe(4);
        expect(pcm[1]).toBeGreaterThan(pcm[0]);
        expect(pcm[0]).toBeGreaterThan(0);
    });
});

describe('DOS .GRA', () => {
    it('decodes run-coded sprites', () => {
        const codes = [
            (1 << 1) | 1, // 1 see-through
            (2 << 10) | (7 << 2) | 2, // 2 of colour 7
            (1 << 2) | 0, // 1 literal
        ];
        const bytes = new Uint8Array(16);
        const v = new DataView(bytes.buffer);
        codes.forEach((c, i) => v.setUint32(i * 4, c, true));
        bytes[12] = 9;
        const r = decodeGraSprite(bytes, 0, 4, 1);
        expect(r && [...r.pixels]).toEqual([0, 7, 7, 9]);
        expect(decodeGraSprite(bytes, 0, 2, 1)).toBeUndefined();
    });
    it('decodes GIF-style LZW', () => {
        // clear, 1, (new code 6 = "1 1"), end at 3 bits
        expect([...decodeLzw(new Uint8Array([0x8c, 0x0b]), 2, 3)]).toEqual([
            1, 1, 1,
        ]);
    });
});

describe('IFF pictures and packed WAVs', () => {
    const chunk = (t: string, body: number[]) => {
        const n = body.length;
        return [
            ...[...t].map((c) => c.charCodeAt(0)),
            (n >>> 24) & 255,
            (n >>> 16) & 255,
            (n >>> 8) & 255,
            n & 255,
            ...body,
            ...(n & 1 ? [0] : []),
        ];
    };
    it('reads a PBM inside other bytes', () => {
        const bmhd = [
            0, 2, 0, 1, 0, 0, 0, 0, 8, 0, 0, 0, 0, 0, 1, 1, 0, 2, 0, 1,
        ];
        const body = [
            ...[...'PBM '].map((c) => c.charCodeAt(0)),
            ...chunk('BMHD', bmhd),
            ...chunk('CMAP', [0, 0, 0, 255, 0, 0]),
            ...chunk('BODY', [0, 1]),
        ];
        const bytes = new Uint8Array([9, 9, ...chunk('FORM', body), 7]);
        const pics = findIffPictures(bytes);
        expect(pics.length).toBe(1);
        expect(pics[0].offset).toBe(2);
        expect([...pics[0].pixels]).toEqual([0, 1]);
        expect(pics[0].colors[1]).toBe(31 << 10);
    });
    it('splits WAVs stored back to back', () => {
        const wav = (n: number) => {
            const b = new Uint8Array(8 + n);
            b.set([...'RIFF'].map((c) => c.charCodeAt(0)));
            new DataView(b.buffer).setUint32(4, n, true);
            b.set(
                [...'WAVE'].map((c) => c.charCodeAt(0)),
                8,
            );
            return [...b];
        };
        const all = new Uint8Array([...wav(4), ...wav(10)]);
        expect(findRiffWaves(all)).toEqual([
            { start: 0, end: 12 },
            { start: 12, end: 30 },
        ]);
    });
});

describe('MK3 DOS .FTR frames', () => {
    // Bits by hand: skip 1 (0 00001), has a count (1), count 2 (0 0010),
    // colour 3 (00011), one more (101), skip 0 (0 00000), row ends (0).
    const bits = '000001' + '1' + '00010' + '00011' + '101' + '000000' + '0';
    const word = Number.parseInt(bits.padEnd(32, '0'), 2);
    const data = new Uint8Array(4);
    new DataView(data.buffer).setUint32(0, word, true);

    it('decodes runs from the bit stream', () => {
        expect([...decodeFtrRuns(data, 6, 5)]).toEqual([1, 2, 3, 4, 0, 0]);
    });

    it('lays runs out as rows, 0 see-through', () => {
        const px = ftrRunsToPixels(Uint8Array.from([1, 2, 3, 4, 0, 0]), 3, 1);
        expect([...px]).toEqual([0, 4, 5]);
    });

    it('finds the .FTR name list in 13-byte slots', () => {
        const text = 'xx\0AAA.FTR\0\0\0\0\0\0BB.FTR\0\0\0\0\0\0\0yy';
        const bytes = Uint8Array.from(text, (c) => c.charCodeAt(0));
        expect(findFtrNames([{ base: 0, bytes }])).toEqual([
            'AAA.FTR',
            'BB.FTR',
        ]);
    });
});
