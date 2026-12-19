/**
 * Synthetic fixtures. Every byte here is made up for the tests; none comes
 * from a game.
 */

function ascii(s: string): Uint8Array {
    return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function concat(...parts: Uint8Array[]): Uint8Array {
    const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
    let pos = 0;
    for (const p of parts) {
        out.set(p, pos);
        pos += p.length;
    }
    return out;
}

export const LOD_TEXT = [
    '***> 2000000,1',
    'IHDR SIZX:W,SIZY:W,ANIX:W,ANIY:W,SAG:L,CTRL:W,PAL:L',
    '; a comment',
    'ASM> TEST.TBL',
    'PPP> 6',
    'C:\\ART\\SET1\\SHAPES.IMG',
    '---> BOX01,BOX02',
    '---> BOX03',
    'ZON>',
    'D:\\ART\\SET2\\DOTS.IMG',
    '---> DOT1',
    'ZOF>',
    ';FRM> HIDDEN',
    'BBB> c:\\art\\set1\\field',
    'GLO> TEST.GLO',
    '',
].join('\r\n');

export const TABLE_TEXT = [
    '\t.DATA',
    'BOX01:',
    '\t.word   31,124,26,-14',
    '\t.long   0f52c4aH',
    '\t.word   06580H',
    '\t.long   BOX_P',
    'BOX02:',
    '\t.word   4,2,-1,0',
    '\t.long   0100H',
    '\t.word   08080H',
    '',
].join('\n');

/** A 2-module, 3-block background with two images and two palettes. */
export const BDB_TEXT = [
    'FIELD 400 300 255 2 2 3',
    'BACK 0 200 0 50',
    'FRONT 0 200 60 120',
    '4000 10 20 0 0',
    '4010 14 20 0 1',
    '4000 10 70 A 1',
    '',
].join('\n');

export function makeBdd(): Uint8Array {
    // image 0: 2x2, pixels 1,0 / 2,1 ; image 0xA: 1x1, pixel 1
    return concat(
        ascii('2\n'),
        ascii('0 2 2 1\n'),
        Uint8Array.of(1, 0, 2, 1),
        ascii('A 1 1 1\n'),
        Uint8Array.of(1),
        ascii('RED_P 3\n'),
        Uint8Array.of(0, 0, 0x00, 0x7c, 0xe0, 0x03), // 0, red, green
        ascii('BLUE_P 2\n'),
        Uint8Array.of(0, 0, 0x1f, 0x00), // 0, blue
    );
}

/**
 * A minimal IMG library (format 0xabcd, version 0x634): one 4x2 image and
 * one 2-colour palette, no sequences or scripts.
 */
export function makeImg(): ArrayBuffer {
    const header = 28;
    const imageHeader = 50;
    const paletteHeader = 26;
    const pixelsAt = header;
    const pixels = Uint8Array.of(0, 1, 1, 0, 1, 0, 0, 1);
    const colorsAt = pixelsAt + pixels.length;
    const colors = Uint8Array.of(0, 0, 0xff, 0x7f);
    const tableAt = colorsAt + colors.length;
    const total = tableAt + imageHeader + paletteHeader;
    const buf = new ArrayBuffer(total);
    const u8 = new Uint8Array(buf);
    const v = new DataView(buf);
    v.setUint16(0, 1, true); // images
    v.setUint16(2, 1 + 3, true); // palettes (+3 defaults)
    v.setUint32(4, tableAt, true);
    v.setUint16(8, 0x634, true);
    v.setUint16(10, 0, true); // sequences
    v.setUint16(12, 0, true); // scripts
    v.setUint16(14, 0, true); // damage tables
    v.setUint16(16, 0xabcd, true);
    u8.set([0xff, 0xff, 0xff, 0xff], 18);
    u8.set(pixels, pixelsAt);
    u8.set(colors, colorsAt);
    let p = tableAt;
    u8.set(ascii('SQUARE'), p);
    v.setInt16(p + 18, 1, true); // xOffset
    v.setInt16(p + 20, 2, true); // yOffset
    v.setUint16(p + 22, 4, true); // xSize
    v.setUint16(p + 24, 2, true); // ySize
    v.setInt16(p + 26, 0 + 3, true); // palette
    v.setInt32(p + 28, pixelsAt, true);
    p += imageHeader;
    u8.set(ascii('GREY_P'), p);
    u8[p + 11] = 8; // bits per pixel
    v.setInt16(p + 12, 2, true); // colours
    v.setInt32(p + 14, colorsAt, true);
    return buf;
}
