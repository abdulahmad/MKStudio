/**
 * CD images: .iso (2048-byte sectors), raw .bin/.img (2352 or 2336), and
 * .cue sheets. Lists the ISO 9660 file system of the first data track and
 * reads files out of it, a range at a time, so a 700 MB disc is never read whole.
 */

/** Reads `length` bytes at `offset` of one image file. */
export type ReadAt = (offset: number, length: number) => Promise<Uint8Array>;

export interface SectorFormat {
    /** Bytes per sector in the image file. */
    size: number;
    /** Where the 2048 user bytes start inside each sector. */
    data: number;
}

export const SECTOR_ISO: SectorFormat = { size: 2048, data: 0 };
export const SECTOR_MODE1_RAW: SectorFormat = { size: 2352, data: 16 };
export const SECTOR_MODE2_RAW: SectorFormat = { size: 2352, data: 24 };
export const SECTOR_MODE2_2336: SectorFormat = { size: 2336, data: 8 };

export interface CueTrack {
    number: number;
    file: string;
    /** MODE1/2048, MODE1/2352, MODE2/2352, MODE2/2336, AUDIO, … */
    type: string;
    /** INDEX 01 in sectors from the start of its file. */
    start: number;
}

export function parseCue(text: string): CueTrack[] {
    const tracks: CueTrack[] = [];
    let file = '';
    let current: CueTrack | undefined;
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.trim();
        let m = /^FILE\s+"([^"]+)"/i.exec(line) ?? /^FILE\s+(\S+)/i.exec(line);
        if (m) {
            file = m[1];
            continue;
        }
        m = /^TRACK\s+(\d+)\s+(\S+)/i.exec(line);
        if (m) {
            current = {
                number: Number(m[1]),
                file,
                type: m[2].toUpperCase(),
                start: 0,
            };
            tracks.push(current);
            continue;
        }
        m = /^INDEX\s+0?1\s+(\d+):(\d+):(\d+)/i.exec(line);
        if (m && current)
            current.start =
                (Number(m[1]) * 60 + Number(m[2])) * 75 + Number(m[3]);
    }
    return tracks;
}

export function sectorFormatOf(trackType: string): SectorFormat | undefined {
    switch (trackType.toUpperCase()) {
        case 'MODE1/2048':
            return SECTOR_ISO;
        case 'MODE1/2352':
            return SECTOR_MODE1_RAW;
        case 'MODE2/2352':
            return SECTOR_MODE2_RAW;
        case 'MODE2/2336':
            return SECTOR_MODE2_2336;
        default:
            return undefined;
    }
}

const CD001 = [0x43, 0x44, 0x30, 0x30, 0x31];

function isPvd(b: Uint8Array): boolean {
    return b[0] === 1 && CD001.every((c, i) => b[1 + i] === c);
}

/** Finds the sector layout of an image by looking for the volume descriptor. */
export async function sniffSectorFormat(
    read: ReadAt,
    fileSize: number,
): Promise<SectorFormat | undefined> {
    for (const f of [
        SECTOR_ISO,
        SECTOR_MODE2_RAW,
        SECTOR_MODE1_RAW,
        SECTOR_MODE2_2336,
    ]) {
        const at = 16 * f.size + f.data;
        if (at + 8 > fileSize) continue;
        if (isPvd(await read(at, 8))) return f;
    }
    return undefined;
}

export interface DiscFile {
    /** Path on the disc, '/'-separated, version suffix (;1) removed. */
    path: string;
    lba: number;
    size: number;
}

export class Disc {
    constructor(
        readonly read: ReadAt,
        readonly format: SectorFormat,
        /** Sector of the track's start inside the file (from the cue). */
        readonly base = 0,
    ) {}

    /** Reads user data: `count` bytes starting at byte `offset` of sector `lba`. */
    async readData(lba: number, offset: number, count: number) {
        const out = new Uint8Array(count);
        const { size, data } = this.format;
        if (size === 2048) {
            const b = await this.read((this.base + lba) * 2048 + offset, count);
            out.set(b);
            return out;
        }
        let done = 0;
        let sector = lba + Math.floor(offset / 2048);
        let within = offset % 2048;
        // Read in runs of up to 256 sectors and strip the headers.
        while (done < count) {
            const want = Math.min(
                256,
                Math.ceil((within + count - done) / 2048),
            );
            const raw = await this.read(
                (this.base + sector) * size,
                want * size,
            );
            for (let s = 0; s < want && done < count; s++) {
                const from = s * size + data + within;
                const n = Math.min(2048 - within, count - done);
                out.set(raw.subarray(from, from + n), done);
                done += n;
                within = 0;
            }
            sector += want;
        }
        return out;
    }

    /** Lists every file under the root directory. */
    async list(): Promise<DiscFile[]> {
        const pvd = await this.readData(16, 0, 2048);
        if (!isPvd(pvd)) throw new Error('no ISO 9660 volume descriptor');
        const root = pvd.subarray(156, 156 + 34);
        const out: DiscFile[] = [];
        const seen = new Set<number>();
        const walk = async (lba: number, size: number, prefix: string) => {
            if (seen.has(lba)) return;
            seen.add(lba);
            const dir = await this.readData(lba, 0, size);
            let p = 0;
            while (p < dir.length) {
                const len = dir[p];
                if (len === 0) {
                    p = (Math.floor(p / 2048) + 1) * 2048; // next sector
                    continue;
                }
                const rec = dir.subarray(p, p + len);
                p += len;
                const extent = u32le(rec, 2);
                const dataLen = u32le(rec, 10);
                const flags = rec[25];
                const nameLen = rec[32];
                const nameBytes = rec.subarray(33, 33 + nameLen);
                if (nameLen === 1 && (nameBytes[0] === 0 || nameBytes[0] === 1))
                    continue; // . and ..
                let name = String.fromCharCode(...nameBytes).replace(
                    /;\d+$/,
                    '',
                );
                if (name.endsWith('.')) name = name.slice(0, -1);
                const path = prefix ? `${prefix}/${name}` : name;
                if (flags & 2) await walk(extent, dataLen, path);
                else out.push({ path, lba: extent, size: dataLen });
            }
        };
        await walk(u32le(root, 2), u32le(root, 10), '');
        return out;
    }

    readFile(f: DiscFile): Promise<Uint8Array> {
        return this.readData(f.lba, 0, f.size);
    }
}

function u32le(b: Uint8Array, at: number): number {
    return (
        (b[at] | (b[at + 1] << 8) | (b[at + 2] << 16) | (b[at + 3] << 24)) >>> 0
    );
}
