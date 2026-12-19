import { fileURLToPath } from 'node:url';
import { defineConfig } from '@rsbuild/core';
import { pluginReact } from '@rsbuild/plugin-react';
// @ts-expect-error plain JS helper shared with tools/serve.mjs
import { romsMiddleware } from '../../tools/roms-api.mjs';

/** Your local roms/ folder (git-ignored), listed in MKStudio's Game menu. */
const ROMS_DIR =
    process.env.MKSTUDIO_ROMS ??
    fileURLToPath(new URL('../../roms', import.meta.url));

export default defineConfig({
    html: {
        title: 'MKStudio',
    },
    plugins: [
        pluginReact({
            reactRefreshOptions: {
                exclude: [/service-worker/, /[\\/]node_modules[\\/]/],
            },
        }),
    ],
    output: {
        distPath: {
            jsAsync: '.', // this is for the service worker
        },
        assetPrefix: '/MKStudio/',
        copy: [
            // {
            //     from: 'node_modules/@tinktinp/dcs-decoder/src/build/DCSDecoder.wasm.map',
            //     to: 'static/wasm/',
            // },
        ],
    },
    server: {
        htmlFallback: false, // we don't use any routing, so let's 404 instead
    },
    dev: {
        setupMiddlewares: [
            (middlewares) => {
                middlewares.unshift(romsMiddleware(ROMS_DIR));
            },
        ],
    },
});
