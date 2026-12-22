/**
 * Indexes a source folder: sorts its files by kind, pairs backgrounds, and
 * resolves the DOS paths written inside LOD files to files in the folder.
 * Works on plain path lists, so it runs the same in the browser (a picked
 * folder) and in Node (a directory walk).
 */

import { baseName, extOf, stemKey } from './text';

export type AssetKind =
    | 'img'
    | 'lod'
    | 'irw'
    | 'table'
    | 'bdb'
    | 'bdd'
    | 'other';

export const KIND_BY_EXT: Record<string, AssetKind> = {
    IMG: 'img',
    // DOS ports' graphics, shown as image libraries.
    GRA: 'img',
    // IFF pictures (MK3 DOS keeps them in DATA.MK3).
    MK3: 'img',
    LBM: 'img',
    PBM: 'img',
    // MK3 DOS fighter files.
    FTR: 'img',
    LOD: 'lod',
    IRW: 'irw',
    TBL: 'table',
    BDB: 'bdb',
    BDD: 'bdd',
};

export function kindOf(path: string): AssetKind {
    // MKT PC/PS1 sprite files live under an art/ folder (art/fighter/...).
    // PS1 discs keep them in BGND, CHARS1-3, ENDING and VERSUS folders.
    if (
        extOf(path) === 'DAT' &&
        /(^|\/)(art|bgnd\d*|chars\d*|ending|versus)\//i.test(
            path.replace(/\\/g, '/'),
        )
    )
        return 'img';
    return KIND_BY_EXT[extOf(path)] ?? 'other';
}

export interface FolderEntry {
    /** Path relative to the folder root, with forward slashes. */
    path: string;
    kind: AssetKind;
    /** Upper-case base name without extension. */
    key: string;
}

export interface BackgroundPair {
    key: string;
    bdb?: FolderEntry;
    bdd?: FolderEntry;
}

export interface FolderIndex {
    entries: FolderEntry[];
    byKind: Record<AssetKind, FolderEntry[]>;
    backgrounds: BackgroundPair[];
    /** Finds a file by a path written in a LOD (drive and folders ignored). */
    resolve(path: string, kind?: AssetKind): FolderEntry | undefined;
}

export function indexFolder(paths: string[]): FolderIndex {
    const entries: FolderEntry[] = paths
        .map((p) => p.replace(/\\/g, '/'))
        .sort((a, b) => a.localeCompare(b))
        .map((path) => ({ path, kind: kindOf(path), key: stemKey(path) }));
    const byKind = {
        img: [],
        lod: [],
        irw: [],
        table: [],
        bdb: [],
        bdd: [],
        other: [],
    } as Record<AssetKind, FolderEntry[]>;
    for (const e of entries) byKind[e.kind].push(e);

    const pairs = new Map<string, BackgroundPair>();
    for (const e of [...byKind.bdb, ...byKind.bdd]) {
        const id = `${e.path.slice(0, e.path.length - baseName(e.path).length).toUpperCase()}${e.key}`;
        const pair = pairs.get(id) ?? { key: e.key };
        if (e.kind === 'bdb') pair.bdb = e;
        else pair.bdd = e;
        pairs.set(id, pair);
    }
    const backgrounds = [...pairs.values()].sort((a, b) =>
        a.key.localeCompare(b.key),
    );

    const byName = new Map<string, FolderEntry[]>();
    for (const e of entries) {
        const k = baseName(e.path).toUpperCase();
        const list = byName.get(k) ?? [];
        list.push(e);
        byName.set(k, list);
    }

    function resolve(path: string, kind?: AssetKind): FolderEntry | undefined {
        let name = baseName(path.replace(/\\/g, '/')).toUpperCase();
        if (kind && !/\.[^.]*$/.test(name)) {
            const ext = Object.entries(KIND_BY_EXT).find(
                ([, k]) => k === kind,
            )?.[0];
            if (ext) name = `${name}.${ext}`;
        }
        const found = byName.get(name);
        if (!found) return undefined;
        if (found.length === 1) return found[0];
        // Several files share the name: prefer the one whose folders best
        // match the tail of the written path.
        const want = path.replace(/\\/g, '/').toUpperCase().split('/');
        let best = found[0];
        let bestScore = -1;
        for (const f of found) {
            const have = f.path.toUpperCase().split('/');
            let score = 0;
            while (
                score < want.length &&
                score < have.length &&
                want[want.length - 1 - score] === have[have.length - 1 - score]
            ) {
                score++;
            }
            if (score > bestScore) {
                best = f;
                bestScore = score;
            }
        }
        return best;
    }

    return { entries, byKind, backgrounds, resolve };
}
