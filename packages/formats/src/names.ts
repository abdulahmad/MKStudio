/**
 * Names for images found in a program ROM.
 *
 * Original names come only from the user's own files at run time: each image
 * header table (TBL) in their source folder is turned back into the bytes the
 * assembler writes, and those bytes are looked for in the program ROM. Where a
 * table is found, every header in it gets its label. Nothing here ships names.
 */
import {
    DEFAULT_IHDR,
    type HeaderField,
    parseHeaderTable,
    parseIhdr,
    type TableHeader,
} from './image-header';

export interface FoundName {
    /** Label from the table. */
    label: string;
    /** The table file it came from. */
    file: string;
}

export interface LocatedTable {
    file: string;
    /** Byte offset of the table's first header in the program ROM. */
    offset: number;
    count: number;
}

export interface LocateResult {
    /** Header start offset in the program ROM → name. */
    names: Map<number, FoundName>;
    tables: LocatedTable[];
    /** Tables that were not found in this ROM (other revision, or not linked). */
    missing: string[];
}

/** Bytes a header assembles to; `null` marks a symbol (any value matches). */
export function headerPattern(
    header: TableHeader,
    fields: HeaderField[] = parseIhdr(DEFAULT_IHDR),
): (number | null)[] {
    const out: (number | null)[] = [];
    const used = header.hasLast ? fields : fields.slice(0, -1);
    for (const f of used) {
        const v = header.values[f.name];
        for (let b = 0; b < f.size; b++)
            out.push(v === undefined ? null : (v >>> (8 * b)) & 0xff);
    }
    return out;
}

function matchAt(rom: Uint8Array, at: number, pat: (number | null)[]): boolean {
    if (at + pat.length > rom.length) return false;
    for (let i = 0; i < pat.length; i++) {
        const p = pat[i];
        if (p !== null && rom[at + i] !== p) return false;
    }
    return true;
}

/** Finds every offset where `pat` occurs; the first 4 known bytes are the anchor. */
function findAll(rom: Uint8Array, pat: (number | null)[]): number[] {
    const hits: number[] = [];
    const a = pat.findIndex((p) => p !== null);
    if (a < 0) return hits;
    const first = pat[a] as number;
    for (let i = rom.indexOf(first, a); i >= 0; i = rom.indexOf(first, i + 1)) {
        const at = i - a;
        if (at >= 0 && matchAt(rom, at, pat)) hits.push(at);
    }
    return hits;
}

/**
 * Looks for each table in the program ROM. A table counts as found where at
 * least its first `minRun` headers (or all, if fewer) match in a row; headers
 * after a mismatch are left unnamed.
 */
export function locateTables(
    program: Uint8Array,
    tables: { file: string; text: string }[],
    options: { spec?: string; minRun?: number } = {},
): LocateResult {
    const fields = parseIhdr(options.spec ?? DEFAULT_IHDR);
    const minRun = options.minRun ?? 3;
    const names = new Map<number, FoundName>();
    const located: LocatedTable[] = [];
    const missing: string[] = [];
    for (const t of tables) {
        const { headers } = parseHeaderTable(t.text, options.spec);
        if (headers.length === 0) continue;
        const pats = headers.map((h) => headerPattern(h, fields));
        const need = Math.min(minRun, headers.length);
        // Anchor on the first few headers together so short ones don't false-match.
        const anchor = pats.slice(0, need).flat();
        const hits = findAll(program, anchor);
        if (hits.length === 0) {
            missing.push(t.file);
            continue;
        }
        for (const start of hits) {
            let at = start;
            let count = 0;
            for (let i = 0; i < headers.length; i++) {
                if (!matchAt(program, at, pats[i])) break;
                if (!names.has(at))
                    names.set(at, { label: headers[i].label, file: t.file });
                at += pats[i].length;
                count++;
            }
            located.push({ file: t.file, offset: start, count });
        }
    }
    return { names, tables: located, missing };
}
