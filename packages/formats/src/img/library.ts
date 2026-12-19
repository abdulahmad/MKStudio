/**
 * Reads a whole IMG library: header, images, palettes, sequences and
 * scripts. Lifted from img-viewer's useImageLibrary hook so the viewer and
 * the command-line tools share it.
 */
import { type ImageFileHeader, parseImageFileHeader } from './parse-image';
import {
    type Image,
    type Palettes,
    parseBufferScriptHeaders,
    parseImageHeader,
    parsePaletteHeader,
    parseSequenceHeaders,
    type SequenceScript,
} from './parse-image-header';

export interface ImageLibrary {
    filename: string;
    buffer: ArrayBuffer;
    libraryHeader: ImageFileHeader;
    images: Image[];
    palettes: Palettes[];
    sequences: SequenceScript[];
    scripts: SequenceScript[];
}

export function readImgLibrary(
    img: ArrayBuffer,
    filename: string,
): ImageLibrary {
    const { result: libraryHeader } = parseImageFileHeader(img);
    const imageLibrary: ImageLibrary = {
        filename,
        libraryHeader,
        buffer: img,
        images: [],
        palettes: [],
        sequences: [],
        scripts: [],
    };

    const images: Image[] = [];
    imageLibrary.images = images;

    let nextImgOffset = libraryHeader.offset;
    for (let i = 0; i < libraryHeader.imageCount; i++) {
        const {
            result: imageHeader,
            imageData,
            offset: lastImageOffset,
        } = parseImageHeader(img, nextImgOffset, libraryHeader);
        nextImgOffset += lastImageOffset;
        images.push({ imageHeader, imageData });
    }

    const palettes: Palettes[] = [];
    imageLibrary.palettes = palettes;
    let paletteOffset = nextImgOffset;

    for (let i = 0; i < libraryHeader.paletteCount; i++) {
        const {
            result: paletteHeader,
            paletteData,
            offset,
        } = parsePaletteHeader(img, paletteOffset, libraryHeader);
        paletteOffset += offset;
        palettes.push({ paletteHeader, paletteData });
    }

    try {
        const { offset, sequenceScripts: sequences } = parseSequenceHeaders(
            img,
            libraryHeader,
            paletteOffset,
        );
        imageLibrary.sequences = sequences;

        sequences.forEach((ss) => {
            ss.entries.forEach((e) => {
                const imageIndex = e.itemIndex;
                if (imageIndex >= 0 && imageIndex < images.length) {
                    e.image = images[imageIndex];
                }
            });
        });

        const { sequenceScripts: scripts } = parseBufferScriptHeaders(
            img,
            libraryHeader,
            offset,
        );

        imageLibrary.scripts = scripts;

        scripts.forEach((ss) => {
            ss.entries.forEach((e) => {
                const seqIndex = e.itemIndex;
                if (seqIndex >= 0 && seqIndex < sequences.length) {
                    e.sequence = sequences[seqIndex];
                }
            });
        });
    } catch (e) {
        console.warn(e);
    }

    // Still TODO:
    // - parsePointTables
    // - parseAltPalettes
    // - parseDamageTables

    return imageLibrary;
}
