# MKStudio

A browser viewer for Midway's TMS34010-era art and build files, aimed at the Mortal Kombat arcade games. Open a source folder and browse its image libraries, animations, backgrounds and load lists. Everything runs in your browser; no file is uploaded.

MKStudio is a fork of [tinktinp/img-viewer](https://github.com/tinktinp/img-viewer) (ISC licence), which does the hard work of reading IMG libraries, arcade ROM sets, DCS sound and the MKT ports. Its screens are all still here under **Classic viewer**. The MKStudio screen's layout follows [NHL9X Studio](https://github.com/abdulahmad/NHL9XStudio).

This repository holds code only. It contains no ROMs, art, sound or game source. Tests use small made-up files.

## Run

Fastest way, from a fresh clone, with only Node installed:

```
npm run go           # installs (with pnpm via npx), builds, serves http://localhost:4173/MKStudio/
```

Don't run `npm i`: MKStudio is a pnpm workspace and npm fails on pnpm's
`catalog:` versions. `npm run go` needs nothing installed first. By hand:

```
pnpm install
pnpm run iv:dev      # dev server
pnpm run test        # parser tests
```

Then **Open folder…** and pick a folder of art and build files.

## What it reads

| Files | Shown as |
| --- | --- |
| `.IMG` image libraries | **Images** (pictures, palette, header fields) and **Anims** (sequences and scripts, played at a tick rate you can change) |
| `.BDB` + `.BDD` backgrounds | **Backgrounds**: every block drawn with its palette, each module can be hidden, block flips can be turned off |
| Chip-by-chip ROM sets: Wolf unit (MK3, UMK3, WaveNet: `u54`/`u63` program, `u110`-`u133` graphics) and T unit (MK2, MK1 rev 5: `uj12`/`ug12` program, `ug14`-`uj22` graphics), or combined `.maincpu` + `.gfxrom` files (MK1-UMK3) | **ROMs**: no LOD needed. The program ROM is scanned for image headers (img-viewer's scanner) and each one is drawn from the graphics ROMs. Colours: a frame uses its fighter's palette (the one its first piece, or its fighter's frames, name), so effects' palettes don't leak into poses. **Play group** steps through a table's frames at the speed you pick |
| DCS sound ROMs (`.u2`, `u2.rom`, `su2.l1`, `.bnk`, `.snd4`), your sound build lists (`.LST`, `.LOC`) and playlist file (`.PLS`), source samples (`.WAV`, `.AIF`) | **Sound**, laid out like NHL9X Studio's Audio tab. With a playlist file, the list holds every sound call, grouped by the headings in that file (music, hits, speech…); the same call written once per track is one row. Play runs the call the way the sound board would: each region on its track at the playlist's timing (DCS frames of 7.68 ms), with its volume changes and loops, and the stage shows the tracks on a timeline (Roll) or the raw events. **Streams** lists every compressed sample in the ROMs, named from your lists, with its waveform, WAV export and the calls that play it. **Source samples** plays loose WAV and AIFF files. Names, sections and descriptions come only from your own files |
| DOS ports: MK1 and MK2 `.GRA` graphics (with the game's `.EXE`), MK3 DOS `DATA.MK3` (IFF pictures) and fighter `.FTR` files (palettes from `MK3.EXE`), `.ASG` (packed WAVs), MK2 `.u8` samples, MK1 arcade OKI `.VOX` samples | **Images** (one library per file; sprite names and palettes come from your `.EXE`'s debug information, and a palette picker draws a library with another palette) and **Sound** (Source samples) |
| Program source `.ASM` beside ROMs, `.ips` patches beside ROMs (UMK3+) | **ROMs**: images left unnamed by tables are named from the source's labelled headers. Patches are applied to the chip with the same number when the folder opens |
| The MKT N64 ROM, MKT PC `.dat` sprite files, MKT N64 art source (`.att` with its palettes and `.dct`), UMK3 iOS, MK Advance | **Ports**: shown with img-viewer's own readers, with their settings on the right. The folder is scanned for these only when the tab is opened |
| CD images: `.cue` with its `.bin` tracks, `.iso`, or a raw `.bin`/`.img` (2048, 2352 or 2336-byte sectors) | Opened as a folder named after the image, so MKT PC and PS1 `.dat` files open straight from the disc. Zip archives (also on a disc, like MKT PC's `DOS/MKTRIL.ZIP`) open the same way. Read a range at a time, never whole |
| `.LOD` load lists | **Load files**: each library the list names, whether it is in the folder, and a check that every image it names exists |
| `.IRW` raw image files, `.TBL` image header tables | parsed by the library (`packages/formats`); not yet on screen |

## Your roms/ folder

Run MKStudio on your own computer and put your ROMs, discs and source folders in
`roms/`, one folder per game (`mk1`, `mk2`, `mk3`, `umk3`, `wavenet`, `mkt-n64`,
`mkt-pc`, `mkt-ps1`, or any name). A folder can be a link to where the files
already are. They are listed in the **Game** menu and open with one click; the
last game opens again next time. Everything in `roms/` is git-ignored. See
[roms/README.md](roms/README.md).

```
pnpm install
pnpm iv:dev                 # dev server, or:
pnpm iv:build && pnpm start # http://localhost:4173/MKStudio/
```

When a folder has image header tables (`.TBL`) as well as the ROM chips, the
ROMs tab names each image from your tables and groups the list by table. The
names come from your files when you open them; none are stored in this
repository.

## Shared parser library

`packages/formats` (`@mkstudio/formats`) has no UI code, so the viewer and command-line tools share it:

- `img/`: IMG libraries (moved here from img-viewer; the old import paths still work).
- `lod.ts`: LOD load lists, with directive state per image group, load addresses and the `IHDR` header layout.
- `irw.ts`: IRW files, records and checksums (and a writer).
- `image-header.ts`: image headers from table text or bytes, laid out by `IHDR`, and the DMA control word.
- `background.ts`: BDB and BDD files, and a renderer that draws a background to RGBA.
- `rom.ts`: assembles Wolf unit (MK3, UMK3, WaveNet) and T unit (MK2, MK1 rev 5) ROM sets from their chip files, using MAME's chip layouts.
- `folder.ts`: sorts a folder's files by kind, pairs backgrounds, and finds the files a LOD names from its DOS paths.

## Credits

- DOS .GRA format notes: ReWolf's public write-up "Reverse engineering Mortal Kombat GRA file format" (2018, 2021). MKStudio's reader is its own code.

- [tinktinp](https://github.com/tinktinp): img-viewer, on which this is built.
- [abdulahmad](https://github.com/abdulahmad): MKStudio and NHL9X Studio.

---

# img-viewer (upstream README)

This is a web based viewer for `IMG` files. `IMG` files were used in Midway games in the late 80s and 90s.

Live version: [ImgViewer](https://tinktinp.github.io/img-viewer/)

It now also supports files from Mortal Kombat Trilogy (N64 and PSX/PC), and sprite files found in MKLK.

Also check out my other repos:
- [hexpat](https://github.com/tinktinp/hexpat) files for loading the sprites in the ImHex hex editor
- [watcom-debug-symbols](https://github.com/tinktinp/watcom-debug-symbols) for extracting the symbols from PC MKT and other files with Watcom debugging symbols

## What are `IMG` files?

`IMG` files are image libraries. They contain:
- a list of images
  - images have some metadata such as width/height, animation x/y, which palette to use, etc, as well as the uncompressed pixel data
  - the pixel data is 8 bits per pixel, and are indexes into the palette
- a list of palettes
  - palettes don't have to be directly used by any images
- a list of "sequences" or animation
  - these are lists of images, along with how many "ticks" to display them, and some other metadata
- a list of "scripts"
  - these are a list of "sequences"
  - basically they are longer animations that are made out of shorter animations
- a few more optional fields not yet handled
  - point tables
  - damage tables
  - alternative palettes


## What does this web-app do?

This program lets you "upload" (the browser) a folder containing `.IMG` files. It filters
out other types of files. It lets you choose a file to explore. It picks the first file
to display by default.

Once a file is chosen, it attempts to display all of the images, all of the palettes, and all of the sequences and scripts (both animations) contained in that file. It also shows most of the meta data.

To do this, it re-encodes the individual images or animations as png's or gif's

### Features

 - Download Button: select images, palettes, sequences and scripts and click Download to download them
  - images down as PNGs
  - palettes download as [ACT files](https://mugen.fandom.com/wiki/List_of_M.U.G.E.N_file_formats#ACT)
  - sequences and scripts download as GIFs
- Drag and Drop
  - just the built in browser feature, but some effort was put in to make sure the files are named appropriately
  - Palettes will save as PNGs when dropped into a folder
  - the PNG is an indexed PNG that does contain the palette
- Right Click -> Save Link As
- Right Click -> Save Image As
  - this is broken in Chrome, use Save Link As instead

### Known To Work

At least some IMG files from these games are known to work.

This app might crash while loading certain files. It may display others incorrectly. 

- Mortal Kombat II
- Mortal Kombat 3 / Ultimate Mortal Kombat 3 / Mortal Kombat Trilogy
- NARC
- NBA Hangtime
- NBA Jam
- Open Ice
- Road Kill
- Revolution X
- SmashTV
- Total Carnage
- WWF Wrestlemania

### MKT N64

[More details here.](packages/image-viewer/src/asm/README.md)

The leak for this game contains image data in the form of basically hex dumps in assembly language files.  These images are compressed in various ways. There a lot of old, backup, or cut versions of the sprites, including some that did not appear in any version of the game.

Some of the files, especially the palettes, seem to be for a different version of the game. There is a lot more manual choose of palettes and dictionaries needed for this one.

### MKT PSX / PC (DOS / Windows)

There has not been a leak of this game to my knowledge. This tool can load the `.dat` sprite files for both the characters and stages. Some versions name them `.bin`. 

Note that the audio files are not supported, but sometimes have the same file extension. 

The `.bin` files named after the characters in the root of the PC version and the `code/` folder of the PSX are not supported. They contain the animation data (the various `anitab`s) but no actual graphics. 

Most characters have 3 files, plus appear in some common files such as `stances.dat`. There seem to be a lot of duplicate frames that appear in all three files. The `bq` and `fat` files themselves may appear to contain duplicate sprites within the same file, but upon closer inspection, you'll see that they have multiple image headers pointing to the same pixels.

The Saturn version is not supported yet. (It appears to have the same files but encoded in big endian byte order).

### DCS Audio
See [DCS Audio](packages/image-viewer/src/plugins/dcs/README.md).

It allows playing back of the audio streams from the arcade roms using Michael Roberts's [DCSExplorer](https://github.com/mjrgh/DCSExplorer) under the hood.

### Client-side Only / Service Worker

This web app is client or browser only; there is no server side code. It does need
a static web server. For that I am using Github pages.

It does use a [Service Worker](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API). This is an in-browser proxy. 

When it re-encodes images as pngs or gifs, it stores them in the browser's [Cache](https://developer.mozilla.org/en-US/docs/Web/API/Cache) using a Javascript browser API. 

The Service Worker is used to give these cached images fake urls. The fake urls make drag and drop work better. When you drag an image out of the browser, it names it after the url. So the Service Worker is used to give the images names.

This name is also used by some browsers for Right-Click->Save Image As. Unfortunately Chrome bypasses the Service Worker for that. So I also wrapped the images in a link with the `download` attribute.

## Running locally

If you clone this repo to run locally or do local development, you'll need NodeJS v24 and the pnpm package manager.

```sh
$ pnpm install
$ pnpm run dev
```

## CLI

There's a simple command line interface.

```sh
node --import jiti/register packages/image-viewer/cli/cli.ts dump-rom  --outdir=/path/to/some/folder --maincpu /path/to/mk2.maincpu --gfxrom /path/to/mk2.gfxrom
```

```sh
node --import jiti/register packages/image-viewer/cli/cli.ts dump-rom  --mk1 --outdir=/path/to/some/folder --maincpu /path/to/mkr4.maincpu --gfxrom /path/to/gfxrom
```

## TODO

A rough list of future enhancements.

- support BDB/BDD files
- fix remaining crashes
- fix files that are not decoded correctly (some animation sizes seem to be wrong / huge)

## Special Thanks

- ermaccer
  - I used ermaccer's [midway.img](https://github.com/ermaccer/midway.img) as a reference at times, especially for working out how to convert the palettes from 15 bit to 24 bit
  - And a few other things, including [UMK3IOS.MeshSetTool](https://github.com/ermaccer/UMK3IOS.MeshSetTool)
- leanny
- nacho
- the Tablet Of Knowledge