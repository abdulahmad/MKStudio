/**
 * Strike (hit) boxes in a Wolf unit program ROM (MK3, UMK3, WaveNet).
 *
 * The game keeps a table with one pointer per fighter; each points to a list
 * of pointers, one per strike, and each strike is seven words: the box's x
 * and y offset from the animation point, its width and height, then the
 * routines, damage and flags words. The table is found by its shape, so no
 * addresses or names ship with MKStudio. The hurt box is not a table: the
 * game uses the bounds of the fighter's current image.
 */

/** Program ROM base as a GSP bit address. */
const PROGRAM_BASE = 0xff800000;

export interface Strike {
    /** Index in the fighter's list (the number the moves code passes). */
    index: number;
    /** Byte offset of the seven words in the program ROM. */
    offset: number;
    x: number;
    y: number;
    width: number;
    height: number;
    routines: number;
    damage: number;
    flags: number;
}

export interface FighterStrikes {
    /** Index in the table (the game's character number). */
    fighter: number;
    /** Byte offset of the fighter's pointer list. */
    offset: number;
    strikes: Strike[];
}

export interface StrikeTable {
    offset: number;
    fighters: FighterStrikes[];
}

function reader(p: Uint8Array) {
    const dv = new DataView(p.buffer, p.byteOffset, p.byteLength);
    const toOffset = (addr: number) =>
        addr >= PROGRAM_BASE && (addr - PROGRAM_BASE) % 16 === 0
            ? (addr - PROGRAM_BASE) / 8
            : -1;
    const long = (o: number) =>
        o >= 0 && o + 4 <= p.length ? dv.getUint32(o, true) : 0;
    const word = (o: number) => dv.getInt16(o, true);
    const uword = (o: number) => dv.getUint16(o, true);
    return { toOffset, long, word, uword };
}

function readStrike(
    p: Uint8Array,
    offset: number,
    index: number,
): Strike | undefined {
    const r = reader(p);
    if (offset < 0 || offset + 14 > p.length) return undefined;
    const s: Strike = {
        index,
        offset,
        x: r.word(offset),
        y: r.word(offset + 2),
        width: r.word(offset + 4),
        height: r.word(offset + 6),
        routines: r.uword(offset + 8),
        damage: r.uword(offset + 10),
        flags: r.uword(offset + 12),
    };
    const sane =
        Math.abs(s.x) < 400 &&
        Math.abs(s.y) < 400 &&
        s.width > 0 &&
        s.width < 400 &&
        s.height > 0 &&
        s.height < 400;
    return sane ? s : undefined;
}

/**
 * Reads one fighter's list: pointers up to where its own strikes begin
 * (they follow the list). Empty (0) slots are kept as gaps; shared strikes
 * elsewhere (a dummy box) are allowed.
 */
function readFighter(
    p: Uint8Array,
    listOffset: number,
    fighter: number,
): FighterStrikes | undefined {
    const r = reader(p);
    const strikes: Strike[] = [];
    let end = p.length;
    let count = 0;
    for (let i = 0; i < 64; i++) {
        const at = listOffset + i * 4;
        if (at >= end) break;
        const v = r.long(at);
        count = i + 1;
        if (v === 0) continue;
        const o = r.toOffset(v);
        if (o < 0) return undefined;
        const s = readStrike(p, o, i);
        if (!s) return undefined;
        strikes.push(s);
        if (o > listOffset) end = Math.min(end, o);
    }
    if (strikes.length < 2 || end !== listOffset + count * 4) return undefined;
    return { fighter, offset: listOffset, strikes };
}

/** Finds the strike table: the longest run (12+) of pointers to valid fighter lists. */
export function findStrikeTable(program: Uint8Array): StrikeTable | undefined {
    const r = reader(program);
    let best: StrikeTable | undefined;
    const listCache = new Map<number, FighterStrikes | undefined>();
    const list = (o: number, f: number) => {
        if (!listCache.has(o)) listCache.set(o, readFighter(program, o, 0));
        const l = listCache.get(o);
        return l ? { ...l, fighter: f } : undefined;
    };
    for (let o = 0; o + 48 <= program.length; o += 2) {
        const first = r.toOffset(r.long(o));
        if (first < 0) continue;
        const fighters: FighterStrikes[] = [];
        for (let i = 0; i < 40; i++) {
            const lo = r.toOffset(r.long(o + i * 4));
            if (lo < 0) break;
            const f = list(lo, i);
            if (!f || f.strikes.length < 2) break;
            fighters.push(f);
        }
        if (fighters.length < 12) continue;
        // A real table repeats fighters (shared robot and boss lists).
        const distinct = new Set(fighters.map((f) => f.offset)).size;
        if (distinct === fighters.length) continue;
        if (!best || fighters.length > best.fighters.length)
            best = { offset: o, fighters };
        o += fighters.length * 4 - 2;
    }
    return best;
}
