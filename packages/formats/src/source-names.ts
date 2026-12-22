/**
 * Image names from a program's own assembly source.
 *
 * A rebuilt or original program source (.ASM) holds its image headers inline:
 *
 *     SOMELABEL
 *         .word   69,11,0,0
 *         .long   3FEF4FAh
 *
 * Width, height, animation point and graphics address are the first twelve
 * bytes of every header layout (MK1's short one and MK2/MK3's with the DMA
 * control word). Each labelled header with those five values as numbers is
 * turned into its twelve bytes and looked up among the headers found in the
 * program ROM; equal headers are paired in source order. Nothing here ships
 * names: they come from the user's files at run time.
 */
import { parseAsmNumber } from './image-header';

export interface SourceHeader {
    label: string;
    file: string;
    /** width, height, anim x, anim y, graphics address */
    values: [number, number, number, number, number];
}

/** Labelled image headers in assembly text. */
export function parseSourceHeaders(text: string, file: string): SourceHeader[] {
    const out: SourceHeader[] = [];
    let label: string | undefined;
    let ops: { size: 2 | 4; text: string }[] = [];
    const finish = () => {
        if (!label) return;
        const l = label;
        label = undefined;
        if (ops.length < 5) return;
        if (ops.slice(0, 4).some((o) => o.size !== 2) || ops[4].size !== 4)
            return;
        const v = ops.slice(0, 5).map((o) => parseAsmNumber(o.text));
        if (v.some((x) => x === undefined)) return;
        const [w, h, ax, ay, sag] = v as number[];
        if (w < 1 || w > 1024 || h < 1 || h > 1024) return;
        out.push({ label: l, file, values: [w, h, ax, ay, sag] });
    };
    for (const raw of text.split(/\r?\n/)) {
        const line = raw.replace(/;.*$/, '');
        if (!line.trim()) continue;
        const lab = /^([A-Za-z_$][\w$]*):?(\s.*)?$/.exec(line);
        if (lab) {
            finish();
            const rest = (lab[2] ?? '').trim();
            // A label alone on its line, or with its first .word.
            if (rest && !/^\.(word|long)\b/i.test(rest)) continue;
            label = lab[1];
            ops = [];
            if (!rest) continue;
        }
        if (!label) continue;
        const data = /^\s*\.(word|long)\s+(.*)$/i.exec(
            lab ? (lab[2] ?? '') : line,
        );
        if (!data) {
            finish();
            continue;
        }
        const size = data[1].toLowerCase() === 'word' ? 2 : 4;
        for (const op of data[2].split(','))
            if (op.trim()) ops.push({ size, text: op.trim() });
        if (ops.length >= 5) finish();
    }
    finish();
    return out;
}

function keyOf(values: number[]): string {
    const [w, h, ax, ay, sag] = values;
    return [w & 0xffff, h & 0xffff, ax & 0xffff, ay & 0xffff, sag >>> 0]
        .map((n) => n.toString(16))
        .join(':');
}

/** The same key from the header bytes at `offset` in the program ROM. */
export function headerKeyAt(program: Uint8Array, offset: number): string {
    const v = new DataView(program.buffer, program.byteOffset, program.length);
    if (offset + 12 > program.length) return '';
    return keyOf([
        v.getUint16(offset, true),
        v.getUint16(offset + 2, true),
        v.getUint16(offset + 4, true),
        v.getUint16(offset + 6, true),
        v.getUint32(offset + 8, true),
    ]);
}

/**
 * Names the given header offsets from source headers. Offsets that share a
 * key take that key's labels in order (both lists are in program order).
 */
export function nameFromSource(
    program: Uint8Array,
    offsets: number[],
    headers: SourceHeader[],
): Map<number, { label: string; file: string }> {
    const byKey = new Map<string, number[]>();
    for (const o of [...offsets].sort((a, b) => a - b)) {
        const k = headerKeyAt(program, o);
        if (!k) continue;
        const list = byKey.get(k) ?? [];
        list.push(o);
        byKey.set(k, list);
    }
    const labels = new Map<string, SourceHeader[]>();
    for (const h of headers) {
        const k = keyOf(h.values);
        if (!byKey.has(k)) continue;
        const list = labels.get(k) ?? [];
        // The same label twice (a file read twice) counts once.
        if (!list.some((x) => x.label === h.label)) list.push(h);
        labels.set(k, list);
    }
    const out = new Map<number, { label: string; file: string }>();
    for (const [k, list] of labels) {
        const at = byKey.get(k) ?? [];
        // One label for several equal headers: all of them are that image.
        if (list.length === 1)
            for (const o of at)
                out.set(o, { label: list[0].label, file: list[0].file });
        else
            for (let i = 0; i < Math.min(list.length, at.length); i++)
                out.set(at[i], { label: list[i].label, file: list[i].file });
    }
    return out;
}
