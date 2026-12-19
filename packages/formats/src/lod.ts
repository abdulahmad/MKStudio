/**
 * LOD files: the text "load lists" read by the image loader of the
 * TMS34010 tool chain. A LOD names IMG libraries and the images to take
 * from each, and carries directives that steer where and how they load.
 *
 * Layout, one item per line:
 *   - `;` or `/` in column 1: comment.
 *   - A path in column 1 (no `>`): the IMG library the next `--->` lines read.
 *   - `---> NAME,NAME,...`: images to load from the current library.
 *   - `XXX> args`: a directive (three letters or `***`, then `>`).
 *   - `IHDR field:size,...`: the layout of the image headers written to the
 *     tables (see image-header.ts).
 *
 * Directives this parser understands the arguments of:
 *   - `***> start[,end[,bank]]`: a new load address (hex). An `end` below 4 is
 *     the bank instead, as the loader reads it.
 *   - `ASM> file`, `GLO> file`: where tables and globals are written.
 *   - `BBB> path`: a background (BDB/BDD pair, no extension) to load.
 *   - `PPP> n`: pixel packing, bits per pixel (0 means 8).
 *   - `FRM> name`: a named frame set.
 * Every other directive (for example the on/off pairs `ZON>`/`ZOF>`,
 * `CON>`/`COF>`, `PON>`/`POF>`) is kept with its raw text and the state it
 * toggles, without a claimed meaning.
 */

import { stemKey, textOf } from './text';

export interface LodDirective {
    kind: 'directive';
    line: number;
    /** The three letters before `>` (or `***`). */
    code: string;
    args: string;
}

export interface LodAddress {
    kind: 'address';
    line: number;
    start: number;
    end?: number;
    bank: number;
}

export interface LodLibrary {
    kind: 'library';
    line: number;
    /** The path as written in the LOD (usually a DOS path). */
    path: string;
    /** Upper-case base name without extension, for matching local files. */
    key: string;
}

export interface LodImages {
    kind: 'images';
    line: number;
    /** Index into `LodFile.items` of the library these images come from, or -1. */
    library: number;
    names: string[];
    /** Directive states in force for these images (e.g. `{ ZON: true, PPP: '6' }`). */
    state: Record<string, string | boolean>;
    address?: LodAddress;
}

export interface LodHeaderLayout {
    kind: 'ihdr';
    line: number;
    spec: string;
}

export interface LodComment {
    kind: 'comment';
    line: number;
    text: string;
}

export type LodItem =
    | LodDirective
    | LodAddress
    | LodLibrary
    | LodImages
    | LodHeaderLayout
    | LodComment;

export interface LodFile {
    items: LodItem[];
    libraries: LodLibrary[];
    images: LodImages[];
    backgrounds: string[];
    headerLayout?: string;
    warnings: string[];
}

const ON_OFF: Record<string, [string, boolean]> = {};
for (const [on, off] of [
    ['ZON', 'ZOF'],
    ['CON', 'COF'],
    ['PON', 'POF'],
]) {
    ON_OFF[on] = [on.slice(0, 1), true];
    ON_OFF[off] = [on.slice(0, 1), false];
}

export function parseHexNumber(text: string): number {
    const t = text.trim().replace(/^0x/i, '').replace(/h$/i, '');
    if (!/^[0-9a-f]+$/i.test(t)) return Number.NaN;
    return Number.parseInt(t, 16);
}

export function parseLod(
    input: string | ArrayBufferLike | ArrayBufferView,
): LodFile {
    const lines = textOf(input).split(/\r?\n/);
    const items: LodItem[] = [];
    const libraries: LodLibrary[] = [];
    const images: LodImages[] = [];
    const backgrounds: string[] = [];
    const warnings: string[] = [];
    const state: Record<string, string | boolean> = {};
    let headerLayout: string | undefined;
    let currentLibrary = -1;
    let address: LodAddress | undefined;

    lines.forEach((raw, index) => {
        const line = index + 1;
        const text = raw.replace(/\s+$/, '');
        if (text === '') return;
        const first = text[0];
        if (first === ';' || first === '/') {
            items.push({ kind: 'comment', line, text });
            return;
        }
        if (text.startsWith('--->')) {
            const names = text
                .slice(4)
                .split(',')
                .map((n) => n.trim())
                .filter((n) => n !== '');
            if (currentLibrary < 0) {
                warnings.push(`line ${line}: images listed before any library`);
            }
            const entry: LodImages = {
                kind: 'images',
                line,
                library: currentLibrary,
                names,
                state: { ...state },
                address,
            };
            items.push(entry);
            images.push(entry);
            return;
        }
        if (/^IHDR\b/i.test(text)) {
            headerLayout = text.slice(4).trim();
            items.push({ kind: 'ihdr', line, spec: headerLayout });
            return;
        }
        const directive = /^([A-Z*]{3})>\s?(.*)$/i.exec(text);
        if (directive) {
            const code = directive[1].toUpperCase();
            const args = directive[2].trim();
            if (code === '***') {
                const [s, e, b] = args.split(',');
                const start = parseHexNumber(s ?? '');
                let end: number | undefined = e ? parseHexNumber(e) : undefined;
                let bank = b ? Number.parseInt(b, 10) : 0;
                if (end !== undefined && end < 4) {
                    bank = end;
                    end = undefined;
                }
                address = { kind: 'address', line, start, end, bank };
                items.push(address);
                return;
            }
            items.push({ kind: 'directive', line, code, args });
            if (ON_OFF[code]) {
                const [name, on] = ON_OFF[code];
                state[name] = on;
            } else if (code === 'PPP') {
                state.PPP = args;
            } else if (code === 'BBB') {
                backgrounds.push(args);
            }
            return;
        }
        const library: LodLibrary = {
            kind: 'library',
            line,
            path: text.trim(),
            key: stemKey(text.trim()),
        };
        currentLibrary = items.length;
        items.push(library);
        libraries.push(library);
    });

    return { items, libraries, images, backgrounds, headerLayout, warnings };
}

/** Every image name the LOD loads, grouped by library key. */
export function lodImagesByLibrary(lod: LodFile): Map<string, string[]> {
    const out = new Map<string, string[]>();
    for (const group of lod.images) {
        const lib = lod.items[group.library];
        const key = lib && lib.kind === 'library' ? lib.key : '';
        const list = out.get(key) ?? [];
        list.push(...group.names);
        out.set(key, list);
    }
    return out;
}
