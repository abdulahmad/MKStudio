/**
 * Clean-room names: our own plain names for the images in a retail program
 * ROM, written from what each image shows. No names from the original
 * source are used. A sheet applies to one program ROM, found by its SHA-1;
 * groups are ranges of image header addresses in that ROM.
 */
export interface CleanGroup {
    name: string;
    /** First and last image header address (inclusive), as hex text. */
    from: string;
    to: string;
    /** Names for single images in the group, by header address. */
    images?: Record<string, string>;
}

export interface CleanSheet {
    game: string;
    revision: string;
    /** SHA-1 of the assembled program ROM (even/odd chips interleaved). */
    programSha1: string;
    /** How far the naming has got. */
    note: string;
    groups: CleanGroup[];
}

export interface CleanName {
    group: string;
    name: string;
}

/** Names the images at `addresses` (in ROM order) from a sheet. */
export function applyCleanSheet(
    sheet: CleanSheet,
    addresses: number[],
): (CleanName | undefined)[] {
    const ranges = sheet.groups.map((g) => ({
        g,
        from: Number.parseInt(g.from, 16),
        to: Number.parseInt(g.to, 16),
    }));
    // Counted by group name: a group may span several address ranges.
    const counts = new Map<string, number>();
    return addresses.map((a) => {
        const r = ranges.find((x) => a >= x.from && a <= x.to);
        if (!r) return undefined;
        const n = (counts.get(r.g.name) ?? 0) + 1;
        counts.set(r.g.name, n);
        const own =
            r.g.images?.[`0x${a.toString(16).toUpperCase().padStart(6, '0')}`];
        return { group: r.g.name, name: own ?? `${r.g.name} · ${n}` };
    });
}
