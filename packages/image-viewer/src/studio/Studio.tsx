/**
 * MKStudio's main screen, laid out like NHL9X Studio: a header with the open
 * buttons and scale, a list on the left with mode tabs and search, the stage
 * with transport and filmstrip in the middle, and details on the right.
 */
import {
    type BdbFile,
    type BddFile,
    type FolderEntry,
    findStrikeTable,
    type Image,
    type ImageLibrary,
    type LodFile,
    lodImagesByLibrary,
    renderBackground,
    type SequenceScript,
} from '@mkstudio/formats';
import {
    type ChangeEvent,
    type ReactNode,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import {
    type Bounds,
    type Box,
    boundsOf,
    drawPlaced,
    drawThumb,
    framesOf,
    mergePlaced,
    type Placed,
    placeFrame,
    placeImage,
} from './draw';
import { savePng, saveZip } from './exporting';
import { type IconName, injectIconStyles } from './icons';
import { Detail, Item, Meta, MetaTarget, useKeys } from './parts';
import { PortStage, type PortsIndex, scanPorts } from './ports';
import {
    SoundCatalog,
    type SoundSelection,
    SoundStage,
    soundOrder,
    toggleSound,
} from './SoundView';
import { loadSoundSet, type SoundIndex, scanSound } from './sound';
import {
    type DiscReport,
    dirOf,
    expandDiscs,
    fetchLocalGames,
    fileName,
    findRomSets,
    type LoadedRomSet,
    type LocalGame,
    loadBackground,
    loadImg,
    loadLod,
    loadRomSet,
    openLocalGame,
    openSourceFolder,
    type RomSetEntry,
    romSpriteImage,
    type SourceFolder,
} from './source';
import './studio.css';

type Mode =
    | 'images'
    | 'anims'
    | 'backgrounds'
    | 'roms'
    | 'sound'
    | 'ports'
    | 'lods';

const MODES: { id: Mode; label: string; icon: IconName; title: string }[] = [
    {
        id: 'images',
        label: 'Images',
        icon: 'image',
        title: 'Pictures in IMG libraries',
    },
    {
        id: 'anims',
        label: 'Anims',
        icon: 'film',
        title: 'Sequences and scripts in IMG libraries',
    },
    {
        id: 'backgrounds',
        label: 'Backgrounds',
        icon: 'place',
        title: 'BDB/BDD backgrounds',
    },
    {
        id: 'roms',
        label: 'ROMs',
        icon: 'chip',
        title: 'Pictures and frames read straight from arcade ROM chips',
    },
    {
        id: 'sound',
        label: 'Sound',
        icon: 'wave',
        title: 'DCS sound: sound calls, streams and source samples',
    },
    {
        id: 'ports',
        label: 'Ports',
        icon: 'pc',
        title: 'Home ports: MKT N64, MKT PC/PS1, UMK3 iOS, MK Advance',
    },
    { id: 'lods', label: 'Load files', icon: 'list', title: 'LOD load lists' },
];

/** localStorage key for the roms/ game opened last. */
const LAST_GAME_KEY = 'mkstudio.lastGame';

/** Longest list shown per group in Ports; search narrows it. */
const PORT_LIST_MAX = 500;

/** Ticks per second for playback. The hardware runs near this; adjustable. */
const DEFAULT_TICK_HZ = 54.7;

type Selection =
    | { kind: 'image'; file: string; index: number }
    | { kind: 'anim'; file: string; index: number; script: boolean }
    | { kind: 'background'; key: string }
    | { kind: 'rom'; set: string; index: number }
    | { kind: 'lod'; file: string }
    | { kind: 'port'; id: string }
    | { kind: 'sound'; sel: SoundSelection };

export interface StudioProps {
    onClassic: () => void;
}

export function Studio({ onClassic }: StudioProps) {
    const [source, setSource] = useState<SourceFolder>();
    const [mode, setMode] = useState<Mode>('images');
    const [query, setQuery] = useState('');
    const [scale, setScale] = useState(3);
    const [selection, setSelection] = useState<Selection>();
    const [open, setOpen] = useState<Record<string, boolean>>({});
    const [libs, setLibs] = useState<Record<string, ImageLibrary>>({});
    const [about, setAbout] = useState(false);
    const [metaEl, setMetaEl] = useState<HTMLElement | null>(null);
    const [roms, setRoms] = useState<Record<string, LoadedRomSet>>({});
    const [romErrors, setRomErrors] = useState<Record<string, string>>({});
    const romSets = useMemo(
        () => (source ? findRomSets(source) : []),
        [source],
    );
    const ensureRom = useCallback(
        async (id: string) => {
            if (!source || roms[id]) return;
            const entry = romSets.find((r) => r.id === id);
            if (!entry) return;
            try {
                const set = await loadRomSet(source, entry);
                setRoms((prev) => ({ ...prev, [id]: set }));
            } catch (e) {
                // Say what failed instead of leaving "Reading chips…" up.
                setRomErrors((prev) => ({
                    ...prev,
                    [id]: e instanceof Error ? e.message : String(e),
                }));
            }
        },
        [source, roms, romSets],
    );
    const [ports, setPorts] = useState<PortsIndex>();
    useEffect(() => {
        if (mode !== 'ports' || !source || ports) return;
        const romFiles = new Set(romSets.flatMap((r) => r.files));
        let live = true;
        void scanPorts(source, romFiles).then((p) => {
            if (live) setPorts(p);
        });
        return () => {
            live = false;
        };
    }, [mode, source, ports, romSets]);
    const [sound, setSound] = useState<SoundIndex>();
    const [, setSoundTick] = useState(0);
    useEffect(() => {
        if (mode !== 'sound' || !source || sound) return;
        let live = true;
        void scanSound(source).then(async (idx) => {
            if (!live) return;
            setSound(idx);
            // Read every set's ROMs so streams and sound calls can play.
            for (const set of idx.sets) {
                await loadSoundSet(set);
                if (live) setSoundTick((n) => n + 1);
            }
        });
        return () => {
            live = false;
        };
    }, [mode, source, sound]);
    useEffect(() => injectIconStyles(), []);
    const folderInput = useRef<HTMLInputElement>(null);

    const [discs, setDiscs] = useState<DiscReport[]>([]);
    const sourceToken = useRef(0);
    const applySource = useCallback((src: SourceFolder) => {
        setSource(src);
        setLibs({});
        setRoms({});
        setPorts(undefined);
        setSound(undefined);
        setOpen({});
        setSelection(undefined);
        setDiscs([]);
        // Then open any CD images in it and add their files.
        const token = ++sourceToken.current;
        void expandDiscs(src).then((r) => {
            if (token !== sourceToken.current) return;
            setDiscs(r.discs);
            if (r.src !== src) {
                setSource(r.src);
                setPorts(undefined);
                setSound(undefined);
            }
        });
    }, []);

    const onFolder = useCallback(
        (e: ChangeEvent<HTMLInputElement>) => {
            if (!e.target.files?.length) return;
            applySource(openSourceFolder(Array.from(e.target.files)));
            setGameId('');
            e.target.value = '';
        },
        [applySource],
    );

    // The local roms/ folder: listed in the Game menu when the page is served
    // from your own computer (dev server or pnpm start), absent on the web.
    const [games, setGames] = useState<LocalGame[]>([]);
    const [gameId, setGameId] = useState('');
    const pickGame = useCallback(
        (id: string, list: LocalGame[]) => {
            const game = list.find((g) => g.id === id);
            setGameId(game ? id : '');
            if (!game) return;
            localStorage.setItem(LAST_GAME_KEY, id);
            applySource(openLocalGame(game));
        },
        [applySource],
    );
    useEffect(() => {
        let live = true;
        void fetchLocalGames().then((list) => {
            if (!live || list.length === 0) return;
            setGames(list);
            const last = localStorage.getItem(LAST_GAME_KEY);
            if (last && list.some((g) => g.id === last)) pickGame(last, list);
        });
        return () => {
            live = false;
        };
    }, [pickGame]);

    const ensureLib = useCallback(
        async (path: string) => {
            if (!source || libs[path]) return libs[path];
            const entry = source.index.entries.find((e) => e.path === path);
            if (!entry) return undefined;
            const lib = await loadImg(source, entry);
            setLibs((prev) => ({ ...prev, [path]: lib }));
            return lib;
        },
        [source, libs],
    );

    const toggleGroup = useCallback(
        (path: string) => {
            setOpen((prev) => ({ ...prev, [path]: !prev[path] }));
            if (mode === 'images' || mode === 'anims') void ensureLib(path);
            if (mode === 'roms' && !path.includes('#')) void ensureRom(path);
        },
        [mode, ensureLib, ensureRom],
    );

    const showImage = useCallback(
        async (path: string, name?: string) => {
            const lib = await ensureLib(path);
            setMode('images');
            setOpen((prev) => ({ ...prev, [path]: true }));
            const index = name
                ? Math.max(
                      0,
                      lib?.images.findIndex(
                          (i) =>
                              i.imageHeader.name.toUpperCase() ===
                              name.toUpperCase(),
                      ) ?? 0,
                  )
                : 0;
            setSelection({ kind: 'image', file: path, index });
        },
        [ensureLib],
    );

    const subtitle = source
        ? `${source.name} · ${source.index.byKind.img.length} IMG · ${source.index.byKind.lod.length} LOD · ${source.index.backgrounds.length} backgrounds · ${romSets.length} ROM sets${discs.length ? ` · ${discs.map((d) => (d.error ? `${fileName(d.path)}: ${/already/.test(d.error) ? 'already unpacked here' : 'unreadable'}` : `${fileName(d.path)} (${d.files} files${d.locked ? `, ${d.locked} password protected` : ''})`)).join(', ')}` : ''}`
        : 'Open a source folder to begin';

    return (
        <div className="studio">
            <header className="head">
                <div className="brand">
                    <span className={`lamp${source ? ' is-on' : ''}`} />
                    <div>
                        <h1 className="product-name">MKStudio</h1>
                        <p className="tagline">{subtitle}</p>
                    </div>
                </div>
                <div className="head-controls">
                    {games.length > 0 && (
                        <label className="field game-pick">
                            <span>Game</span>
                            <select
                                value={gameId}
                                onChange={(e) =>
                                    pickGame(e.target.value, games)
                                }
                                title="Games in your local roms/ folder"
                            >
                                <option value="">Choose…</option>
                                {games.map((g) => (
                                    <option key={g.id} value={g.id}>
                                        {g.label} ({g.files.length} files)
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <div className="open-files">
                        <button
                            type="button"
                            className="ghost-btn"
                            data-ico="info"
                            onClick={() => setAbout(true)}
                        >
                            About
                        </button>
                        <button
                            type="button"
                            className="ghost-btn"
                            data-ico="open"
                            onClick={() => folderInput.current?.click()}
                        >
                            Open folder…
                        </button>
                        <input
                            ref={folderInput}
                            type="file"
                            className="sr"
                            webkitdirectory="webkitdirectory"
                            multiple
                            onChange={onFolder}
                        />
                        <button
                            type="button"
                            className="ghost-btn"
                            data-ico="back"
                            onClick={onClassic}
                            title="The original img-viewer screens (ROMs, DCS sound, MKT ports)"
                        >
                            Classic viewer
                        </button>
                    </div>
                    <label className="field">
                        <span>
                            Scale <b>{scale}×</b>
                        </span>
                        <input
                            type="range"
                            min={1}
                            max={8}
                            value={scale}
                            onChange={(e) => setScale(Number(e.target.value))}
                        />
                    </label>
                </div>
            </header>

            <aside className="list-panel">
                <div className="modes" role="tablist">
                    {MODES.map((m) => (
                        <button
                            key={m.id}
                            type="button"
                            role="tab"
                            data-ico={m.icon}
                            title={m.title}
                            aria-selected={mode === m.id}
                            onClick={() => setMode(m.id)}
                        >
                            {m.label}
                        </button>
                    ))}
                </div>
                <label className="search">
                    <span className="sr">Search names</span>
                    <input
                        placeholder="Search names"
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                    />
                </label>
                <div className="catalog">
                    {source && mode === 'sound' ? (
                        <SoundCatalog
                            index={sound}
                            query={query.trim()}
                            open={open}
                            selection={
                                selection?.kind === 'sound'
                                    ? selection.sel
                                    : undefined
                            }
                            onToggle={(key, now) =>
                                setOpen((prev) => ({ ...prev, [key]: !now }))
                            }
                            onSelect={(sel) =>
                                setSelection({ kind: 'sound', sel })
                            }
                            onPlay={(sel) => {
                                setSelection({ kind: 'sound', sel });
                                if (sound) void toggleSound(source, sound, sel);
                            }}
                        />
                    ) : source ? (
                        <Catalog
                            source={source}
                            mode={mode}
                            query={query.trim().toUpperCase()}
                            open={open}
                            libs={libs}
                            roms={roms}
                            romErrors={romErrors}
                            romSets={romSets}
                            ports={ports}
                            selection={selection}
                            onToggle={toggleGroup}
                            onSelect={setSelection}
                        />
                    ) : (
                        <p className="empty-note">
                            Open folder… reads a folder of art and build files:
                            IMG libraries, LOD load lists, IRW raw image files,
                            image header tables, and BDB/BDD backgrounds.
                            Nothing leaves your computer.
                        </p>
                    )}
                </div>
                <p className="keys">
                    {mode === 'sound'
                        ? '↑ ↓ pick · Space or Enter play/stop · double-click plays'
                        : '← → step · Space play · + − scale'}
                </p>
            </aside>

            <aside className="meta-panel" ref={setMetaEl} />

            <main className="stage-panel">
                {source && selection?.kind === 'sound' && sound ? (
                    <MetaTarget.Provider value={metaEl}>
                        <SoundStage
                            src={source}
                            index={sound}
                            selection={selection.sel}
                            order={soundOrder(sound, query.trim(), open)}
                            onSelect={(sel) =>
                                setSelection({ kind: 'sound', sel })
                            }
                        />
                    </MetaTarget.Provider>
                ) : source && selection && selection.kind !== 'sound' ? (
                    <MetaTarget.Provider value={metaEl}>
                        <StageFor
                            source={source}
                            selection={selection}
                            libs={libs}
                            roms={roms}
                            ports={ports}
                            scale={scale}
                            setScale={setScale}
                            onSelect={setSelection}
                            onShowImage={showImage}
                        />
                    </MetaTarget.Provider>
                ) : (
                    <div className="stage-wrap stage-empty">
                        <p>
                            {source
                                ? 'Pick something from the list.'
                                : 'No folder open.'}
                        </p>
                    </div>
                )}
            </main>

            {about && <About onClose={() => setAbout(false)} />}
        </div>
    );
}

interface CatalogProps {
    source: SourceFolder;
    mode: Mode;
    query: string;
    open: Record<string, boolean>;
    libs: Record<string, ImageLibrary>;
    roms: Record<string, LoadedRomSet>;
    romErrors: Record<string, string>;
    romSets: RomSetEntry[];
    ports: PortsIndex | undefined;
    selection: Selection | undefined;
    onToggle: (path: string) => void;
    onSelect: (s: Selection) => void;
}

function Catalog({
    source,
    mode,
    query,
    open,
    libs,
    roms,
    romErrors,
    romSets,
    ports,
    selection,
    onToggle,
    onSelect,
}: CatalogProps) {
    const { index } = source;
    if (mode === 'ports') {
        if (!ports)
            return <p className="empty-note">Looking for port files…</p>;
        const list = ports.entries.filter(
            (e) => !query || e.label.toUpperCase().includes(query),
        );
        if (list.length === 0)
            return (
                <p className="empty-note">
                    No port files here. This tab reads the MKT N64 ROM, MKT PC
                    and PS1 .DAT files, MKT N64 art source (.att), UMK3 iOS and
                    MK Advance. DCS sound is on the Sound tab.
                </p>
            );
        const groups = new Map<string, typeof list>();
        for (const e of list) {
            const g = groups.get(e.group) ?? [];
            g.push(e);
            groups.set(e.group, g);
        }
        return (
            <>
                {[...groups].map(([group, items]) => (
                    <div key={group}>
                        <p className="group-label">
                            {group} ({items.length})
                        </p>
                        {items.slice(0, PORT_LIST_MAX).map((e) => (
                            <Item
                                key={e.id}
                                name={fileName(e.label)}
                                sub={dirOf(e.label) || undefined}
                                current={
                                    selection?.kind === 'port' &&
                                    selection.id === e.id
                                }
                                onClick={() =>
                                    onSelect({ kind: 'port', id: e.id })
                                }
                            />
                        ))}
                        {items.length > PORT_LIST_MAX && (
                            <p className="empty-note">
                                {items.length - PORT_LIST_MAX} more: search to
                                narrow the list.
                            </p>
                        )}
                    </div>
                ))}
                {ports.warnings.map((w) => (
                    <p key={w} className="empty-note bad">
                        {w}
                    </p>
                ))}
            </>
        );
    }
    if (mode === 'roms') {
        if (romSets.length === 0) {
            return (
                <p className="empty-note">
                    No ROM sets in this folder. MKStudio finds a set from its
                    chip files: Wolf unit (MK3, UMK3, WaveNet: u54/u63 program,
                    u110-u133 graphics) or T unit (MK2, MK1 rev 5: uj12/ug12
                    program, ug14-uj22 graphics). It also reads combined
                    .maincpu and .gfxrom files.
                </p>
            );
        }
        return (
            <>
                {romSets.map((r) => {
                    const set = roms[r.id];
                    const isOpen = open[r.id];
                    return (
                        <div key={r.id}>
                            <button
                                type="button"
                                className="group-label is-toggle"
                                onClick={() => onToggle(r.id)}
                                title={r.files.join(', ')}
                            >
                                {isOpen ? '▾' : '▸'} {r.label}
                                {set ? ` (${set.sprites.length})` : ''}
                            </button>
                            {isOpen && !set && romErrors[r.id] && (
                                <p className="empty-note">
                                    Could not read this set: {romErrors[r.id]}
                                </p>
                            )}
                            {isOpen && !set && !romErrors[r.id] && (
                                <p className="empty-note">
                                    Reading chips and scanning for image
                                    headers…
                                </p>
                            )}
                            {isOpen && set && (
                                <RomChunks
                                    set={set}
                                    query={query}
                                    open={open}
                                    selection={selection}
                                    onToggle={onToggle}
                                    onSelect={onSelect}
                                />
                            )}
                        </div>
                    );
                })}
            </>
        );
    }
    if (mode === 'backgrounds') {
        const items = index.backgrounds.filter(
            (b) => !query || b.key.includes(query),
        );
        return (
            <GroupedList
                groups={groupByDir(items, (b) => (b.bdb ?? b.bdd)?.path ?? '')}
                render={(b) => (
                    <Item
                        key={b.key + (b.bdb?.path ?? '')}
                        name={b.key}
                        sub={
                            b.bdb && b.bdd
                                ? 'BDB + BDD'
                                : b.bdb
                                  ? 'BDB only (no BDD)'
                                  : 'BDD only (no BDB)'
                        }
                        current={
                            selection?.kind === 'background' &&
                            selection.key === (b.bdb ?? b.bdd)?.path
                        }
                        onClick={() =>
                            onSelect({
                                kind: 'background',
                                key: (b.bdb ?? b.bdd)?.path ?? '',
                            })
                        }
                    />
                )}
                empty="No BDB/BDD backgrounds in this folder."
            />
        );
    }
    if (mode === 'lods') {
        const items = index.byKind.lod.filter(
            (e) => !query || e.key.includes(query),
        );
        return (
            <GroupedList
                groups={groupByDir(items, (e) => e.path)}
                render={(e) => (
                    <Item
                        key={e.path}
                        name={fileName(e.path)}
                        current={
                            selection?.kind === 'lod' &&
                            selection.file === e.path
                        }
                        onClick={() => onSelect({ kind: 'lod', file: e.path })}
                    />
                )}
                empty="No LOD files in this folder."
            />
        );
    }
    const imgs = index.byKind.img;
    if (imgs.length === 0)
        return <p className="empty-note">No IMG libraries in this folder.</p>;
    // The same name in two folders (a disc image and its unpacked copy,
    // CHARS1 and CHARS2...): show the folder too.
    const seenNames = new Map<string, number>();
    for (const e of imgs) {
        const n = fileName(e.path).toUpperCase();
        seenNames.set(n, (seenNames.get(n) ?? 0) + 1);
    }
    const labelOf = (path: string) =>
        (seenNames.get(fileName(path).toUpperCase()) ?? 0) > 1
            ? path
            : fileName(path);
    return (
        <>
            {imgs.map((e) => {
                const lib = libs[e.path];
                const isOpen = open[e.path] || (query !== '' && !!lib);
                const children: ReactNode[] = [];
                if (lib && isOpen) {
                    if (mode === 'images') {
                        lib.images.forEach((im, i) => {
                            const n = im.imageHeader.name;
                            if (query && !n.toUpperCase().includes(query))
                                return;
                            children.push(
                                <Item
                                    // biome-ignore lint/suspicious/noArrayIndexKey: a library's entries are identified by their position
                                    key={i}
                                    name={n}
                                    sub={`${im.imageHeader.xSize}×${im.imageHeader.ySize}`}
                                    current={
                                        selection?.kind === 'image' &&
                                        selection.file === e.path &&
                                        selection.index === i
                                    }
                                    onClick={() =>
                                        onSelect({
                                            kind: 'image',
                                            file: e.path,
                                            index: i,
                                        })
                                    }
                                />,
                            );
                        });
                    } else {
                        const add = (list: SequenceScript[], script: boolean) =>
                            list.forEach((s, i) => {
                                // A script or sequence with no frames draws nothing: leave it out.
                                if (framesOf(s, script).length === 0) return;
                                if (
                                    query &&
                                    !s.name.toUpperCase().includes(query)
                                )
                                    return;
                                children.push(
                                    <Item
                                        // biome-ignore lint/suspicious/noArrayIndexKey: a library's entries are identified by their position
                                        key={`${script}${i}`}
                                        name={s.name || `#${i}`}
                                        sub={`${script ? 'script' : 'sequence'} · ${framesOf(s, script).length} frames`}
                                        current={
                                            selection?.kind === 'anim' &&
                                            selection.file === e.path &&
                                            selection.index === i &&
                                            selection.script === script
                                        }
                                        onClick={() =>
                                            onSelect({
                                                kind: 'anim',
                                                file: e.path,
                                                index: i,
                                                script,
                                            })
                                        }
                                    />,
                                );
                            });
                        add(lib.sequences, false);
                        add(lib.scripts, true);
                    }
                }
                const fileMatches =
                    !query || e.path.toUpperCase().includes(query);
                if (!fileMatches && children.length === 0) return null;
                const count = lib
                    ? mode === 'images'
                        ? lib.images.length
                        : lib.sequences.filter(
                              (q) => framesOf(q, false).length > 0,
                          ).length +
                          lib.scripts.filter(
                              (q) => framesOf(q, true).length > 0,
                          ).length
                    : undefined;
                // Anims: a library with nothing that animates is left out once read.
                if (mode === 'anims' && count === 0 && !query) return null;
                return (
                    <div key={e.path}>
                        <button
                            type="button"
                            className="group-label is-toggle"
                            onClick={() => onToggle(e.path)}
                            title={e.path}
                        >
                            {isOpen ? '▾' : '▸'} {labelOf(e.path)}
                            {count !== undefined ? ` (${count})` : ''}
                        </button>
                        {children}
                    </div>
                );
            })}
        </>
    );
}

function groupByDir<T>(items: T[], pathOf: (t: T) => string): [string, T[]][] {
    const m = new Map<string, T[]>();
    for (const it of items) {
        const d = dirOf(pathOf(it)) || '.';
        m.set(d, [...(m.get(d) ?? []), it]);
    }
    return [...m.entries()];
}

function GroupedList<T>({
    groups,
    render,
    empty,
}: {
    groups: [string, T[]][];
    render: (t: T) => ReactNode;
    empty: string;
}) {
    if (groups.length === 0) return <p className="empty-note">{empty}</p>;
    return (
        <>
            {groups.map(([dir, items]) => (
                <div key={dir}>
                    <div className="group-label">
                        {dir} ({items.length})
                    </div>
                    {items.map(render)}
                </div>
            ))}
        </>
    );
}

interface StageProps {
    source: SourceFolder;
    selection: Selection;
    libs: Record<string, ImageLibrary>;
    roms: Record<string, LoadedRomSet>;
    ports: PortsIndex | undefined;
    scale: number;
    setScale: (n: number) => void;
    onSelect: (s: Selection) => void;
    onShowImage: (path: string, name?: string) => void;
}

function StageFor(props: StageProps) {
    const { selection, libs } = props;
    if (selection.kind === 'image' || selection.kind === 'anim') {
        const lib = libs[selection.file];
        if (!lib)
            return (
                <div className="stage-wrap stage-empty">
                    <p>Loading…</p>
                </div>
            );
        return selection.kind === 'image' ? (
            <ImageStage {...props} lib={lib} index={selection.index} />
        ) : (
            <AnimStage
                {...props}
                lib={lib}
                index={selection.index}
                script={selection.script}
            />
        );
    }
    if (selection.kind === 'rom') {
        const set = props.roms[selection.set];
        if (!set)
            return (
                <div className="stage-wrap stage-empty">
                    <p>Loading…</p>
                </div>
            );
        return <RomStage {...props} set={set} index={selection.index} />;
    }
    if (selection.kind === 'port') {
        const entry = props.ports?.entries.find((e) => e.id === selection.id);
        if (!entry || !props.ports) return null;
        return (
            <PortStage
                src={props.source}
                ports={props.ports}
                entry={entry}
                Meta={Meta}
            />
        );
    }
    if (selection.kind === 'sound') return null;
    if (selection.kind === 'background')
        return <BackgroundStage {...props} path={selection.key} />;
    return <LodStage {...props} path={selection.file} />;
}

function StageCanvas({
    placed,
    bounds,
    scale,
    origin,
    caption,
    shrink,
    boxes,
}: {
    placed?: Placed;
    bounds: Bounds;
    scale: number;
    origin: boolean;
    caption?: ReactNode;
    shrink?: boolean;
    boxes?: Box[];
}) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const c = ref.current;
        if (!c) return;
        const draw = () =>
            drawPlaced(c, placed, bounds, scale, {
                origin,
                fit: true,
                shrink,
                boxes,
            });
        draw();
        const ro = new ResizeObserver(draw);
        ro.observe(c);
        return () => ro.disconnect();
    }, [placed, bounds, scale, origin, shrink, boxes]);
    return (
        <div className="stage-wrap">
            <canvas ref={ref} className="stage-canvas" />
            {caption && <p className="caption">{caption}</p>}
        </div>
    );
}

function Filmstrip({
    items,
    current,
    onPick,
}: {
    items: { label: string; placed?: Placed }[];
    current: number;
    onPick: (i: number) => void;
}) {
    return (
        <div className="filmstrip">
            {items.map((it, i) => (
                <button
                    // biome-ignore lint/suspicious/noArrayIndexKey: a library's entries are identified by their position
                    key={i}
                    type="button"
                    className={`thumb${i === current ? ' is-current' : ''}`}
                    onClick={() => onPick(i)}
                >
                    <ThumbCanvas placed={it.placed} />
                    <span>{it.label}</span>
                </button>
            ))}
        </div>
    );
}

/** The step readout and scrub bar under the stage, as in NHL9X Studio. */
function StepSlider({
    label,
    value,
    count,
    onChange,
}: {
    label: string;
    value: number;
    count: number;
    onChange: (i: number) => void;
}) {
    if (count < 2) return null;
    return (
        <label className="field grow">
            <span>
                {label} <b>{value + 1}</b> of {count.toLocaleString()}
            </span>
            <input
                type="range"
                min={0}
                max={count - 1}
                value={value}
                onChange={(e) => onChange(Number(e.target.value))}
            />
        </label>
    );
}

function ThumbCanvas({ placed }: { placed?: Placed }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        if (ref.current) drawThumb(ref.current, placed);
    }, [placed]);
    return <canvas ref={ref} width={78} height={72} />;
}

const hex = (n: number, w = 4) =>
    `0x${(n >>> 0).toString(16).toUpperCase().padStart(w, '0')}`;

function Swatches({ lib, palette }: { lib: ImageLibrary; palette: number }) {
    const p = lib.palettes[palette];
    if (!p)
        return (
            <p className="muted-note">No palette {palette} in this library.</p>
        );
    const colors: string[] = [];
    for (
        let i = 0;
        i < p.paletteHeader.numberOfColors &&
        i * 2 + 1 < p.paletteData.byteLength;
        i++
    ) {
        const c = p.paletteData.getUint16(i * 2, true);
        colors.push(
            `rgb(${((c >> 10) & 31) * 8},${((c >> 5) & 31) * 8},${(c & 31) * 8})`,
        );
    }
    return (
        <div className="swatch-grid" title={p.paletteHeader.name}>
            {colors.map((c, i) => (
                // biome-ignore lint/suspicious/noArrayIndexKey: a library's entries are identified by their position
                <i key={i} style={{ background: c }} title={`${i}`} />
            ))}
        </div>
    );
}

function ImageStage({
    lib,
    index,
    scale,
    setScale,
    onSelect,
    selection,
}: StageProps & { lib: ImageLibrary; index: number }) {
    const [origin, setOrigin] = useState(true);
    // A palette picked by hand draws every image of the library with it.
    const [pal, setPal] = useState<{ lib: ImageLibrary; index: number }>();
    const override = pal?.lib === lib ? pal.index : undefined;
    const withPal = useCallback(
        (im: Image): Image =>
            override === undefined
                ? im
                : {
                      ...im,
                      imageHeader: { ...im.imageHeader, palette: override },
                  },
        [override],
    );
    const image = lib.images[index] ? withPal(lib.images[index]) : undefined;
    const placed = useMemo(
        () => (image ? placeImage(lib, image) : undefined),
        [lib, image],
    );
    const bounds = useMemo(() => boundsOf(placed ? [placed] : []), [placed]);
    const file = selection.kind === 'image' ? selection.file : '';
    const go = (i: number) =>
        onSelect({
            kind: 'image',
            file,
            index: (i + lib.images.length) % lib.images.length,
        });
    useKeys({
        ArrowLeft: () => go(index - 1),
        ArrowRight: () => go(index + 1),
        '+': () => setScale(Math.min(8, scale + 1)),
        '-': () => setScale(Math.max(1, scale - 1)),
    });
    const strip = useMemo(() => {
        const from = Math.max(0, index - 6);
        return lib.images.slice(from, from + 14).map((im, k) => ({
            i: from + k,
            label: im.imageHeader.name,
            placed: placeImage(lib, withPal(im)),
        }));
    }, [lib, index, withPal]);
    if (!image) return null;
    const h = image.imageHeader;
    return (
        <>
            <StageCanvas
                placed={placed}
                bounds={bounds}
                scale={scale}
                origin={origin}
                caption={
                    <>
                        <b>{h.name}</b> · {fileName(lib.filename)} · image{' '}
                        {index + 1} of {lib.images.length}
                    </>
                }
            />
            <div className="transport">
                <button
                    type="button"
                    data-ico="prev"
                    onClick={() => go(index - 1)}
                >
                    Prev
                </button>
                <button
                    type="button"
                    data-ico="next"
                    onClick={() => go(index + 1)}
                >
                    Next
                </button>
                <label className="check" data-ico="target">
                    <input
                        type="checkbox"
                        checked={origin}
                        onChange={(e) => setOrigin(e.target.checked)}
                    />{' '}
                    Animation point
                </label>
                <button
                    type="button"
                    data-ico="download"
                    title="Save this image as a PNG at 1:1, holes transparent"
                    onClick={() => void savePng(h.name, placed)}
                >
                    Export image (PNG)
                </button>
                <button
                    type="button"
                    data-ico="zip"
                    title="Save every image in this library as PNGs in one ZIP"
                    onClick={() =>
                        void saveZip(
                            fileName(lib.filename),
                            lib.images.map((im) => ({
                                name: im.imageHeader.name,
                                placed: placeImage(lib, withPal(im)),
                            })),
                        )
                    }
                >
                    Export all images (ZIP)
                </button>
                <StepSlider
                    label="Image"
                    value={index}
                    count={lib.images.length}
                    onChange={go}
                />
            </div>
            <Filmstrip
                items={strip}
                current={strip.findIndex((s) => s.i === index)}
                onPick={(k) => go(strip[k].i)}
            />
            <Meta>
                <section>
                    <h2>Image</h2>
                    <Detail
                        rows={[
                            ['Name', h.name],
                            ['Library', fileName(lib.filename)],
                            ['Index', index],
                            ['Size', `${h.xSize}×${h.ySize}`],
                            ['Anim point', `${h.xOffset}, ${h.yOffset}`],
                            [
                                'Palette',
                                `${h.palette} · ${lib.palettes[h.palette]?.paletteHeader.name ?? '—'}`,
                            ],
                            ['Flags', hex(h.flags)],
                            ['Frame', h.frameNumber ?? '—'],
                            ['Data at', hex(h.imageDataOffset, 6)],
                        ]}
                    />
                </section>
                <section>
                    <h2>Palette</h2>
                    {lib.palettes.length > 1 && (
                        <label className="field grow">
                            <span>Draw with</span>
                            <select
                                value={h.palette}
                                title="Draw every image of this library with another palette"
                                onChange={(e) =>
                                    setPal({
                                        lib,
                                        index: Number(e.target.value),
                                    })
                                }
                            >
                                {lib.palettes.map((p, i) => (
                                    <option
                                        key={p.paletteHeader.name || i}
                                        value={i}
                                    >
                                        {i} · {p.paletteHeader.name || '—'} (
                                        {p.paletteHeader.numberOfColors})
                                    </option>
                                ))}
                            </select>
                        </label>
                    )}
                    <Swatches lib={lib} palette={h.palette} />
                </section>
                <section>
                    <h2>Library</h2>
                    <Detail
                        rows={[
                            ['Version', hex(lib.libraryHeader.version, 3)],
                            ['Images', lib.images.length],
                            ['Palettes', lib.palettes.length],
                            ['Sequences', lib.sequences.length],
                            ['Scripts', lib.scripts.length],
                        ]}
                    />
                </section>
            </Meta>
        </>
    );
}

function AnimStage({
    lib,
    index,
    script,
    scale,
    setScale,
}: StageProps & { lib: ImageLibrary; index: number; script: boolean }) {
    const seq = (script ? lib.scripts : lib.sequences)[index];
    const frames = useMemo(
        () => (seq ? framesOf(seq, script) : []),
        [seq, script],
    );
    const placedAll = useMemo(
        () => frames.map((f) => (seq ? placeFrame(lib, seq, f) : undefined)),
        [lib, seq, frames],
    );
    const bounds = useMemo(
        () => boundsOf(placedAll.filter((p): p is Placed => !!p)),
        [placedAll],
    );
    const [step, setStep] = useState(0);
    const [playing, setPlaying] = useState(true);
    const [origin, setOrigin] = useState(false);
    const [hz, setHz] = useState(DEFAULT_TICK_HZ);
    // biome-ignore lint/correctness/useExhaustiveDependencies: restart at step 1 whenever the animation changes
    useEffect(() => setStep(0), [seq]);
    useEffect(() => {
        if (!playing || frames.length === 0) return;
        const ticks = Math.max(1, frames[step % frames.length]?.ticks ?? 1);
        const t = setTimeout(
            () => setStep((s) => (s + 1) % frames.length),
            (ticks * 1000) / hz,
        );
        return () => clearTimeout(t);
    }, [playing, step, frames, hz]);
    const go = (i: number) => {
        setPlaying(false);
        setStep((i + frames.length) % Math.max(1, frames.length));
    };
    useKeys({
        ArrowLeft: () => go(step - 1),
        ArrowRight: () => go(step + 1),
        ' ': () => setPlaying((p) => !p),
        '+': () => setScale(Math.min(8, scale + 1)),
        '-': () => setScale(Math.max(1, scale - 1)),
    });
    if (!seq) return null;
    const cur = frames[step];
    return (
        <>
            <StageCanvas
                placed={placedAll[step]}
                bounds={bounds}
                scale={scale}
                origin={origin}
                caption={
                    <>
                        <b>{seq.name}</b> · {script ? 'script' : 'sequence'} ·
                        step {step + 1} of {frames.length}
                    </>
                }
            />
            <div className="transport">
                <button
                    type="button"
                    data-ico="prev"
                    onClick={() => go(step - 1)}
                >
                    Prev
                </button>
                <button
                    type="button"
                    className="play"
                    data-ico={playing ? 'pause' : 'play'}
                    onClick={() => setPlaying((p) => !p)}
                >
                    {playing ? 'Pause' : 'Play'}
                </button>
                <button
                    type="button"
                    data-ico="next"
                    onClick={() => go(step + 1)}
                >
                    Next
                </button>
                <label className="check" data-ico="target">
                    <input
                        type="checkbox"
                        checked={origin}
                        onChange={(e) => setOrigin(e.target.checked)}
                    />{' '}
                    Origin
                </label>
                <label className="field slim">
                    <span>
                        Ticks/s <b>{hz}</b>
                    </span>
                    <input
                        type="range"
                        min={10}
                        max={120}
                        step={0.1}
                        value={hz}
                        onChange={(e) => setHz(Number(e.target.value))}
                    />
                </label>
                <button
                    type="button"
                    data-ico="download"
                    title="Save the shown frame as a PNG at 1:1"
                    onClick={() =>
                        void savePng(
                            `${seq.name || `anim${index}`}_${step + 1}`,
                            placedAll[step],
                        )
                    }
                >
                    Export frame (PNG)
                </button>
                <button
                    type="button"
                    data-ico="zip"
                    title="Save every frame of this animation as PNGs in one ZIP, in order"
                    onClick={() =>
                        void saveZip(
                            seq.name || `anim${index}`,
                            frames.map((f, i) => ({
                                name: f.image?.imageHeader.name ?? `${i + 1}`,
                                placed: placedAll[i],
                            })),
                        )
                    }
                >
                    Export all frames (ZIP)
                </button>
                <StepSlider
                    label="Step"
                    value={step}
                    count={frames.length}
                    onChange={go}
                />
            </div>
            <Filmstrip
                items={frames.map((f, i) => ({
                    label: `${i + 1} · ${f.ticks}t`,
                    placed: placedAll[i],
                }))}
                current={step}
                onPick={go}
            />
            <Meta>
                <section>
                    <h2>{script ? 'Script' : 'Sequence'}</h2>
                    <Detail
                        rows={[
                            ['Name', seq.name],
                            ['Library', fileName(lib.filename)],
                            ['Frames', frames.length],
                            [
                                'Total ticks',
                                frames.reduce((n, f) => n + f.ticks, 0),
                            ],
                            ['Start', `${seq.startX}, ${seq.startY}`],
                        ]}
                    />
                </section>
                {cur?.image && (
                    <section>
                        <h2>Step {step + 1}</h2>
                        <Detail
                            rows={[
                                ['Image', cur.image.imageHeader.name],
                                ['Ticks', cur.ticks],
                                ['Delta', `${cur.deltaX}, ${cur.deltaY}`],
                                [
                                    'Size',
                                    `${cur.image.imageHeader.xSize}×${cur.image.imageHeader.ySize}`,
                                ],
                                [
                                    'Anim point',
                                    `${cur.image.imageHeader.xOffset}, ${cur.image.imageHeader.yOffset}`,
                                ],
                            ]}
                        />
                    </section>
                )}
                <section className="about">
                    <h2>Timing</h2>
                    <p>
                        Each step stays on screen for its tick count. Ticks/s
                        sets how fast a tick is; the default is close to the
                        arcade's frame rate.
                    </p>
                </section>
            </Meta>
        </>
    );
}

function BackgroundStage({
    source,
    path,
    scale,
}: StageProps & { path: string }) {
    const pair = source.index.backgrounds.find(
        (b) => (b.bdb ?? b.bdd)?.path === path,
    );
    const [data, setData] = useState<{ bdb: BdbFile; bdd: BddFile }>();
    const [error, setError] = useState<string>();
    const [hidden, setHidden] = useState<Record<string, boolean>>({});
    const [flips, setFlips] = useState(true);
    useEffect(() => {
        setData(undefined);
        setError(undefined);
        setHidden({});
        if (!pair?.bdb || !pair.bdd) return;
        loadBackground(source, pair.bdb, pair.bdd).then(setData, (e) =>
            setError(String(e)),
        );
    }, [source, pair]);
    const rendered = useMemo(() => {
        if (!data) return undefined;
        const modules = data.bdb.modules
            .map((m) => m.name)
            .filter((n) => !hidden[n]);
        return renderBackground(data.bdb, data.bdd, {
            modules,
            applyFlips: flips,
            crop: true,
        });
    }, [data, hidden, flips]);
    const placed = useMemo<Placed | undefined>(
        () =>
            rendered
                ? {
                      image: new ImageData(
                          rendered.rgba,
                          rendered.width,
                          rendered.height,
                      ),
                      x: 0,
                      y: 0,
                  }
                : undefined,
        [rendered],
    );
    const bounds = useMemo(() => boundsOf(placed ? [placed] : []), [placed]);
    if (!pair) return null;
    if (!pair.bdb || !pair.bdd) {
        return (
            <div className="stage-wrap stage-empty">
                <p>
                    {pair.key} needs both a BDB and a BDD file; only one is in
                    the folder.
                </p>
            </div>
        );
    }
    if (error)
        return (
            <div className="stage-wrap stage-empty">
                <p>
                    Could not read {pair.key}: {error}
                </p>
            </div>
        );
    if (!data || !rendered)
        return (
            <div className="stage-wrap stage-empty">
                <p>Loading…</p>
            </div>
        );
    return (
        <>
            <StageCanvas
                placed={placed}
                bounds={bounds}
                scale={Math.max(1, Math.round(scale / 2))}
                origin={false}
                shrink
                caption={
                    <>
                        <b>{data.bdb.name}</b> · {rendered.width}×
                        {rendered.height} drawn · {data.bdb.blocks.length}{' '}
                        blocks
                    </>
                }
            />
            <div className="transport">
                <label className="check" data-ico="box">
                    <input
                        type="checkbox"
                        checked={flips}
                        onChange={(e) => setFlips(e.target.checked)}
                    />{' '}
                    Apply block flips
                </label>
                <button
                    type="button"
                    data-ico="download"
                    title="Save the whole background as a PNG at 1:1"
                    onClick={() => void savePng(data.bdb.name, placed)}
                >
                    Export background (PNG)
                </button>
            </div>
            <Meta>
                <section>
                    <h2>Background</h2>
                    <Detail
                        rows={[
                            ['Name', data.bdb.name],
                            [
                                'Size',
                                `${data.bdb.xSize}×${data.bdb.ySize}×${data.bdb.zSize}`,
                            ],
                            ['Modules', data.bdb.modules.length],
                            ['Blocks', data.bdb.blocks.length],
                            ['Images', data.bdd.images.length],
                            ['Palettes', data.bdd.palettes.length],
                            [
                                'Missing',
                                rendered.missing.length
                                    ? rendered.missing
                                          .map((m) => hex(m, 2))
                                          .join(' ')
                                    : 'none',
                            ],
                        ]}
                    />
                </section>
                <section>
                    <h2>Modules</h2>
                    {data.bdb.modules.map((m) => (
                        <label key={m.name} className="check module-check">
                            <input
                                type="checkbox"
                                checked={!hidden[m.name]}
                                onChange={(e) =>
                                    setHidden((h) => ({
                                        ...h,
                                        [m.name]: !e.target.checked,
                                    }))
                                }
                            />
                            <span className="mono">{m.name}</span>
                            <small>
                                x {m.left}–{m.right} · y {m.top}–{m.bottom}
                            </small>
                        </label>
                    ))}
                </section>
                {[...data.bdb.warnings, ...data.bdd.warnings].length > 0 && (
                    <section className="about">
                        <h2>Warnings</h2>
                        {[...data.bdb.warnings, ...data.bdd.warnings].map(
                            (w) => (
                                <p key={w}>{w}</p>
                            ),
                        )}
                    </section>
                )}
            </Meta>
        </>
    );
}

function LodStage({
    source,
    path,
    onShowImage,
}: StageProps & { path: string }) {
    const entry = source.index.entries.find((e) => e.path === path);
    const [lod, setLod] = useState<LodFile>();
    const [check, setCheck] = useState<
        Record<string, { found: number; missing: string[] }>
    >({});
    useEffect(() => {
        setLod(undefined);
        setCheck({});
        if (entry) loadLod(source, entry).then(setLod);
    }, [source, entry]);
    const groups = useMemo(
        () => (lod ? [...lodImagesByLibrary(lod).entries()] : []),
        [lod],
    );
    const resolveLib = useCallback(
        (key: string): FolderEntry | undefined => {
            const lib = lod?.libraries.find((l) => l.key === key);
            return lib ? source.index.resolve(lib.path, 'img') : undefined;
        },
        [lod, source],
    );
    const runCheck = useCallback(async () => {
        const out: Record<string, { found: number; missing: string[] }> = {};
        for (const [key, names] of groups) {
            const f = resolveLib(key);
            if (!f) continue;
            const lib = await loadImg(source, f);
            const have = new Set(
                lib.images.map((i) => i.imageHeader.name.toUpperCase()),
            );
            const missing = names.filter((n) => !have.has(n.toUpperCase()));
            out[key] = { found: names.length - missing.length, missing };
        }
        setCheck(out);
    }, [groups, resolveLib, source]);
    if (!entry) return null;
    if (!lod)
        return (
            <div className="stage-wrap stage-empty">
                <p>Loading…</p>
            </div>
        );
    const total = groups.reduce((n, [, l]) => n + l.length, 0);
    const unresolved = groups.filter(([k]) => !resolveLib(k)).length;
    return (
        <>
            <div className="stage-wrap stage-table">
                <table>
                    <thead>
                        <tr>
                            <th>Library</th>
                            <th>Images</th>
                            <th>In folder</th>
                            <th>Names found</th>
                        </tr>
                    </thead>
                    <tbody>
                        {groups.map(([key, names]) => {
                            const f = resolveLib(key);
                            const c = check[key];
                            return (
                                <tr key={key}>
                                    <td className="mono">
                                        {f ? (
                                            <button
                                                type="button"
                                                className="link"
                                                onClick={() =>
                                                    onShowImage(
                                                        f.path,
                                                        names[0],
                                                    )
                                                }
                                            >
                                                {key}
                                            </button>
                                        ) : (
                                            key
                                        )}
                                    </td>
                                    <td>{names.length}</td>
                                    <td>
                                        {f ? (
                                            f.path
                                        ) : (
                                            <span className="bad">
                                                not found
                                            </span>
                                        )}
                                    </td>
                                    <td>
                                        {c ? (
                                            c.missing.length ? (
                                                <span
                                                    className="bad"
                                                    title={c.missing.join(', ')}
                                                >
                                                    {c.found} ·{' '}
                                                    {c.missing.length} missing
                                                </span>
                                            ) : (
                                                <span className="good">
                                                    all {c.found}
                                                </span>
                                            )
                                        ) : (
                                            '—'
                                        )}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            </div>
            <div className="transport">
                <button
                    type="button"
                    className="play"
                    onClick={() => void runCheck()}
                >
                    Check names
                </button>
                <span className="muted-note">
                    Opens each library and checks that every image the LOD names
                    is in it.
                </span>
            </div>
            <Meta>
                <section>
                    <h2>Load file</h2>
                    <Detail
                        rows={[
                            ['File', fileName(path)],
                            ['Libraries', lod.libraries.length],
                            ['Images', total],
                            ['Not in folder', unresolved],
                            ['Backgrounds', lod.backgrounds.length],
                            ['Header', lod.headerLayout ?? '—'],
                        ]}
                    />
                </section>
                {lod.headerLayout && (
                    <section className="about">
                        <h2>Header layout</h2>
                        <p className="mono">{lod.headerLayout}</p>
                    </section>
                )}
                {lod.backgrounds.length > 0 && (
                    <section>
                        <h2>Backgrounds</h2>
                        {lod.backgrounds.map((b) => (
                            <p key={b} className="mono small">
                                {b}{' '}
                                {source.index.resolve(b, 'bdb')
                                    ? ''
                                    : '(not in folder)'}
                            </p>
                        ))}
                    </section>
                )}
                {lod.warnings.length > 0 && (
                    <section className="about">
                        <h2>Warnings</h2>
                        {lod.warnings.map((w) => (
                            <p key={w}>{w}</p>
                        ))}
                    </section>
                )}
            </Meta>
        </>
    );
}

function About({ onClose }: { onClose: () => void }) {
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (e.key === 'Escape') onClose();
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, [onClose]);
    return (
        <div className="modal-scrim">
            <div className="modal" role="dialog" aria-label="About MKStudio">
                <h2>MKStudio</h2>
                <p>
                    A viewer for Midway TMS34010-era art and build files. It
                    reads a source folder in your browser; nothing is uploaded.
                </p>
                <p>
                    Built on{' '}
                    <a href="https://github.com/tinktinp/img-viewer">
                        img-viewer
                    </a>{' '}
                    by tinktinp (ISC licence), whose parsers and ROM, DCS sound
                    and port viewers are all here; Classic viewer opens them.
                    The layout follows abdulahmad&apos;s NHL9X Studio.
                </p>
                <button type="button" className="ghost-btn" onClick={onClose}>
                    Close
                </button>
            </div>
        </div>
    );
}

function romName(set: LoadedRomSet, i: number) {
    return (
        set.names[i]?.label ??
        set.clean[i]?.name ??
        hex(set.sprites[i].metaAddr, 6)
    );
}

function RomChunks({
    set,
    query,
    open,
    selection,
    onToggle,
    onSelect,
}: {
    set: LoadedRomSet;
    query: string;
    open: Record<string, boolean>;
    selection: Selection | undefined;
    onToggle: (key: string) => void;
    onSelect: (s: Selection) => void;
}) {
    const id = set.entry.id;
    const chunks: ReactNode[] = [];
    for (let c = 0; c < set.groups.length; c++) {
        const { items: members, label } = set.groups[c];
        const key = `${id}#${c}`;
        const items: ReactNode[] = [];
        const selectedHere =
            selection?.kind === 'rom' &&
            selection.set === id &&
            members.includes(selection.index);
        const isOpen = open[key] || selectedHere || query !== '';
        if (isOpen) {
            for (const i of members) {
                const name = romName(set, i);
                if (query && !name.toUpperCase().includes(query)) continue;
                const m = set.sprites[i];
                const named = set.names[i];
                items.push(
                    <Item
                        key={i}
                        name={name}
                        sub={`${named && set.clean[i] ? `${set.clean[i]?.name} · ` : ''}${named || set.clean[i] ? `${hex(m.metaAddr, 6)} · ` : ''}${m.width}×${m.height} · ${m.bpp || 8} bpp${m.zcom ? ' · packed' : ''}`}
                        current={
                            selection?.kind === 'rom' &&
                            selection.set === id &&
                            selection.index === i
                        }
                        onClick={() =>
                            onSelect({ kind: 'rom', set: id, index: i })
                        }
                    />,
                );
            }
            if (query && items.length === 0) continue;
        }
        chunks.push(
            <div key={key}>
                <button
                    type="button"
                    className="group-label is-toggle is-sub"
                    onClick={() => onToggle(key)}
                >
                    {isOpen ? '▾' : '▸'} {fileName(label)} ({members.length})
                </button>
                {items}
            </div>,
        );
    }
    return <>{chunks}</>;
}

/** The whole frame a sprite is a piece of (all pieces merged), else the sprite. */
function placeRomFrame(set: LoadedRomSet, i: number): Placed | undefined {
    const f = set.frames.frameOf.get(i);
    if (f === undefined) return placeRomSprite(set, i);
    // The game draws every piece with the fighter's palette, so the pieces
    // share the first piece's (a later piece's own may be another colour set).
    const list = set.frames.frames[f];
    const palette = set.paletteOf[list[0]];
    const pieces = list
        .map((j) => placeRomSprite(set, j, palette))
        .filter((p): p is Placed => p !== undefined);
    return mergePlaced(pieces);
}

function placeRomSprite(
    set: LoadedRomSet,
    i: number,
    palette?: number,
): Placed | undefined {
    const image = romSpriteImage(set, i, palette);
    if (!image) return undefined;
    const m = set.sprites[i];
    return { image, x: -m.xOffset, y: -m.yOffset };
}

/** Fighter numbers in the strike table (the games' character numbers). */
const MK3_FIGHTERS = [
    'Kano',
    'Sonya',
    'Jax',
    'Nightwolf',
    'Sub-Zero',
    'Stryker',
    'Sindel',
    'Sektor',
    'Cyrax',
    'Kung Lao',
    'Kabal',
    'Sheeva',
    'Shang Tsung',
    'Liu Kang',
    'Smoke',
    'Motaro',
    'Shao Kahn',
    'Kano (spare)',
    'Kano (spare)',
];
const UMK3_FIGHTERS = [
    ...MK3_FIGHTERS.slice(0, 15),
    'Kitana',
    'Jade',
    'Mileena',
    'Scorpion',
    'Reptile',
    'Ermac',
    'Classic Sub-Zero',
    'Human Smoke',
    'Noob Saibot',
    'Motaro',
    'Shao Kahn',
];
function fighterNames(count: number): string[] {
    return count === MK3_FIGHTERS.length
        ? MK3_FIGHTERS
        : count === UMK3_FIGHTERS.length
          ? UMK3_FIGHTERS
          : [];
}
function fighterLabel(i: number, count: number) {
    const name = fighterNames(count)[i];
    return name ? `${i} · ${name}` : `Fighter ${i}`;
}
/** Picks the fighter whose name a clean-room group starts with. */
function fighterIndex(group: string | undefined, count: number) {
    if (!group) return -1;
    return fighterNames(count).findIndex((n) => group.startsWith(n));
}

function RomStage({
    set,
    index,
    scale,
    setScale,
    onSelect,
}: StageProps & { set: LoadedRomSet; index: number }) {
    const [origin, setOrigin] = useState(true);
    // MK3-era frames are two or more strips drawn together: show the whole
    // frame by default, with the single piece one click away.
    const [whole, setWhole] = useState(true);
    const frameNo = set.frames.frameOf.get(index);
    const pieces = frameNo === undefined ? [] : set.frames.frames[frameNo];
    const place = whole ? placeRomFrame : placeRomSprite;
    const placed = useMemo(() => place(set, index), [place, set, index]);
    // Boxes: the hurt box is the picture's own extent (the game tests the
    // bounds of the fighter's current image); hit boxes come from the
    // strike table, found in the program ROM by its shape.
    const strikes = useMemo(
        () =>
            set.entry.kind === 'wolf'
                ? findStrikeTable(set.program)
                : undefined,
        [set],
    );
    const [hurt, setHurt] = useState(false);
    const [fighter, setFighter] = useState(-1);
    const [strike, setStrike] = useState(-1);
    const groupName = set.clean[index]?.group;
    const guess = fighterIndex(groupName, strikes?.fighters.length ?? 0);
    const f = fighter >= 0 ? fighter : guess;
    const strikeList = f >= 0 ? strikes?.fighters[f]?.strikes : undefined;
    const hit = strikeList?.find((x) => x.index === strike);
    const boxes = useMemo(() => {
        const out: Box[] = [];
        if (hurt && placed)
            out.push({
                left: placed.x,
                top: placed.y,
                width: placed.image.width,
                height: placed.image.height,
                color: '#3fb950',
            });
        if (hit)
            out.push({
                left: hit.x - hit.width,
                top: hit.y,
                width: hit.width,
                height: hit.height,
                color: '#f85149',
            });
        return out;
    }, [hurt, placed, hit]);
    // Play the group (a table's images are often an animation's frames in
    // order): one step per whole frame, or per piece with Whole frame off.
    const group = useMemo(
        () => set.groups.find((g) => g.items.includes(index)),
        [set, index],
    );
    const steps = useMemo(() => {
        if (!group) return [];
        if (!whole) return group.items;
        const seen = new Set<number>();
        const out: number[] = [];
        for (const i of group.items) {
            const fr = set.frames.frameOf.get(i);
            if (fr !== undefined) {
                if (seen.has(fr)) continue;
                seen.add(fr);
            }
            out.push(i);
        }
        return out;
    }, [group, whole, set]);
    const [playing, setPlaying] = useState(false);
    const [fps, setFps] = useState(10);
    useEffect(() => {
        if (!playing || steps.length < 2) return;
        const k = steps.indexOf(index);
        const next = steps[(k + 1) % steps.length];
        const t = setTimeout(
            () => onSelect({ kind: 'rom', set: set.entry.id, index: next }),
            1000 / fps,
        );
        return () => clearTimeout(t);
    }, [playing, steps, index, fps, onSelect, set]);
    // While playing, frame the whole loop so the picture doesn't jump about.
    const loopBounds = useMemo(
        () =>
            playing
                ? boundsOf(
                      steps
                          .slice(0, 400)
                          .map((i) => place(set, i))
                          .filter((p): p is Placed => p !== undefined),
                  )
                : undefined,
        [playing, steps, place, set],
    );
    const bounds = useMemo(() => {
        const b = loopBounds
            ? { ...loopBounds }
            : boundsOf(placed ? [placed] : []);
        for (const x of boxes) {
            b.left = Math.min(b.left, x.left);
            b.top = Math.min(b.top, x.top);
            b.right = Math.max(b.right, x.left + x.width);
            b.bottom = Math.max(b.bottom, x.top + x.height);
        }
        return b;
    }, [placed, boxes, loopBounds]);
    const n = set.sprites.length;
    const go = (i: number) =>
        onSelect({ kind: 'rom', set: set.entry.id, index: (i + n) % n });
    useKeys({
        ArrowLeft: () => go(index - 1),
        ArrowRight: () => go(index + 1),
        ' ': () => setPlaying((p) => !p),
        '+': () => setScale(Math.min(8, scale + 1)),
        '-': () => setScale(Math.max(1, scale - 1)),
    });
    const strip = useMemo(() => {
        const from = Math.max(0, index - 6);
        const to = Math.min(set.sprites.length, from + 14);
        const out: { i: number; label: string; placed?: Placed }[] = [];
        for (let i = from; i < to; i++)
            out.push({
                i,
                label: romName(set, i),
                placed: place(set, i),
            });
        return out;
    }, [place, set, index]);
    const m = set.sprites[index];
    if (!m) return null;
    const palette = set.paletteOf[index];
    return (
        <>
            <StageCanvas
                placed={placed}
                bounds={bounds}
                scale={scale}
                origin={origin}
                boxes={boxes}
                caption={
                    <>
                        <b>{romName(set, index)}</b> · {set.entry.label} ·
                        header {index + 1} of {n}
                        {pieces.length > 1
                            ? whole
                                ? ` · whole frame (${pieces.length} pieces)`
                                : ` · piece ${pieces.indexOf(index) + 1} of ${pieces.length}`
                            : ''}
                        {placed ? '' : ' · could not decode'}
                    </>
                }
            />
            <div className="transport">
                <button
                    type="button"
                    data-ico="prev"
                    onClick={() => go(index - 1)}
                >
                    Prev
                </button>
                <button
                    type="button"
                    className="play"
                    data-ico={playing ? 'pause' : 'play'}
                    onClick={() => setPlaying((p) => !p)}
                    disabled={steps.length < 2}
                    title={`Plays this group's ${steps.length} ${whole ? 'frames' : 'images'} in order`}
                >
                    {playing ? 'Pause' : 'Play group'}
                </button>
                <button
                    type="button"
                    data-ico="next"
                    onClick={() => go(index + 1)}
                >
                    Next
                </button>
                <label className="field slim">
                    <span>
                        Frames/s <b>{fps}</b>
                    </span>
                    <input
                        type="range"
                        min={1}
                        max={60}
                        step={1}
                        value={fps}
                        onChange={(e) => setFps(Number(e.target.value))}
                    />
                </label>
                <label className="check" data-ico="target">
                    <input
                        type="checkbox"
                        checked={origin}
                        onChange={(e) => setOrigin(e.target.checked)}
                    />{' '}
                    Animation point
                </label>
                <label className="check" data-ico="layers">
                    <input
                        type="checkbox"
                        checked={whole}
                        onChange={(e) => setWhole(e.target.checked)}
                    />{' '}
                    Whole frame
                </label>
                <button
                    type="button"
                    data-ico="download"
                    title="Save the shown picture as a PNG at 1:1"
                    onClick={() => void savePng(romName(set, index), placed)}
                >
                    Export frame (PNG)
                </button>
                <button
                    type="button"
                    data-ico="zip"
                    disabled={steps.length === 0}
                    title={`Save this group's ${steps.length} ${whole ? 'frames' : 'images'} as PNGs in one ZIP, in order`}
                    onClick={() =>
                        void saveZip(
                            group?.label ?? set.entry.label,
                            steps.map((i) => ({
                                name: romName(set, i),
                                placed: place(set, i),
                            })),
                        )
                    }
                >
                    Export group (ZIP)
                </button>
                <StepSlider
                    label="Header"
                    value={index}
                    count={n}
                    onChange={go}
                />
            </div>
            <Filmstrip
                items={strip}
                current={strip.findIndex((s) => s.i === index)}
                onPick={(k) => go(strip[k].i)}
            />
            <Meta>
                <section>
                    <h2>Image header</h2>
                    <Detail
                        rows={[
                            [
                                'Original name',
                                set.names[index]
                                    ? `${set.names[index]?.label} (from your ${set.names[index]?.file})`
                                    : 'none (open a source folder with the image header tables to see the original names)',
                            ],
                            [
                                'Clean name',
                                set.clean[index]?.name ??
                                    (set.cleanSheet
                                        ? 'not named yet'
                                        : 'no clean-room names for this ROM yet'),
                            ],
                            ['At', `${hex(m.metaAddr, 6)} in program`],
                            ['Size', `${m.width}×${m.height}`],
                            ['Anim point', `${m.xOffset}, ${m.yOffset}`],
                            ['Graphics', `bit ${hex(m.pointer, 8)}`],
                            ['Bits/pixel', m.bpp || 8],
                            [
                                'Packed',
                                m.zcom
                                    ? `yes · lead ×${1 << m.lmult} · trail ×${1 << m.tmult}`
                                    : 'no',
                            ],
                            [
                                'Palette',
                                palette !== undefined
                                    ? `${hex(palette, 6)} in program${m.paletteAddr ? '' : " (its frame's or fighter's)"}`
                                    : 'none found',
                            ],
                        ]}
                    />
                </section>
                <section>
                    <h2>Boxes</h2>
                    <label className="check">
                        <input
                            type="checkbox"
                            checked={hurt}
                            onChange={(e) => setHurt(e.target.checked)}
                        />
                        Hurt box (the drawn frame's extent)
                    </label>
                    {strikes ? (
                        <div className="box-pick">
                            <label>
                                Fighter{' '}
                                <select
                                    value={f}
                                    onChange={(e) => {
                                        setFighter(Number(e.target.value));
                                        setStrike(-1);
                                    }}
                                >
                                    <option value={-1}>Choose…</option>
                                    {strikes.fighters.map((x) => (
                                        <option
                                            key={x.fighter}
                                            value={x.fighter}
                                        >
                                            {fighterLabel(
                                                x.fighter,
                                                strikes.fighters.length,
                                            )}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            <label>
                                Hit box{' '}
                                <select
                                    value={strike}
                                    onChange={(e) =>
                                        setStrike(Number(e.target.value))
                                    }
                                >
                                    <option value={-1}>None</option>
                                    {strikeList?.map((x) => (
                                        <option key={x.index} value={x.index}>
                                            Strike {x.index}: {x.width}×
                                            {x.height}
                                        </option>
                                    ))}
                                </select>
                            </label>
                            {hit && (
                                <p className="muted-note">
                                    {hit.width}×{hit.height},{' '}
                                    {hit.x - hit.width} to {hit.x} across and{' '}
                                    {hit.y} to {hit.y + hit.height} down from
                                    the animation point, facing right. Which
                                    strike a move uses is set in the moves code.
                                </p>
                            )}
                        </div>
                    ) : (
                        <p className="muted-note">
                            Hit boxes: no strike table found in this program ROM
                            (MK3, UMK3 and WaveNet have one).
                        </p>
                    )}
                </section>
                <section className="about">
                    <h2>How these are found</h2>
                    <p>
                        No LOD is needed. The program ROM is scanned for headers
                        whose graphics address falls inside the graphics ROMs
                        and whose size and animation point look sane
                        (img-viewer&apos;s scanner), so a few entries can be
                        false hits.
                    </p>
                </section>
                <section>
                    <h2>ROM set</h2>
                    <Detail
                        rows={[
                            ['Files', set.entry.files.length],
                            [
                                'Program',
                                `${(set.program.length / 1024) | 0} KB`,
                            ],
                            [
                                'Graphics',
                                `${(set.gfx.length / 1048576).toFixed(1)} MB`,
                            ],
                            ['Headers', n],
                        ]}
                    />
                    {set.warnings.map((w) => (
                        <p key={w} className="muted-note">
                            {w}
                        </p>
                    ))}
                </section>
            </Meta>
        </>
    );
}
