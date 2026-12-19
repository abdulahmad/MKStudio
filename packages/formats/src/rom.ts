/**
 * Arcade ROM sets as dumped chip by chip (one file per chip, named by board
 * position such as `...u54...`). This assembles them into one program image
 * and one graphics image, for two boards:
 *
 * Wolf unit (MK3, UMK3, UMK3 WaveNet):
 * Program: two chips, u54 holds the even (low) bytes and u63 the odd bytes.
 * Graphics: chips u110-u133 in banks of four, 4 MB apart. Bank 0 is
 * u133 (byte 0), u132 (byte 1), u131 (byte 2), u130 (byte 3); bank 1 is
 * u129-u126; and so on down to bank 5, u113-u110. A bank whose chips are
 * missing is left as zeros (UMK3 has no u114-u117).
 *
 * T unit (MK2, and MK1 revision 5):
 * Program: uj12 holds the even bytes and ug12 the odd bytes.
 * Graphics: three banks of four chips, each bank four chips long:
 * bank 0 is ug14, uj14, ug19, uj19 (bytes 0-3); bank 1 ug16, uj16, ug20,
 * uj20; bank 2 ug17, uj17, ug22, uj22. (Layouts as in MAME's drivers.)
 */

export type Board = 'wolf' | 'tunit';

export const WOLF_BANK_SIZE = 0x400000;

export interface RomChip {
    name: string;
    bytes: Uint8Array;
}

export type ChipRole =
    | { kind: 'program'; lane: 0 | 1 }
    | { kind: 'gfx'; bank: number; lane: number };

/** The board position (`u54`, `u133`, ...) in a chip's file name, if any. */
export function chipPosition(name: string): number | undefined {
    const base = name.split(/[\\/]/).pop() ?? name;
    const m = /u(\d{2,3})(?!\d)/i.exec(base.replace(/\.[^.]*$/, ''));
    return m ? Number(m[1]) : undefined;
}

export function wolfChipRole(name: string): ChipRole | undefined {
    const pos = chipPosition(name);
    if (pos === undefined) return undefined;
    if (pos === 54) return { kind: 'program', lane: 0 };
    if (pos === 63) return { kind: 'program', lane: 1 };
    if (pos >= 110 && pos <= 133) {
        const fromTop = 133 - pos;
        return {
            kind: 'gfx',
            bank: Math.floor(fromTop / 4),
            lane: fromTop % 4,
        };
    }
    return undefined;
}

const TUNIT_GFX: Record<string, [number, number]> = {
    g14: [0, 0],
    j14: [0, 1],
    g19: [0, 2],
    j19: [0, 3],
    g16: [1, 0],
    j16: [1, 1],
    g20: [1, 2],
    j20: [1, 3],
    g17: [2, 0],
    j17: [2, 1],
    g22: [2, 2],
    j22: [2, 3],
};

/** The T unit board position (`uj12`, `ug14`, ...) in a chip's file name. */
export function tunitPosition(name: string): string | undefined {
    const base = (name.split(/[\\/]/).pop() ?? name).replace(/\.[^.]*$/, '');
    const m = /u([gj]\d{2})(?!\d)/i.exec(base);
    return m ? m[1].toLowerCase() : undefined;
}

export function tunitChipRole(name: string): ChipRole | undefined {
    const pos = tunitPosition(name);
    if (!pos) return undefined;
    if (pos === 'j12') return { kind: 'program', lane: 0 };
    if (pos === 'g12') return { kind: 'program', lane: 1 };
    const g = TUNIT_GFX[pos];
    return g ? { kind: 'gfx', bank: g[0], lane: g[1] } : undefined;
}

export function chipRole(board: Board, name: string): ChipRole | undefined {
    return board === 'wolf' ? wolfChipRole(name) : tunitChipRole(name);
}

/** Which board's chips a list of file names makes up, if any. */
export function detectBoard(names: string[]): Board | undefined {
    for (const board of ['wolf', 'tunit'] as const) {
        const roles = names.map((n) => chipRole(board, n));
        const lanes = new Set(
            roles
                .filter((r) => r?.kind === 'program')
                .map((r) => (r as { lane: number }).lane),
        );
        if (lanes.size === 2 && roles.some((r) => r?.kind === 'gfx'))
            return board;
    }
    return undefined;
}

export interface WolfRomSet {
    program: Uint8Array;
    gfx: Uint8Array;
    /** Chip files used, by role. */
    used: { name: string; role: ChipRole }[];
    /** Banks with at least one chip. */
    banks: number[];
    warnings: string[];
}

/** True when the files include both program chips and at least one graphics bank. */
export function looksLikeWolfSet(names: string[]): boolean {
    return detectBoard(names) === 'wolf';
}

export function assembleWolfSet(chips: RomChip[]): WolfRomSet {
    return assembleChipSet('wolf', chips);
}

export type ChipSet = WolfRomSet;

export function assembleChipSet(board: Board, chips: RomChip[]): ChipSet {
    const warnings: string[] = [];
    const used: WolfRomSet['used'] = [];
    const prog: (Uint8Array | undefined)[] = [undefined, undefined];
    const gfx = new Map<number, (Uint8Array | undefined)[]>();
    for (const chip of chips) {
        const role = chipRole(board, chip.name);
        if (!role) continue;
        if (role.kind === 'program') {
            if (prog[role.lane])
                warnings.push(
                    `two program chips for lane ${role.lane}; using the first`,
                );
            else {
                prog[role.lane] = chip.bytes;
                used.push({ name: chip.name, role });
            }
        } else {
            const lanes = gfx.get(role.bank) ?? [
                undefined,
                undefined,
                undefined,
                undefined,
            ];
            if (lanes[role.lane]) {
                warnings.push(
                    `two chips for graphics bank ${role.bank} lane ${role.lane}; using the first`,
                );
                continue;
            }
            lanes[role.lane] = chip.bytes;
            gfx.set(role.bank, lanes);
            used.push({ name: chip.name, role });
        }
    }

    const progSize = Math.max(prog[0]?.length ?? 0, prog[1]?.length ?? 0);
    if (!prog[0] || !prog[1])
        warnings.push('a program chip (u54 or u63) is missing');
    if (prog[0] && prog[1] && prog[0].length !== prog[1].length)
        warnings.push('program chips differ in size');
    const program = new Uint8Array(progSize * 2);
    for (let i = 0; i < progSize; i++) {
        program[i * 2] = prog[0]?.[i] ?? 0;
        program[i * 2 + 1] = prog[1]?.[i] ?? 0;
    }

    const banks = [...gfx.keys()].sort((a, b) => a - b);
    const chipSize = Math.max(
        0,
        ...[...gfx.values()].flat().map((l) => l?.length ?? 0),
    );
    // Wolf banks are 4 MB apart whatever the chips; T unit banks follow the chips.
    const stride = board === 'wolf' ? WOLF_BANK_SIZE : chipSize * 4;
    const top = banks.length ? banks[banks.length - 1] : -1;
    let lastBankBytes = 0;
    if (top >= 0) {
        const lanes = gfx.get(top) ?? [];
        lastBankBytes = Math.max(...lanes.map((l) => l?.length ?? 0)) * 4;
    }
    const out = new Uint8Array(top >= 0 ? top * stride + lastBankBytes : 0);
    for (const bank of banks) {
        const lanes = gfx.get(bank) ?? [];
        const size = Math.max(...lanes.map((l) => l?.length ?? 0));
        if (size * 4 > stride)
            warnings.push(
                `graphics bank ${bank} is larger than the bank spacing`,
            );
        lanes.forEach((l, lane) => {
            if (!l) {
                warnings.push(`graphics bank ${bank} is missing lane ${lane}`);
                return;
            }
            const base = bank * stride;
            for (
                let i = 0;
                i < l.length && base + i * 4 + lane < out.length;
                i++
            ) {
                out[base + i * 4 + lane] = l[i];
            }
        });
    }
    return { program, gfx: out, used, banks, warnings };
}
