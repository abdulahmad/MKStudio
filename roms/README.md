# roms/

Your own ROMs, discs and source folders go here, one folder per game. MKStudio
lists every folder that has files in its **Game** menu, so a game opens with
one click. Everything in this folder except this README is git-ignored: never
commit game data.

```
roms/
  mk1/       MK1 arcade: chips or combined files, source if you have it
  mk2/       MK2 arcade: T unit chips (uj12, ug12, ug14…uj22), source folders
  mk3/       MK3 arcade: Wolf unit chips (u54, u63, u110…u133), sound (u2…u9), source
  umk3/      UMK3 arcade
  wavenet/   UMK3 WaveNet
  mkt-n64/   MK Trilogy N64 ROM, art source (.att)
  mkt-pc/    MK Trilogy PC (.dat files)
  mkt-ps1/   MK Trilogy PS1
```

Any other folder name works too and is listed by its name. A folder can be a
link (symlink, or a junction on Windows) to where the files already are.

Run it with `pnpm iv:dev`, or `pnpm iv:build` then `pnpm start`, and open
http://localhost:4173/MKStudio/ (dev uses the port it prints). Set
`MKSTUDIO_ROMS` to use a roms folder somewhere else. The live GitHub Pages site
has no roms folder: use **Open folder…** there.
