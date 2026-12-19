/**
 * MKStudio's main screen, laid out like NHL9X Studio: a header with the open
 * buttons and scale, a list on the left with mode tabs and search, the stage
 * with transport and filmstrip in the middle, and details on the right.
 */
import {
    type BdbFile,
    type BddFile,
    type FolderEntry,
    type ImageLibrary,
    type LodFile,
    lodImagesByLibrary,
    renderBackground,
    type SequenceScript,
} from '@mkstudio/formats';
import {
    type ChangeEvent,
    createContext,
    type ReactNode,
    useCallback,
    useContext,
    useEffect,
    useMemo,
    useRef,
    useState,
} from 'react';
import { createPortal } from 'react-dom';
import {
    type Bounds,
    boundsOf,
    drawPlaced,
    drawThumb,
    framesOf,
    type Placed,
    placeFrame,
    placeImage,
} from './draw';
import {
    dirOf,
    fileName,
    loadBackground,
    loadImg,
    loadLod,
    openSourceFolder,
    type SourceFolder,
} from './source';
import './studio.css';

const MetaTarget = createContext<HTMLElement | null>(null);

type Mode = 'images' | 'anims' | 'backgrounds' | 'lods';

const MODES: { id: Mode; label: string; icon: string }[] = [
    { id: 'images', label: 'Images', icon: '▣' },
    { id: 'anims', label: 'Anims', icon: '▶' },
    { id: 'backgrounds', label: 'Backgrounds', icon: '▤' },
    { id: 'lods', label: 'Load files', icon: '≡' },
];

/** Ticks per second for playback. The hardware runs near this; adjustable. */
const DEFAULT_TICK_HZ = 54.7;

type Selection =
    | { kind: 'image'; file: string; index: number }
    | { kind: 'anim'; file: string; index: number; script: boolean }
    | { kind: 'background'; key: string }
    | { kind: 'lod'; file: string };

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
    const folderInput = useRef<HTMLInputElement>(null);

    const onFolder = useCallback((e: ChangeEvent<HTMLInputElement>) => {
        if (!e.target.files?.length) return;
        const src = openSourceFolder(Array.from(e.target.files));
        setSource(src);
        setLibs({});
        setOpen({});
        setSelection(undefined);
        e.target.value = '';
    }, []);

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
        },
        [mode, ensureLib],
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
        ? `${source.name} · ${source.index.byKind.img.length} IMG · ${source.index.byKind.lod.length} LOD · ${source.index.backgrounds.length} backgrounds`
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
                    <div className="open-files">
                        <button
                            type="button"
                            className="ghost-btn"
                            onClick={() => setAbout(true)}
                        >
                            About
                        </button>
                        <button
                            type="button"
                            className="ghost-btn"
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
                            aria-selected={mode === m.id}
                            onClick={() => setMode(m.id)}
                        >
                            <span className="mode-icon">{m.icon}</span>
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
                    {source ? (
                        <Catalog
                            source={source}
                            mode={mode}
                            query={query.trim().toUpperCase()}
                            open={open}
                            libs={libs}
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
                <p className="keys">← → step · Space play · + − scale</p>
            </aside>

            <aside className="meta-panel" ref={setMetaEl} />

            <main className="stage-panel">
                {source && selection ? (
                    <MetaTarget.Provider value={metaEl}>
                        <StageFor
                            source={source}
                            selection={selection}
                            libs={libs}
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
    selection,
    onToggle,
    onSelect,
}: CatalogProps) {
    const { index } = source;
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
                        : lib.sequences.length + lib.scripts.length
                    : undefined;
                return (
                    <div key={e.path}>
                        <button
                            type="button"
                            className="group-label is-toggle"
                            onClick={() => onToggle(e.path)}
                            title={e.path}
                        >
                            {isOpen ? '▾' : '▸'} {fileName(e.path)}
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

function Item({
    name,
    sub,
    current,
    onClick,
}: {
    name: string;
    sub?: string;
    current?: boolean;
    onClick: () => void;
}) {
    const ref = useRef<HTMLButtonElement>(null);
    useEffect(() => {
        if (current) ref.current?.scrollIntoView({ block: 'nearest' });
    }, [current]);
    return (
        <button
            ref={ref}
            type="button"
            className={`item${current ? ' is-current' : ''}`}
            onClick={onClick}
        >
            <span className="name">{name}</span>
            {sub && <span className="sub">{sub}</span>}
        </button>
    );
}

interface StageProps {
    source: SourceFolder;
    selection: Selection;
    libs: Record<string, ImageLibrary>;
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
    if (selection.kind === 'background')
        return <BackgroundStage {...props} path={selection.key} />;
    return <LodStage {...props} path={selection.file} />;
}

function useKeys(handlers: Record<string, () => void>) {
    const ref = useRef(handlers);
    ref.current = handlers;
    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (
                e.target instanceof HTMLInputElement ||
                e.target instanceof HTMLSelectElement
            )
                return;
            const h = ref.current[e.key];
            if (h) {
                e.preventDefault();
                h();
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);
}

function StageCanvas({
    placed,
    bounds,
    scale,
    origin,
    caption,
    shrink,
}: {
    placed?: Placed;
    bounds: Bounds;
    scale: number;
    origin: boolean;
    caption?: ReactNode;
    shrink?: boolean;
}) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const c = ref.current;
        if (!c) return;
        const draw = () =>
            drawPlaced(c, placed, bounds, scale, { origin, fit: true, shrink });
        draw();
        const ro = new ResizeObserver(draw);
        ro.observe(c);
        return () => ro.disconnect();
    }, [placed, bounds, scale, origin, shrink]);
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

function ThumbCanvas({ placed }: { placed?: Placed }) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        if (ref.current) drawThumb(ref.current, placed);
    }, [placed]);
    return <canvas ref={ref} width={78} height={72} />;
}

function Meta({ children }: { children: ReactNode }) {
    const target = useContext(MetaTarget);
    return target ? createPortal(children, target) : null;
}

function Detail({ rows }: { rows: [string, ReactNode][] }) {
    return (
        <dl className="detail">
            {rows.map(([k, v]) => (
                <div key={k} style={{ display: 'contents' }}>
                    <dt>{k}</dt>
                    <dd>{v}</dd>
                </div>
            ))}
        </dl>
    );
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
    const image = lib.images[index];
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
            placed: placeImage(lib, im),
        }));
    }, [lib, index]);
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
                <button type="button" onClick={() => go(index - 1)}>
                    Prev
                </button>
                <button type="button" onClick={() => go(index + 1)}>
                    Next
                </button>
                <label className="check">
                    <input
                        type="checkbox"
                        checked={origin}
                        onChange={(e) => setOrigin(e.target.checked)}
                    />{' '}
                    Animation point
                </label>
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
                <button type="button" onClick={() => go(step - 1)}>
                    Prev
                </button>
                <button
                    type="button"
                    className="play"
                    onClick={() => setPlaying((p) => !p)}
                >
                    {playing ? 'Pause' : 'Play'}
                </button>
                <button type="button" onClick={() => go(step + 1)}>
                    Next
                </button>
                <label className="check">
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
                <label className="check">
                    <input
                        type="checkbox"
                        checked={flips}
                        onChange={(e) => setFlips(e.target.checked)}
                    />{' '}
                    Apply block flips
                </label>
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
