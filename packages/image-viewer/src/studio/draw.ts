import type {
    Entry,
    Image,
    ImageLibrary,
    SequenceScript,
} from '@mkstudio/formats';
import { imageAndPaletteToImageData } from '@mkstudio/formats/img/parse-image-header';

/** A picture placed relative to an origin (the animation point). */
export interface Placed {
    image: ImageData;
    /** Top-left of the picture relative to the origin. */
    x: number;
    y: number;
}

const greyCache = new WeakMap<object, DataView>();
function greyPalette(lib: object): DataView {
    let v = greyCache.get(lib);
    if (!v) {
        v = new DataView(new ArrayBuffer(512));
        for (let i = 0; i < 256; i++) {
            const c = i >> 3;
            v.setUint16(i * 2, (c << 10) | (c << 5) | c, true);
        }
        greyCache.set(lib, v);
    }
    return v;
}

export function imageToImageData(lib: ImageLibrary, image: Image): ImageData {
    const pal = lib.palettes[image.imageHeader.palette];
    const data = pal?.paletteData.byteLength
        ? pal.paletteData
        : greyPalette(lib);
    return imageAndPaletteToImageData(
        image.imageHeader,
        image.imageData,
        null,
        data,
    );
}

export function placeImage(
    lib: ImageLibrary,
    image: Image,
    dx = 0,
    dy = 0,
): Placed {
    return {
        image: imageToImageData(lib, image),
        x: -image.imageHeader.xOffset + dx,
        y: -image.imageHeader.yOffset + dy,
    };
}

/** The frames of a sequence, or of a script (its sequences one after another). */
export function framesOf(seq: SequenceScript, isScript: boolean): Entry[] {
    if (!isScript) return seq.entries.filter((e) => e.image);
    return seq.entries.flatMap((e) =>
        e.sequence ? e.sequence.entries.filter((f) => f.image) : [],
    );
}

export function placeFrame(
    lib: ImageLibrary,
    seq: SequenceScript,
    entry: Entry,
): Placed | undefined {
    if (!entry.image) return undefined;
    return placeImage(
        lib,
        entry.image,
        seq.startX + entry.deltaX,
        seq.startY + entry.deltaY,
    );
}

/** A box to outline over the picture, relative to the origin. */
export interface Box {
    left: number;
    top: number;
    width: number;
    height: number;
    color: string;
}

export interface Bounds {
    left: number;
    top: number;
    right: number;
    bottom: number;
}

export function boundsOf(items: Placed[]): Bounds {
    const b = { left: 0, top: 0, right: 1, bottom: 1 };
    for (const p of items) {
        b.left = Math.min(b.left, p.x);
        b.top = Math.min(b.top, p.y);
        b.right = Math.max(b.right, p.x + p.image.width);
        b.bottom = Math.max(b.bottom, p.y + p.image.height);
    }
    return b;
}

const scratch =
    typeof document !== 'undefined' ? document.createElement('canvas') : null;

/**
 * Draws a placed picture centred on a canvas at a whole-number scale,
 * keeping `bounds` (all frames of an animation) steady while it plays.
 */
export function drawPlaced(
    canvas: HTMLCanvasElement,
    placed: Placed | undefined,
    bounds: Bounds,
    scale: number,
    options: {
        origin?: boolean;
        fit?: boolean;
        shrink?: boolean;
        boxes?: Box[];
    } = {},
) {
    const ctx = canvas.getContext('2d');
    if (!ctx || !scratch) return;
    const w = canvas.clientWidth;
    const h = canvas.clientHeight;
    if (canvas.width !== w * devicePixelRatio)
        canvas.width = w * devicePixelRatio;
    if (canvas.height !== h * devicePixelRatio)
        canvas.height = h * devicePixelRatio;
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, w, h);
    const bw = bounds.right - bounds.left;
    const bh = bounds.bottom - bounds.top;
    let s = scale;
    const room = Math.min((w - 16) / bw, (h - 16) / bh);
    if (options.shrink && room < 1) s = Math.min(scale, room);
    else if (options.fit)
        s = Math.max(1, Math.min(scale, Math.floor(room) || 1));
    const ox = Math.round(w / 2 - ((bounds.left + bounds.right) / 2) * s);
    const oy = Math.round(h / 2 - ((bounds.top + bounds.bottom) / 2) * s);
    if (placed) {
        scratch.width = placed.image.width;
        scratch.height = placed.image.height;
        scratch.getContext('2d')?.putImageData(placed.image, 0, 0);
        ctx.imageSmoothingEnabled = s < 1;
        ctx.drawImage(
            scratch,
            ox + placed.x * s,
            oy + placed.y * s,
            placed.image.width * s,
            placed.image.height * s,
        );
    }
    for (const b of options.boxes ?? []) {
        ctx.strokeStyle = b.color;
        ctx.fillStyle = `${b.color}33`;
        ctx.lineWidth = 2;
        const x = ox + b.left * s;
        const y = oy + b.top * s;
        ctx.fillRect(x, y, b.width * s, b.height * s);
        ctx.strokeRect(x, y, b.width * s, b.height * s);
    }
    if (options.origin) {
        ctx.strokeStyle = '#f0b429';
        ctx.lineWidth = 2;
        ctx.beginPath();
        ctx.arc(ox, oy, 5, 0, Math.PI * 2);
        ctx.stroke();
    }
}

/** Draws a picture into a small thumbnail canvas, fitted. */
export function drawThumb(
    canvas: HTMLCanvasElement,
    placed: Placed | undefined,
) {
    const ctx = canvas.getContext('2d');
    if (!ctx || !scratch) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (!placed) return;
    scratch.width = placed.image.width;
    scratch.height = placed.image.height;
    scratch.getContext('2d')?.putImageData(placed.image, 0, 0);
    const s = Math.min(
        canvas.width / placed.image.width,
        canvas.height / placed.image.height,
        4,
    );
    const dw = placed.image.width * s;
    const dh = placed.image.height * s;
    ctx.imageSmoothingEnabled = false;
    ctx.drawImage(
        scratch,
        (canvas.width - dw) / 2,
        (canvas.height - dh) / 2,
        dw,
        dh,
    );
}

/** Joins pictures placed around one origin into one (later pieces on top). */
export function mergePlaced(items: Placed[]): Placed | undefined {
    if (items.length <= 1) return items[0];
    const b = {
        left: Math.min(...items.map((p) => p.x)),
        top: Math.min(...items.map((p) => p.y)),
        right: Math.max(...items.map((p) => p.x + p.image.width)),
        bottom: Math.max(...items.map((p) => p.y + p.image.height)),
    };
    const w = b.right - b.left;
    const h = b.bottom - b.top;
    const out = new ImageData(w, h);
    for (const p of items) {
        const src = p.image.data;
        const dx = p.x - b.left;
        const dy = p.y - b.top;
        for (let y = 0; y < p.image.height; y++)
            for (let x = 0; x < p.image.width; x++) {
                const s = (y * p.image.width + x) * 4;
                if (src[s + 3] === 0) continue;
                out.data.set(
                    src.subarray(s, s + 4),
                    ((y + dy) * w + x + dx) * 4,
                );
            }
    }
    return { image: out, x: b.left, y: b.top };
}
