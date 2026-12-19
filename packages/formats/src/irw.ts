/**
 * IRW files: the raw image data the image loader writes instead of sending
 * it to the target board. Little-endian, 16-bit ints (DOS tool chain).
 *
 * File header, 44 bytes:
 *   char  version[32]   version string of the tool that wrote it
 *   u16   verChecksum   sum of the version string's bytes
 *   u16   magic         0x64
 *   u32   spare1, spare2
 *
 * Then records until the end of the file, each a 24-byte header and data:
 *   u32 startAddress    load address (bit address in graphics memory)
 *   u32 byteCount       bytes of data after this header
 *   u32 checksum        32-bit sum of the data's 16-bit words
 *   u16 interleave      4 in every known file
 *   u16 skipBytes
 *   i16 bank
 *   i16 spare1
 *   i32 spare2
 */

import { latin1, toBytes } from './text';

export const IRW_MAGIC = 0x64;
export const IRW_HEADER_SIZE = 44;
export const IRW_RECORD_HEADER_SIZE = 24;

export interface IrwHeader {
    version: string;
    verChecksum: number;
    magic: number;
    /** Whether verChecksum matches the version string. */
    checksumOk: boolean;
}

export interface IrwRecord {
    /** Offset of the record header in the file. */
    fileOffset: number;
    startAddress: number;
    byteCount: number;
    checksum: number;
    /** Sum of the data's 16-bit little-endian words, mod 2^32. */
    computedChecksum: number;
    interleave: number;
    skipBytes: number;
    bank: number;
    data: Uint8Array;
}

export interface IrwFile {
    header: IrwHeader;
    records: IrwRecord[];
    warnings: string[];
}

export function isIrw(input: ArrayBufferLike | ArrayBufferView): boolean {
    const bytes = toBytes(input);
    if (bytes.length < IRW_HEADER_SIZE) return false;
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    return view.getUint16(34, true) === IRW_MAGIC;
}

export function wordSum(data: Uint8Array): number {
    let sum = 0;
    const end = data.length & ~1;
    for (let i = 0; i < end; i += 2) {
        sum = (sum + (data[i] | (data[i + 1] << 8))) >>> 0;
    }
    if (data.length & 1) sum = (sum + data[end]) >>> 0;
    return sum;
}

export function parseIrw(input: ArrayBufferLike | ArrayBufferView): IrwFile {
    const bytes = toBytes(input);
    if (bytes.length < IRW_HEADER_SIZE) {
        throw new Error('IRW file is shorter than its header');
    }
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    let nul = 0;
    while (nul < 32 && bytes[nul] !== 0) nul++;
    const version = latin1(bytes, 0, nul);
    let sum = 0;
    for (let i = 0; i < nul; i++) sum += bytes[i];
    const verChecksum = view.getUint16(32, true);
    const magic = view.getUint16(34, true);
    const header: IrwHeader = {
        version,
        verChecksum,
        magic,
        checksumOk: (sum & 0xffff) === verChecksum,
    };
    const warnings: string[] = [];
    if (magic !== IRW_MAGIC) {
        warnings.push(`magic is 0x${magic.toString(16)}, expected 0x64`);
    }

    const records: IrwRecord[] = [];
    let pos = IRW_HEADER_SIZE;
    while (pos + IRW_RECORD_HEADER_SIZE <= bytes.length) {
        let byteCount = view.getUint32(pos + 4, true);
        const dataStart = pos + IRW_RECORD_HEADER_SIZE;
        if (byteCount === 0 && dataStart < bytes.length) {
            // The writer fills in the count when a record ends; a count of 0
            // with data after it is a file whose writer never finished.
            byteCount = bytes.length - dataStart;
            warnings.push(
                `record at 0x${pos.toString(16)} has a byte count of 0; reading the rest of the file (${byteCount} bytes) as its data`,
            );
        }
        if (dataStart + byteCount > bytes.length) {
            warnings.push(
                `record at 0x${pos.toString(16)} claims ${byteCount} bytes, file has ${bytes.length - dataStart}`,
            );
            break;
        }
        const data = bytes.subarray(dataStart, dataStart + byteCount);
        records.push({
            fileOffset: pos,
            startAddress: view.getUint32(pos, true),
            byteCount,
            checksum: view.getUint32(pos + 8, true),
            computedChecksum: wordSum(data),
            interleave: view.getUint16(pos + 12, true),
            skipBytes: view.getUint16(pos + 14, true),
            bank: view.getInt16(pos + 16, true),
            data,
        });
        pos = dataStart + byteCount;
    }
    if (pos !== bytes.length) {
        warnings.push(
            `${bytes.length - pos} trailing bytes after the last record`,
        );
    }
    return { header, records, warnings };
}

/** Writes an IRW file. Used by tests and by tools that rebuild one. */
export function buildIrw(
    version: string,
    records: {
        startAddress: number;
        data: Uint8Array;
        bank?: number;
        interleave?: number;
    }[],
): Uint8Array {
    const total =
        IRW_HEADER_SIZE +
        records.reduce((n, r) => n + IRW_RECORD_HEADER_SIZE + r.data.length, 0);
    const out = new Uint8Array(total);
    const view = new DataView(out.buffer);
    let sum = 0;
    for (let i = 0; i < version.length && i < 31; i++) {
        out[i] = version.charCodeAt(i) & 0xff;
        sum += out[i];
    }
    view.setUint16(32, sum & 0xffff, true);
    view.setUint16(34, IRW_MAGIC, true);
    let pos = IRW_HEADER_SIZE;
    for (const r of records) {
        view.setUint32(pos, r.startAddress >>> 0, true);
        view.setUint32(pos + 4, r.data.length, true);
        view.setUint32(pos + 8, wordSum(r.data), true);
        view.setUint16(pos + 12, r.interleave ?? 4, true);
        view.setUint16(pos + 14, 0, true);
        view.setInt16(pos + 16, r.bank ?? 0, true);
        out.set(r.data, pos + IRW_RECORD_HEADER_SIZE);
        pos += IRW_RECORD_HEADER_SIZE + r.data.length;
    }
    return out;
}
