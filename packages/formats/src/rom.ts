/**
 * Arcade ROM sets as dumped chip by chip (one file per chip, named by board
 * position such as `...u54...`). This assembles the Wolf unit layout used by
 * MK3, UMK3 and UMK3 WaveNet into one program image and one graphics image.
 *
 * Program: two chips, u54 holds the even (low) bytes and u63 the odd bytes.
 * Graphics: chips u110-u133 in banks of four, 4 MB apart. Bank 0 is
 * u133 (byte 0), u132 (byte 1), u131 (byte 2), u130 (byte 3); bank 1 is
 * u129-u126; and so on down to bank 5, u113-u110. A bank whose chips are
 * missing is left as zeros (UMK3 has no u114-u117).
 */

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
    const roles = names.map(wolfChipRole);
    const prog = new Set(
        roles
            .filter((r) => r?.kind === 'program')
            .map((r) => (r as { lane: number }).lane),
    );
    return prog.size === 2 && roles.some((r) => r?.kind === 'gfx');
}

export function assembleWolfSet(chips: RomChip[]): WolfRomSet {
    const warnings: string[] = [];
    const used: WolfRomSet['used'] = [];
    const prog: (Uint8Array | undefined)[] = [undefined, undefined];
    const gfx = new Map<number, (Uint8Array | undefined)[]>();
    for (const chip of chips) {
        const role = wolfChipRole(chip.name);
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
    const top = banks.length ? banks[banks.length - 1] : -1;
    let lastBankBytes = 0;
    if (top >= 0) {
        const lanes = gfx.get(top) ?? [];
        lastBankBytes = Math.max(...lanes.map((l) => l?.length ?? 0)) * 4;
    }
    const out = new Uint8Array(
        top >= 0 ? top * WOLF_BANK_SIZE + lastBankBytes : 0,
    );
    for (const bank of banks) {
        const lanes = gfx.get(bank) ?? [];
        const size = Math.max(...lanes.map((l) => l?.length ?? 0));
        if (size * 4 > WOLF_BANK_SIZE)
            warnings.push(`graphics bank ${bank} is larger than 4 MB`);
        lanes.forEach((l, lane) => {
            if (!l) {
                warnings.push(
                    `graphics bank ${bank} is missing lane ${lane} (u${133 - bank * 4 - lane})`,
                );
                return;
            }
            const base = bank * WOLF_BANK_SIZE;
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
