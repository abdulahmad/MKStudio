/** Small helpers for the mixed ASCII/binary files of the TMS34010 tool chain. */

export type Bytes = Uint8Array;

export function toBytes(input: ArrayBufferLike | ArrayBufferView): Bytes {
    if (ArrayBuffer.isView(input)) {
        return new Uint8Array(input.buffer, input.byteOffset, input.byteLength);
    }
    return new Uint8Array(input);
}

/** Decodes bytes as Latin-1 (DOS files are 8-bit; nothing here is UTF-8). */
export function latin1(bytes: Bytes, start = 0, end = bytes.length): string {
    let s = '';
    for (let i = start; i < end; i++) s += String.fromCharCode(bytes[i]);
    return s;
}

/** Reads one LF-terminated line starting at `pos`, dropping a trailing CR. */
export function readLine(
    bytes: Bytes,
    pos: number,
): { line: string; next: number } {
    let end = pos;
    while (end < bytes.length && bytes[end] !== 0x0a) end++;
    let lineEnd = end;
    if (lineEnd > pos && bytes[lineEnd - 1] === 0x0d) lineEnd--;
    return {
        line: latin1(bytes, pos, lineEnd),
        next: Math.min(end + 1, bytes.length),
    };
}

export function splitLines(text: string): string[] {
    return text.split(/\r?\n/);
}

export function textOf(
    input: string | ArrayBufferLike | ArrayBufferView,
): string {
    return typeof input === 'string' ? input : latin1(toBytes(input));
}

/** Last path component of a DOS or POSIX path, as written. */
export function baseName(path: string): string {
    const parts = path.split(/[\\/]/);
    return parts[parts.length - 1];
}

/** Base name without extension, upper-cased, for case-insensitive matching. */
export function stemKey(path: string): string {
    return baseName(path)
        .replace(/\.[^.]*$/, '')
        .toUpperCase();
}

export function extOf(path: string): string {
    const m = /\.([^.\\/]*)$/.exec(path);
    return m ? m[1].toUpperCase() : '';
}
