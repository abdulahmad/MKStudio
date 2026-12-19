/**
 * A source folder opened in the browser: the picked files, an index of them
 * by kind, and cached parses.
 */
import {
    type BdbFile,
    type BddFile,
    type FolderEntry,
    type FolderIndex,
    type ImageLibrary,
    indexFolder,
    type LodFile,
    parseBdb,
    parseBdd,
    parseLod,
    readImgLibrary,
} from '@mkstudio/formats';

export interface SourceFolder {
    name: string;
    index: FolderIndex;
    files: Map<string, File>;
    cache: Map<string, Promise<unknown>>;
}

function relPath(file: File): string {
    const p = (file.webkitRelativePath || file.name).replace(/\\/g, '/');
    // Drop the picked folder's own name so paths are relative to it.
    const slash = p.indexOf('/');
    return slash >= 0 ? p.slice(slash + 1) : p;
}

export function openSourceFolder(fileList: Iterable<File>): SourceFolder {
    const files = new Map<string, File>();
    let name = '';
    for (const f of fileList) {
        if (!name && f.webkitRelativePath)
            name = f.webkitRelativePath.split('/')[0];
        files.set(relPath(f), f);
    }
    return {
        name: name || 'Folder',
        index: indexFolder([...files.keys()]),
        files,
        cache: new Map(),
    };
}

function cached<T>(
    src: SourceFolder,
    key: string,
    make: () => Promise<T>,
): Promise<T> {
    let p = src.cache.get(key) as Promise<T> | undefined;
    if (!p) {
        p = make();
        src.cache.set(key, p);
    }
    return p;
}

export function readBytes(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<ArrayBuffer> {
    return cached(src, `bytes:${entry.path}`, async () => {
        const f = src.files.get(entry.path);
        if (!f) throw new Error(`missing file ${entry.path}`);
        return f.arrayBuffer();
    });
}

export function loadImg(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<ImageLibrary> {
    return cached(src, `img:${entry.path}`, async () =>
        readImgLibrary(await readBytes(src, entry), entry.path),
    );
}

export function loadLod(
    src: SourceFolder,
    entry: FolderEntry,
): Promise<LodFile> {
    return cached(src, `lod:${entry.path}`, async () =>
        parseLod(await readBytes(src, entry)),
    );
}

export function loadBackground(
    src: SourceFolder,
    bdb: FolderEntry,
    bdd: FolderEntry,
): Promise<{ bdb: BdbFile; bdd: BddFile }> {
    return cached(src, `bg:${bdb.path}`, async () => ({
        bdb: parseBdb(await readBytes(src, bdb)),
        bdd: parseBdd(await readBytes(src, bdd)),
    }));
}

/** Folder part of a path, for grouping lists. */
export function dirOf(path: string): string {
    const i = path.lastIndexOf('/');
    return i >= 0 ? path.slice(0, i) : '';
}

export function fileName(path: string): string {
    return path.slice(path.lastIndexOf('/') + 1);
}
