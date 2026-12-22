/**
 * IPS patches, as ROM hacks ship them (UMK3+ ships its program and sound
 * changes as one .ips per chip). Records: 3-byte offset, 2-byte size, data;
 * size 0 is a run (2-byte count, 1 byte value). Ends at "EOF", optionally
 * followed by a 3-byte truncation size.
 */

export function isIps(bytes: Uint8Array): boolean {
    return (
        bytes.length >= 8 &&
        String.fromCharCode(
            bytes[0],
            bytes[1],
            bytes[2],
            bytes[3],
            bytes[4],
        ) === 'PATCH'
    );
}

export function applyIps(rom: Uint8Array, patch: Uint8Array): Uint8Array {
    if (!isIps(patch)) throw new Error('not an IPS patch');
    let out = rom.slice();
    const grow = (n: number) => {
        if (n <= out.length) return;
        const bigger = new Uint8Array(n);
        bigger.set(out);
        out = bigger;
    };
    let p = 5;
    while (p + 3 <= patch.length) {
        const off = (patch[p] << 16) | (patch[p + 1] << 8) | patch[p + 2];
        if (off === 0x454f46 && p + 3 >= patch.length - 3) {
            // "EOF", then maybe a size to cut the file to.
            if (p + 6 === patch.length) {
                const size =
                    (patch[p + 3] << 16) | (patch[p + 4] << 8) | patch[p + 5];
                out = out.slice(0, size);
            }
            return out;
        }
        p += 3;
        const size = (patch[p] << 8) | patch[p + 1];
        p += 2;
        if (size === 0) {
            const count = (patch[p] << 8) | patch[p + 1];
            const value = patch[p + 2];
            p += 3;
            grow(off + count);
            out.fill(value, off, off + count);
        } else {
            if (p + size > patch.length) throw new Error('IPS record past end');
            grow(off + size);
            out.set(patch.subarray(p, p + size), off);
            p += size;
        }
    }
    throw new Error('IPS patch has no EOF');
}

/** The chip a file name is for (u54, u2...), or undefined. */
export function chipToken(fileName: string): string | undefined {
    let found: string | undefined;
    for (const m of fileName.toLowerCase().matchAll(/u(\d{1,3})(?=[._-]|$)/g))
        found = `u${m[1]}`;
    return found;
}
