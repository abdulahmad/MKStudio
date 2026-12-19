/**
 * Image name maps: a CSV with one row per image header, as the disassembly
 * work writes for games that have no matching source tables (UMK3). Columns
 * needed: header_addr (GSP bit address in the program) and name; width,
 * height and table are used when present. Lines starting with # are notes.
 * Names come from the user's own files at runtime; none ship with MKStudio.
 */

export interface MappedName {
    /** Byte offset of the header in the program ROM. */
    offset: number;
    label: string;
    /** The table the map says the name came from, else the map's own file. */
    file: string;
    width?: number;
    height?: number;
}

const PROGRAM_BASE = 0xff800000;

/** Reads a name map; returns nothing if the file isn't one. */
export function parseImageNameMap(text: string, file: string): MappedName[] {
    const lines = text
        .split(/\r?\n/)
        .filter((l) => l.trim() && !l.startsWith('#'));
    if (lines.length < 2) return [];
    const head = lines[0].split(',').map((h) => h.trim().toLowerCase());
    const col = (n: string) => head.indexOf(n);
    const addr = col('header_addr');
    const name = col('name');
    if (addr < 0 || name < 0) return [];
    const w = col('width');
    const h = col('height');
    const table = col('table');
    const out: MappedName[] = [];
    for (const line of lines.slice(1)) {
        const f = line.split(',').map((x) => x.trim());
        const bits = Number.parseInt(f[addr] ?? '', 16);
        if (!Number.isFinite(bits) || bits < PROGRAM_BASE || !f[name]) continue;
        if ((bits - PROGRAM_BASE) % 8) continue;
        out.push({
            offset: (bits - PROGRAM_BASE) / 8,
            label: f[name],
            file: (table >= 0 && f[table]) || file,
            width: w >= 0 ? Number(f[w]) : undefined,
            height: h >= 0 ? Number(f[h]) : undefined,
        });
    }
    return out;
}

/**
 * Keeps a map's names only if it fits this program: most of its rows must land
 * on a scanned header of the same size (a map is for one game and revision).
 */
export function fitNameMap(
    map: MappedName[],
    headers: Map<number, { width: number; height: number }>,
    minShare = 0.5,
): Map<number, MappedName> {
    const out = new Map<number, MappedName>();
    let checked = 0;
    let fit = 0;
    for (const m of map) {
        const h = headers.get(m.offset);
        if (m.width === undefined || m.height === undefined) {
            if (h) out.set(m.offset, m);
            continue;
        }
        checked++;
        if (h && h.width === m.width && h.height === m.height) {
            fit++;
            out.set(m.offset, m);
        }
    }
    return checked === 0 || fit / checked >= minShare ? out : new Map();
}
