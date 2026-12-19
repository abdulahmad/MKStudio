/**
 * Backgrounds: a BDB (block layout, ASCII) and a BDD (images and palettes)
 * with the same base name.
 *
 * BDB, whitespace-separated ASCII:
 *   NAME xSize ySize zSize moduleCount paletteCount blockCount
 *   moduleCount lines:  NAME left right top bottom
 *   blockCount lines:   flags(hex) x y image(hex) palette
 * The first block field is called the z position in the tool docs. In known
 * files its low bits match the DMA control flips (0x10 flips X, 0x20 flips Y),
 * which is how the renderer here reads them.
 *
 * BDD:
 *   ASCII line: imageCount
 *   imageCount times: ASCII line `id(hex) width height extra`, then
 *     width*height bytes of 8-bit pixels
 *   then palettes until the end: ASCII line `NAME colourCount`, then
 *     colourCount little-endian 16-bit colours (xRRRRRGGGGGBBBBB)
 */

import { parseHexNumber } from './lod';
import { readLine, textOf, toBytes } from './text';

export interface BdbModule {
    name: string;
    left: number;
    right: number;
    top: number;
    bottom: number;
}

export interface BdbBlock {
    flags: number;
    x: number;
    y: number;
    image: number;
    palette: number;
}

export interface BdbFile {
    name: string;
    xSize: number;
    ySize: number;
    zSize: number;
    paletteCount: number;
    modules: BdbModule[];
    blocks: BdbBlock[];
    warnings: string[];
}

export function parseBdb(
    input: string | ArrayBufferLike | ArrayBufferView,
): BdbFile {
    const lines = textOf(input)
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter((l) => l !== '');
    const warnings: string[] = [];
    const head = (lines[0] ?? '').split(/\s+/);
    if (head.length < 7) throw new Error('BDB header needs 7 fields');
    const [name, xs, ys, zs, mc, pc, bc] = head;
    const moduleCount = Number.parseInt(mc, 10);
    const blockCount = Number.parseInt(bc, 10);
    const modules: BdbModule[] = [];
    for (let i = 0; i < moduleCount; i++) {
        const f = (lines[1 + i] ?? '').split(/\s+/);
        modules.push({
            name: f[0],
            left: Number(f[1]),
            right: Number(f[2]),
            top: Number(f[3]),
            bottom: Number(f[4]),
        });
    }
    const blocks: BdbBlock[] = [];
    for (let i = 0; i < blockCount; i++) {
        const l = lines[1 + moduleCount + i];
        if (l === undefined) {
            warnings.push(`expected ${blockCount} blocks, found ${i}`);
            break;
        }
        const f = l.split(/\s+/);
        blocks.push({
            flags: parseHexNumber(f[0]),
            x: Number(f[1]),
            y: Number(f[2]),
            image: parseHexNumber(f[3]),
            palette: Number(f[4]),
        });
    }
    const extra = lines.length - 1 - moduleCount - blocks.length;
    if (extra > 0) warnings.push(`${extra} lines after the last block`);
    return {
        name,
        xSize: Number(xs),
        ySize: Number(ys),
        zSize: Number(zs),
        paletteCount: Number(pc),
        modules,
        blocks,
        warnings,
    };
}

export interface BddImage {
    id: number;
    width: number;
    height: number;
    extra: number;
    pixels: Uint8Array;
}

export interface BddPalette {
    name: string;
    colors: Uint16Array;
}

export interface BddFile {
    images: BddImage[];
    palettes: BddPalette[];
    warnings: string[];
}

export function parseBdd(input: ArrayBufferLike | ArrayBufferView): BddFile {
    const bytes = toBytes(input);
    const warnings: string[] = [];
    let { line, next } = readLine(bytes, 0);
    const count = Number.parseInt(line.trim(), 10);
    if (!Number.isFinite(count))
        throw new Error('BDD must start with an image count');
    let pos = next;
    const images: BddImage[] = [];
    for (let i = 0; i < count; i++) {
        ({ line, next } = readLine(bytes, pos));
        const f = line.trim().split(/\s+/);
        const width = Number(f[1]);
        const height = Number(f[2]);
        const size = width * height;
        if (next + size > bytes.length) {
            warnings.push(`image ${i} runs past the end of the file`);
            break;
        }
        images.push({
            id: parseHexNumber(f[0]),
            width,
            height,
            extra: Number(f[3] ?? 0),
            pixels: bytes.subarray(next, next + size),
        });
        pos = next + size;
    }
    const palettes: BddPalette[] = [];
    while (pos < bytes.length) {
        ({ line, next } = readLine(bytes, pos));
        const f = line.trim().split(/\s+/);
        if (f.length < 2 || !/^\d+$/.test(f[1])) {
            warnings.push(`unreadable palette header at 0x${pos.toString(16)}`);
            break;
        }
        const n = Number(f[1]);
        if (next + n * 2 > bytes.length) {
            warnings.push(`palette ${f[0]} runs past the end of the file`);
            break;
        }
        const colors = new Uint16Array(n);
        for (let c = 0; c < n; c++) {
            colors[c] = bytes[next + c * 2] | (bytes[next + c * 2 + 1] << 8);
        }
        palettes.push({ name: f[0], colors });
        pos = next + n * 2;
    }
    return { images, palettes, warnings };
}

/** xRRRRRGGGGGBBBBB to RGBA bytes (5 bits scaled to 8). */
export function rgb555ToRgba(color: number): [number, number, number, number] {
    const r = (color >> 10) & 31;
    const g = (color >> 5) & 31;
    const b = color & 31;
    return [(r << 3) | (r >> 2), (g << 3) | (g >> 2), (b << 3) | (b >> 2), 255];
}

export interface RenderedImage {
    width: number;
    height: number;
    /** RGBA, row-major; transparent where nothing was drawn. */
    rgba: Uint8ClampedArray<ArrayBuffer>;
}

export interface RenderBackgroundOptions {
    /** Only draw blocks inside these modules (by name). Default: all. */
    modules?: string[];
    /** Honour the X/Y flip bits of block flags. Default true. */
    applyFlips?: boolean;
    /** Crop to the drawn blocks instead of the BDB size. Default true. */
    crop?: boolean;
}

/** Draws every block of a background. Pixel 0 is transparent. */
export function renderBackground(
    bdb: BdbFile,
    bdd: BddFile,
    options: RenderBackgroundOptions = {},
): RenderedImage & { originX: number; originY: number; missing: number[] } {
    const applyFlips = options.applyFlips ?? true;
    const byId = new Map(bdd.images.map((im) => [im.id, im]));
    const missing = new Set<number>();
    let blocks = bdb.blocks;
    if (options.modules) {
        const mods = bdb.modules.filter((m) =>
            options.modules?.includes(m.name),
        );
        blocks = blocks.filter((b) =>
            mods.some(
                (m) =>
                    b.x >= m.left &&
                    b.x <= m.right &&
                    b.y >= m.top &&
                    b.y <= m.bottom,
            ),
        );
    }
    let minX = Number.POSITIVE_INFINITY;
    let minY = Number.POSITIVE_INFINITY;
    let maxX = 0;
    let maxY = 0;
    for (const b of blocks) {
        const im = byId.get(b.image);
        if (!im) {
            missing.add(b.image);
            continue;
        }
        minX = Math.min(minX, b.x);
        minY = Math.min(minY, b.y);
        maxX = Math.max(maxX, b.x + im.width);
        maxY = Math.max(maxY, b.y + im.height);
    }
    const crop = options.crop ?? true;
    if (!Number.isFinite(minX)) {
        minX = 0;
        minY = 0;
    }
    const originX = crop ? minX : 0;
    const originY = crop ? minY : 0;
    const width = Math.max(1, crop ? maxX - minX : Math.max(bdb.xSize, maxX));
    const height = Math.max(1, crop ? maxY - minY : Math.max(bdb.ySize, maxY));
    const rgba = new Uint8ClampedArray(width * height * 4);
    for (const b of blocks) {
        const im = byId.get(b.image);
        if (!im) continue;
        const pal = bdd.palettes[b.palette]?.colors;
        const fx = applyFlips && (b.flags & 0x10) !== 0;
        const fy = applyFlips && (b.flags & 0x20) !== 0;
        for (let y = 0; y < im.height; y++) {
            const dy = b.y - originY + (fy ? im.height - 1 - y : y);
            if (dy < 0 || dy >= height) continue;
            for (let x = 0; x < im.width; x++) {
                const p = im.pixels[y * im.width + x];
                if (p === 0) continue;
                const dx = b.x - originX + (fx ? im.width - 1 - x : x);
                if (dx < 0 || dx >= width) continue;
                const c =
                    pal && p < pal.length
                        ? rgb555ToRgba(pal[p])
                        : [255, 0, 255, 255];
                const o = (dy * width + dx) * 4;
                rgba[o] = c[0];
                rgba[o + 1] = c[1];
                rgba[o + 2] = c[2];
                rgba[o + 3] = 255;
            }
        }
    }
    return { width, height, rgba, originX, originY, missing: [...missing] };
}
