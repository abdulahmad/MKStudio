/**
 * Export frame (PNG) and Export all (ZIP), as in NHL9X Studio. A picture is
 * saved at 1:1 with transparent holes; a ZIP is stored (not compressed), which
 * keeps the writer tiny and PNGs barely shrink anyway.
 */
import type { Placed } from './draw';

export async function pngOf(image: ImageData): Promise<Blob> {
    const c = document.createElement('canvas');
    c.width = image.width;
    c.height = image.height;
    c.getContext('2d')?.putImageData(image, 0, 0);
    return new Promise((resolve, reject) =>
        c.toBlob(
            (b) => (b ? resolve(b) : reject(new Error('PNG failed'))),
            'image/png',
        ),
    );
}

export function saveBlob(name: string, blob: Blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

/** A file name safe on Windows and macOS. */
export function safeName(name: string): string {
    return (
        name.replace(/[\\/:*?"<>|\s]+/g, '_').replace(/^_+|_+$/g, '') || 'image'
    );
}

export async function savePng(name: string, placed: Placed | undefined) {
    if (!placed) return;
    saveBlob(`${safeName(name)}.png`, await pngOf(placed.image));
}

let crcTable: Uint32Array | undefined;
function crc32(bytes: Uint8Array): number {
    if (!crcTable) {
        crcTable = new Uint32Array(256);
        for (let n = 0; n < 256; n++) {
            let c = n;
            for (let k = 0; k < 8; k++)
                c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
            crcTable[n] = c >>> 0;
        }
    }
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
}

/** A stored ZIP of the files, in order. */
export function zipStore(files: { name: string; data: Uint8Array }[]): Blob {
    const enc = new TextEncoder();
    const parts: Uint8Array[] = [];
    const central: Uint8Array[] = [];
    let offset = 0;
    for (const f of files) {
        const name = enc.encode(f.name);
        const crc = crc32(f.data);
        const local = new DataView(new ArrayBuffer(30));
        local.setUint32(0, 0x04034b50, true);
        local.setUint16(4, 20, true);
        local.setUint16(6, 0x0800, true);
        local.setUint32(14, crc, true);
        local.setUint32(18, f.data.length, true);
        local.setUint32(22, f.data.length, true);
        local.setUint16(26, name.length, true);
        parts.push(new Uint8Array(local.buffer), name, f.data);
        const cd = new DataView(new ArrayBuffer(46));
        cd.setUint32(0, 0x02014b50, true);
        cd.setUint16(4, 20, true);
        cd.setUint16(6, 20, true);
        cd.setUint16(8, 0x0800, true);
        cd.setUint32(16, crc, true);
        cd.setUint32(20, f.data.length, true);
        cd.setUint32(24, f.data.length, true);
        cd.setUint16(28, name.length, true);
        cd.setUint32(42, offset, true);
        central.push(new Uint8Array(cd.buffer), name);
        offset += 30 + name.length + f.data.length;
    }
    const cdSize = central.reduce((n, p) => n + p.length, 0);
    const end = new DataView(new ArrayBuffer(22));
    end.setUint32(0, 0x06054b50, true);
    end.setUint16(8, files.length, true);
    end.setUint16(10, files.length, true);
    end.setUint32(12, cdSize, true);
    end.setUint32(16, offset, true);
    return new Blob(
        [...parts, ...central, new Uint8Array(end.buffer)] as BlobPart[],
        { type: 'application/zip' },
    );
}

/** Saves every picture as a PNG in one ZIP, numbered in order. */
export async function saveZip(
    zipName: string,
    items: { name: string; placed: Placed | undefined }[],
) {
    const files: { name: string; data: Uint8Array }[] = [];
    const used = new Set<string>();
    const width = String(items.length).length;
    for (let i = 0; i < items.length; i++) {
        const it = items[i];
        if (!it.placed) continue;
        let name = `${String(i + 1).padStart(width, '0')}_${safeName(it.name)}.png`;
        while (used.has(name)) name = name.replace(/\.png$/, '_.png');
        used.add(name);
        const blob = await pngOf(it.placed.image);
        files.push({ name, data: new Uint8Array(await blob.arrayBuffer()) });
    }
    if (files.length) saveBlob(`${safeName(zipName)}.zip`, zipStore(files));
}
