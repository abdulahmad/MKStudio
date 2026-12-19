import {
    type ImageLibrary,
    readImgLibrary,
} from '@mkstudio/formats/img/library';
import { useEffect, useState } from 'react';

export type { ImageLibrary };

export function useImageLibrary(
    imgUrl: string | ArrayBuffer | undefined,
    filename: string,
) {
    const [imageLibrary, setImageLibrary] = useState<ImageLibrary>();

    useEffect(() => {
        if (!imgUrl || !filename.toLowerCase().endsWith('.img')) {
            setImageLibrary(undefined);
            return;
        }

        (async function innerUseImageData() {
            let img: ArrayBuffer;
            if (typeof imgUrl === 'string') {
                const imgResp = await fetch(imgUrl);
                img = await imgResp.arrayBuffer();
            } else {
                img = imgUrl;
            }
            setImageLibrary(readImgLibrary(img, filename));
        })();
    }, [imgUrl, filename]);

    return imageLibrary;
}
