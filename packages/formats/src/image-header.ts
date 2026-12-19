/**
 * Image headers: the small records the game program uses to draw an image
 * from graphics ROM. The loader writes them into table files (assembly text
 * with `.word`/`.long` lines), and the LOD's `IHDR` line gives their layout,
 * for example:
 *
 *   IHDR SIZX:W,SIZY:W,ANIX:W,ANIY:W,SAG:L,CTRL:W,PAL:L
 *
 * W is a 16-bit word and L a 32-bit long, little-endian as the TMS34010 stores
 * them. In the tables the last field (the palette) is only written on some
 * headers, so a header is either the full layout or the layout without its
 * final long. This module decodes headers from table text or from program
 * bytes, and decodes the DMA control word.
 */

import { textOf } from './text';

export interface HeaderField {
    name: string;
    size: 2 | 4;
}

export const DEFAULT_IHDR = 'SIZX:W,SIZY:W,ANIX:W,ANIY:W,SAG:L,CTRL:W,PAL:L';

/** Parses an IHDR layout such as `SIZX:W,SIZY:W,...`. */
export function parseIhdr(spec: string = DEFAULT_IHDR): HeaderField[] {
    return spec
        .split(',')
        .map((part) => part.trim())
        .filter((part) => part !== '')
        .map((part) => {
            const [name, size] = part.split(':');
            const s = (size ?? 'W').trim().toUpperCase();
            if (s !== 'W' && s !== 'L') {
                throw new Error(`IHDR field ${part}: size must be W or L`);
            }
            return { name: name.trim().toUpperCase(), size: s === 'W' ? 2 : 4 };
        });
}

export function headerSize(fields: HeaderField[]): number {
    return fields.reduce((n, f) => n + f.size, 0);
}

/** Field names whose words are signed (animation points). */
const SIGNED = new Set(['ANIX', 'ANIY']);

export type HeaderValues = Record<string, number>;

/**
 * Decodes one header from bytes. With `withLast` false the final field is
 * left out (the tables omit the palette on most headers).
 */
export function decodeHeader(
    bytes: Uint8Array,
    offset: number,
    fields: HeaderField[] = parseIhdr(),
    withLast = true,
): HeaderValues {
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length);
    const use = withLast ? fields : fields.slice(0, -1);
    const out: HeaderValues = {};
    let pos = offset;
    for (const f of use) {
        if (f.size === 2) {
            out[f.name] = SIGNED.has(f.name)
                ? view.getInt16(pos, true)
                : view.getUint16(pos, true);
        } else {
            out[f.name] = view.getUint32(pos, true);
        }
        pos += f.size;
    }
    return out;
}

export function encodeHeader(
    values: HeaderValues,
    fields: HeaderField[] = parseIhdr(),
    withLast = true,
): Uint8Array {
    const use = withLast ? fields : fields.slice(0, -1);
    const out = new Uint8Array(headerSize(use));
    const view = new DataView(out.buffer);
    let pos = 0;
    for (const f of use) {
        const v = values[f.name] ?? 0;
        if (f.size === 2) view.setUint16(pos, v & 0xffff, true);
        else view.setUint32(pos, v >>> 0, true);
        pos += f.size;
    }
    return out;
}

/** The DMA control word, as the hardware reads it. */
export interface DmaControl {
    raw: number;
    writeZero: boolean;
    writeNonZero: boolean;
    constantZero: boolean;
    constantNonZero: boolean;
    flipX: boolean;
    flipY: boolean;
    clip: boolean;
    /** Zero compression: leading/trailing transparent pixels are not stored. */
    compressed: boolean;
    /** Multiplier for the leading zero count (1, 2, 4 or 8). */
    leadingMultiplier: number;
    /** Multiplier for the trailing zero count (1, 2, 4 or 8). */
    trailingMultiplier: number;
    /** Bits per pixel, 1-8. */
    bitsPerPixel: number;
    go: boolean;
}

export function decodeDmaControl(raw: number): DmaControl {
    const bpp = (raw >> 12) & 7;
    return {
        raw,
        writeZero: (raw & 0x0001) !== 0,
        writeNonZero: (raw & 0x0002) !== 0,
        constantZero: (raw & 0x0004) !== 0,
        constantNonZero: (raw & 0x0008) !== 0,
        flipX: (raw & 0x0010) !== 0,
        flipY: (raw & 0x0020) !== 0,
        clip: (raw & 0x0040) !== 0,
        compressed: (raw & 0x0080) !== 0,
        leadingMultiplier: 1 << ((raw >> 8) & 3),
        trailingMultiplier: 1 << ((raw >> 10) & 3),
        bitsPerPixel: bpp === 0 ? 8 : bpp,
        go: (raw & 0x8000) !== 0,
    };
}

/** One header as written in a table file. */
export interface TableHeader {
    label: string;
    line: number;
    /** Numbers in table order; symbolic operands are kept in `symbols`. */
    values: HeaderValues;
    /** Fields whose operand is a symbol (usually the palette), by field name. */
    symbols: Record<string, string>;
    hasLast: boolean;
}

export interface TableFile {
    headers: TableHeader[];
    warnings: string[];
}

/** Parses a number in assembler notation: 123, -5, 0f52c4aH, 0x10, >1F. */
export function parseAsmNumber(text: string): number | undefined {
    const t = text.trim();
    let m = /^(-?)0x([0-9a-f]+)$/i.exec(t);
    if (m) return (m[1] ? -1 : 1) * Number.parseInt(m[2], 16);
    m = /^(-?)([0-9][0-9a-f]*)h$/i.exec(t);
    if (m) return (m[1] ? -1 : 1) * Number.parseInt(m[2], 16);
    m = /^(-?)>([0-9a-f]+)$/i.exec(t);
    if (m) return (m[1] ? -1 : 1) * Number.parseInt(m[2], 16);
    m = /^-?[0-9]+$/.exec(t);
    if (m) return Number.parseInt(t, 10);
    return undefined;
}

/**
 * Parses a table file: each label starts a header, and the following
 * `.word`/`.long` operands fill the IHDR fields in order.
 */
export function parseHeaderTable(
    input: string | ArrayBufferLike | ArrayBufferView,
    spec: string = DEFAULT_IHDR,
): TableFile {
    const fields = parseIhdr(spec);
    const headers: TableHeader[] = [];
    const warnings: string[] = [];
    let current:
        | (TableHeader & { operands: { size: number; text: string }[] })
        | null = null;

    const finish = () => {
        if (!current) return;
        const { operands, ...header } = current;
        const sizes = fields.map((f) => f.size);
        let fi = 0;
        for (const op of operands) {
            if (fi >= fields.length) {
                warnings.push(
                    `${header.label}: more operands than IHDR fields`,
                );
                break;
            }
            if (op.size !== sizes[fi]) {
                warnings.push(
                    `${header.label}: operand ${op.text} is ${op.size === 2 ? '.word' : '.long'} but ${fields[fi].name} is ${sizes[fi] === 2 ? 'W' : 'L'}`,
                );
            }
            const name = fields[fi].name;
            const n = parseAsmNumber(op.text);
            if (n === undefined) header.symbols[name] = op.text.trim();
            else
                header.values[name] =
                    fields[fi].size === 2 && !SIGNED.has(name) ? n & 0xffff : n;
            fi++;
        }
        header.hasLast = fi === fields.length;
        if (fi < fields.length - 1) {
            warnings.push(
                `${header.label}: only ${fi} of ${fields.length} fields`,
            );
        }
        headers.push(header);
        current = null;
    };

    textOf(input)
        .split(/\r?\n/)
        .forEach((raw, index) => {
            const line = raw.replace(/;.*$/, '');
            const label = /^([A-Za-z_$][\w$]*):?\s*$/.exec(line);
            if (label && !/^\s/.test(line)) {
                finish();
                current = {
                    label: label[1],
                    line: index + 1,
                    values: {},
                    symbols: {},
                    hasLast: false,
                    operands: [],
                };
                return;
            }
            const data = /^\s+\.(word|long)\s+(.*)$/i.exec(line);
            if (data && current) {
                const size = data[1].toLowerCase() === 'word' ? 2 : 4;
                for (const op of data[2].split(',')) {
                    if (op.trim() !== '')
                        current.operands.push({ size, text: op });
                }
                return;
            }
            if (
                /^\s*\.(data|text|even|file|option|include|globl|global|def|ref)\b/i.test(
                    line,
                )
            ) {
                return;
            }
            if (line.trim() !== '' && !/^\s/.test(line)) finish();
        });
    finish();
    return { headers, warnings };
}
