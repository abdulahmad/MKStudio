/**
 * IFF pictures (Deluxe Paint's "PBM " chunky and "ILBM" planar forms), as
 * the MK3 DOS port keeps its full-screen pictures: several FORMs stored one
 * after another inside a bigger data file.
 */

export interface IffPicture {
    /** Byte offset of the FORM in the file. */
    offset: number;
    width: number;
    height: number;
    /** One palette index per pixel. */
    pixels: Uint8Array;
    /** 15-bit colours (0RRRRRGGGGGBBBBB) from the CMAP chunk. */
    colors: Uint16Array;
}

function tag(b: Uint8Array, p: number): string {
    return String.fromCharCode(b[p], b[p + 1], b[p + 2], b[p + 3]);
}

/** ByteRun1 (PackBits) into `out`; returns bytes read. */
function unpackBits(src: Uint8Array, p: number, out: Uint8Array): number {
    const start = p;
    let n = 0;
    while (n < out.length && p < src.length) {
        const c = src[p++];
        if (c < 128) {
            const len = Math.min(c + 1, out.length - n);
            out.set(src.subarray(p, p + len), n);
            p += c + 1;
            n += len;
        } else if (c > 128) {
            const len = Math.min(257 - c, out.length - n);
            out.fill(src[p++], n, n + len);
            n += len;
        }
    }
    return p - start;
}

/** How many bytes a ByteRun1 stream unpacks to. */
function countUnpacked(src: Uint8Array): number {
    let n = 0;
    let p = 0;
    while (p < src.length) {
        const c = src[p++];
        if (c < 128) {
            n += c + 1;
            p += c + 1;
        } else if (c > 128) {
            n += 257 - c;
            p++;
        }
    }
    return n;
}

/** Reads the FORM at `offset`; undefined if it is not a picture. */
export function readIffPicture(
    bytes: Uint8Array,
    offset: number,
): IffPicture | undefined {
    if (tag(bytes, offset) !== 'FORM') return undefined;
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const size = v.getUint32(offset + 4, false);
    const kind = tag(bytes, offset + 8);
    if (kind !== 'PBM ' && kind !== 'ILBM') return undefined;
    const end = Math.min(bytes.length, offset + 8 + size);
    let p = offset + 12;
    let width = 0;
    let height = 0;
    let planes = 8;
    let compression = 0;
    let colors = new Uint16Array(0);
    let body: { at: number; size: number } | undefined;
    while (p + 8 <= end) {
        const t = tag(bytes, p);
        const n = v.getUint32(p + 4, false);
        const at = p + 8;
        if (t === 'BMHD') {
            width = v.getUint16(at, false);
            height = v.getUint16(at + 2, false);
            planes = bytes[at + 8];
            compression = bytes[at + 10];
        } else if (t === 'CMAP') {
            const count = Math.floor(n / 3);
            colors = new Uint16Array(count);
            for (let i = 0; i < count; i++) {
                const r = bytes[at + i * 3] >> 3;
                const g = bytes[at + i * 3 + 1] >> 3;
                const b = bytes[at + i * 3 + 2] >> 3;
                colors[i] = (r << 10) | (g << 5) | b;
            }
        } else if (t === 'BODY') body = { at, size: n };
        p = at + n + (n & 1);
    }
    if (!width || !height || !body || width > 2048 || height > 2048)
        return undefined;
    const pixels = new Uint8Array(width * height);
    const src = bytes.subarray(body.at, body.at + body.size);
    if (kind === 'PBM ') {
        // Rows are padded to an even width.
        const rowBytes = width + (width & 1);
        const row = new Uint8Array(rowBytes);
        let q = 0;
        for (let y = 0; y < height; y++) {
            if (compression === 1) q += unpackBits(src, q, row);
            else {
                row.set(src.subarray(q, q + rowBytes));
                q += rowBytes;
            }
            pixels.set(row.subarray(0, width), y * width);
        }
    } else {
        // Rows of each plane, interleaved; the packing may run across plane
        // and row ends, so the whole body is unpacked first.
        let rowBytes = ((width + 15) >> 4) * 2;
        let plain = new Uint8Array(rowBytes * planes * height);
        let got = plain.length;
        if (compression === 1) {
            unpackBits(src, 0, plain);
            got = countUnpacked(src);
        } else plain.set(src.subarray(0, plain.length));
        // Some writers pad plane rows to bytes, not words (MK3 DOS).
        const byteRows = ((width + 7) >> 3) * planes * height;
        if (got >= byteRows && got < plain.length) {
            rowBytes = (width + 7) >> 3;
            plain = plain.subarray(0, byteRows);
        }
        for (let y = 0; y < height; y++)
            for (let b = 0; b < planes; b++) {
                const row = (y * planes + b) * rowBytes;
                for (let x = 0; x < width; x++)
                    if (plain[row + (x >> 3)] & (0x80 >> (x & 7)))
                        pixels[y * width + x] |= 1 << b;
            }
    }
    return { offset, width, height, pixels, colors };
}

/** Every IFF picture inside a file (FORMs found anywhere in it). */
export function findIffPictures(bytes: Uint8Array): IffPicture[] {
    const out: IffPicture[] = [];
    for (let p = 0; p + 12 <= bytes.length; p++) {
        if (bytes[p] !== 0x46 || tag(bytes, p) !== 'FORM') continue;
        try {
            const pic = readIffPicture(bytes, p);
            if (pic) out.push(pic);
        } catch {
            // not a picture after all
        }
    }
    return out;
}

/** Splits files that hold RIFF WAVE files one after another. */
export function findRiffWaves(
    bytes: Uint8Array,
): { start: number; end: number }[] {
    const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const out: { start: number; end: number }[] = [];
    for (let p = 0; p + 12 <= bytes.length; p++) {
        if (bytes[p] !== 0x52 || tag(bytes, p) !== 'RIFF') continue;
        if (tag(bytes, p + 8) !== 'WAVE') continue;
        const end = Math.min(bytes.length, p + 8 + v.getUint32(p + 4, true));
        out.push({ start: p, end });
        p = end - 1;
    }
    return out;
}
