/**
 * ZIP archives (PKZIP 2: stored or deflated), read from the central
 * directory, a range at a time. Deflate uses the platform's
 * DecompressionStream('deflate-raw').
 */
import type { ReadAt } from './disc';

export interface ZipEntry {
    path: string;
    method: number;
    compressedSize: number;
    size: number;
    /** Offset of the local file header. */
    offset: number;
    /** Password protected (general purpose flag bit 0): can't be read. */
    encrypted: boolean;
}

const u16 = (b: Uint8Array, at: number) => b[at] | (b[at + 1] << 8);
const u32 = (b: Uint8Array, at: number) =>
    (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0;

export async function listZip(
    read: ReadAt,
    fileSize: number,
): Promise<ZipEntry[]> {
    // End of central directory: last 22 bytes plus up to 64 KB of comment.
    const tail = Math.min(fileSize, 22 + 0xffff);
    const end = await read(fileSize - tail, tail);
    let eocd = -1;
    for (let i = end.length - 22; i >= 0; i--)
        if (u32(end, i) === 0x06054b50) {
            eocd = i;
            break;
        }
    if (eocd < 0) throw new Error('not a zip file (no end record)');
    const count = u16(end, eocd + 10);
    const cdSize = u32(end, eocd + 12);
    const cdOffset = u32(end, eocd + 16);
    const cd = await read(cdOffset, cdSize);
    const out: ZipEntry[] = [];
    let p = 0;
    for (let n = 0; n < count && p + 46 <= cd.length; n++) {
        if (u32(cd, p) !== 0x02014b50) throw new Error('bad central directory');
        const flags = u16(cd, p + 8);
        const method = u16(cd, p + 10);
        const compressedSize = u32(cd, p + 20);
        const size = u32(cd, p + 24);
        const nameLen = u16(cd, p + 28);
        const extraLen = u16(cd, p + 30);
        const commentLen = u16(cd, p + 32);
        const offset = u32(cd, p + 42);
        const path = String.fromCharCode(
            ...cd.subarray(p + 46, p + 46 + nameLen),
        ).replace(/\\/g, '/');
        p += 46 + nameLen + extraLen + commentLen;
        if (path.endsWith('/')) continue;
        out.push({
            path,
            method,
            compressedSize,
            size,
            offset,
            encrypted: (flags & 1) !== 0,
        });
    }
    return out;
}

async function inflateRaw(data: Uint8Array): Promise<Uint8Array> {
    const stream = new Blob([data as Uint8Array<ArrayBuffer>])
        .stream()
        .pipeThrough(new DecompressionStream('deflate-raw'));
    return new Uint8Array(await new Response(stream).arrayBuffer());
}

export async function readZipEntry(
    read: ReadAt,
    e: ZipEntry,
): Promise<Uint8Array> {
    if (e.encrypted) throw new Error(`${e.path}: password protected`);
    const head = await read(e.offset, 30);
    if (u32(head, 0) !== 0x04034b50)
        throw new Error(`${e.path}: bad local header`);
    const start = e.offset + 30 + u16(head, 26) + u16(head, 28);
    const data = await read(start, e.compressedSize);
    if (e.method === 0) return data;
    if (e.method === 8) return inflateRaw(data);
    throw new Error(
        `${e.path}: compression method ${e.method} is not supported`,
    );
}
