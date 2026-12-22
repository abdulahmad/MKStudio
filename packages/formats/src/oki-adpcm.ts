/**
 * OKI MSM6295 ADPCM (4-bit Dialogic/VOX style), high nibble first.
 * Raw .VOX files carry no header; the rate comes from the board clock.
 */

const STEPS = [
    16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73, 80, 88,
    97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371,
    408, 449, 494, 544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411,
    1552,
];
const INDEX_SHIFT = [-1, -1, -1, -1, 2, 4, 6, 8];

/** 1 MHz clock with pin 7 high (MK1's sound board): 1e6 / 132. */
export const OKI_DEFAULT_RATE = 1_000_000 / 132;

/** Decode to 12-bit samples scaled into -1..1. */
export function decodeOkiAdpcm(bytes: Uint8Array): Float32Array {
    const out = new Float32Array(bytes.length * 2);
    let signal = 0;
    let index = 0;
    let n = 0;
    const step = (nibble: number) => {
        const s = STEPS[index];
        let diff = s >> 3;
        if (nibble & 1) diff += s >> 2;
        if (nibble & 2) diff += s >> 1;
        if (nibble & 4) diff += s;
        signal += nibble & 8 ? -diff : diff;
        if (signal > 2047) signal = 2047;
        else if (signal < -2048) signal = -2048;
        index += INDEX_SHIFT[nibble & 7];
        if (index < 0) index = 0;
        else if (index > 48) index = 48;
        out[n++] = signal / 2048;
    };
    for (const b of bytes) {
        step(b >> 4);
        step(b & 15);
    }
    return out;
}
