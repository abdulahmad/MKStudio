/**
 * Multi-piece frames in Midway TMS34010 program ROMs.
 *
 * MK3-era fighters draw most frames from two or three image strips. The program
 * lists a frame as its pieces' header pointers ending in 0:
 *     .long  <piece A header>, <piece B header>, 0
 * Animations list frames the same way, so a run of header pointers is only
 * taken as one frame when its pieces tile (their boxes around the animation
 * point barely overlap). Frames in an animation sit on top of each other.
 */

export interface PieceHeader {
    /** Byte offset of the image header in the program ROM. */
    offset: number;
    width: number;
    height: number;
    /** Animation point (from the picture's top-left). */
    xOffset: number;
    yOffset: number;
}

export interface FrameLists {
    /** Each frame: indexes into the header list, in the program's order. */
    frames: number[][];
    /** Header index to the first frame that uses it. */
    frameOf: Map<number, number>;
}

/** GSP bit address of byte 0 of the program ROM. */
const PROGRAM_BASE = 0xff800000;

/** Pieces tile when every pair overlaps by at most this many pixels in area. */
const MAX_OVERLAP = 4 * 4;

function overlapArea(a: PieceHeader, b: PieceHeader): number {
    const ax = -a.xOffset;
    const ay = -a.yOffset;
    const bx = -b.xOffset;
    const by = -b.yOffset;
    const w = Math.min(ax + a.width, bx + b.width) - Math.max(ax, bx);
    const h = Math.min(ay + a.height, by + b.height) - Math.max(ay, by);
    return w > 0 && h > 0 ? w * h : 0;
}

export function findFrameLists(
    program: Uint8Array,
    headers: PieceHeader[],
    { maxPieces = 4 } = {},
): FrameLists {
    const index = new Map<number, number>();
    headers.forEach((h, i) => {
        index.set(PROGRAM_BASE + h.offset * 8, i);
    });
    const dv = new DataView(
        program.buffer,
        program.byteOffset,
        program.byteLength,
    );
    const long = (o: number) =>
        o >= 0 && o + 4 <= program.length ? dv.getUint32(o, true) : 0;
    const frames: number[][] = [];
    const frameOf = new Map<number, number>();
    const seen = new Set<string>();
    for (let o = 0; o + 8 <= program.length; o += 2) {
        if (!index.has(long(o)) || index.has(long(o - 4))) continue;
        const pieces: number[] = [];
        let p = o;
        for (; pieces.length <= maxPieces; p += 4) {
            const i = index.get(long(p));
            if (i === undefined) break;
            pieces.push(i);
        }
        if (pieces.length < 2 || pieces.length > maxPieces || long(p) !== 0)
            continue;
        if (new Set(pieces).size !== pieces.length) continue;
        let tiles = true;
        for (let a = 0; a < pieces.length && tiles; a++)
            for (let b = a + 1; b < pieces.length && tiles; b++)
                if (
                    overlapArea(headers[pieces[a]], headers[pieces[b]]) >
                    MAX_OVERLAP
                )
                    tiles = false;
        if (!tiles) continue;
        const key = pieces.join(',');
        if (seen.has(key)) continue;
        seen.add(key);
        const f = frames.length;
        frames.push(pieces);
        for (const i of pieces) if (!frameOf.has(i)) frameOf.set(i, f);
    }
    return { frames, frameOf };
}
