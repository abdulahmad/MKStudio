/**
 * Sound names from the user's own DCS sound build lists.
 *
 * Midway's DCS sound builds write a region table: every compressed sample
 * ("region") with its ROM address, byte length and frame count. The .LST report
 * has it as "NAME 0xADDRESS bytes frames ...", and each .LOC file as
 * "NAME , 0xOFFSET, bytes, frames, 'params'".
 *
 * The shipped sound ROMs are often packed differently from the list a source
 * folder holds, so addresses can't be trusted. Streams are matched by their
 * frame count and stored length instead, and only a unique match is named.
 * Nothing here holds names: they come from the user's files at runtime.
 */

export interface SoundRegion {
    name: string;
    /** Address or offset as the list gives it (not used for matching). */
    address: number;
    bytes: number;
    frames: number;
    /** The list file the region came from. */
    file?: string;
}

export interface SoundStream {
    /** Linear ROM address, as the DCS decoder lists it. */
    address: number;
    frames: number;
    /** The decoder's byte count (it can be a byte short of the stored length). */
    bytes: number;
}

const LST_ROW = /^\s*([A-Za-z_][\w$]*)\s+0x([0-9A-Fa-f]+)\s+(\d+)\s+(\d+)\s/;
const LOC_ROW =
    /^\s*([A-Za-z_][\w$]*)\s*,\s*0x([0-9A-Fa-f]+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,/;

/** Reads the region rows of a .LST report or .LOC file. */
export function parseSoundList(text: string, file?: string): SoundRegion[] {
    const out: SoundRegion[] = [];
    for (const line of text.split(/\r?\n/)) {
        const m = LST_ROW.exec(line) ?? LOC_ROW.exec(line);
        if (!m) continue;
        const bytes = Number(m[3]);
        const frames = Number(m[4]);
        if (bytes === 0 || frames === 0) continue;
        out.push({
            name: m[1],
            address: Number.parseInt(m[2], 16),
            bytes,
            frames,
            file,
        });
    }
    return out;
}

/** Chip of a linear address; DCS-93 and DCS-95 boards both keep 1 MB per chip here. */
const chipOf = (address: number) => address >>> 20;

/**
 * Names streams whose frame count and stored length match exactly one region
 * name. The stored length is the gap to the next stream on the same chip; the
 * last stream on a chip falls back to the decoder's byte count (+0 or +1).
 */
export function nameSoundStreams(
    streams: SoundStream[],
    regions: SoundRegion[],
): Map<number, SoundRegion> {
    const byKey = new Map<string, Map<string, SoundRegion>>();
    for (const r of regions) {
        const key = `${r.frames}:${r.bytes}`;
        let names = byKey.get(key);
        if (!names) {
            names = new Map();
            byKey.set(key, names);
        }
        if (!names.has(r.name)) names.set(r.name, r);
    }
    const lookup = (frames: number, bytes: number) => {
        const names = byKey.get(`${frames}:${bytes}`);
        return names && names.size === 1 ? [...names.values()][0] : undefined;
    };
    const sorted = [...streams].sort((a, b) => a.address - b.address);
    const out = new Map<number, SoundRegion>();
    sorted.forEach((s, i) => {
        const next = sorted[i + 1];
        let hit: SoundRegion | undefined;
        if (next && chipOf(next.address) === chipOf(s.address)) {
            hit = lookup(s.frames, next.address - s.address);
        }
        if (!hit) {
            const a = lookup(s.frames, s.bytes);
            const b = lookup(s.frames, s.bytes + 1);
            hit = a && b && a.name !== b.name ? undefined : (a ?? b);
        }
        if (hit) out.set(s.address, hit);
    });
    return out;
}
