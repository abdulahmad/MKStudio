/**
 * The Sound tab, laid out like NHL9X Studio's Audio tab: the list holds the
 * sound calls (grouped by the headings of the user's playlist file), the
 * streams of each DCS sound ROM set and loose source samples; the stage has a
 * title block, Play / Stop, volume, a progress bar, the tracks of a sound call
 * on a timeline (or a stream's waveform) and its events; the details panel
 * says what it is and what uses it.
 */
import { DCS_FRAME_SECONDS, type Timeline } from '@mkstudio/formats';
import {
    type ReactNode,
    useCallback,
    useEffect,
    useRef,
    useState,
} from 'react';
import { Detail, Item, Meta, useKeys } from './parts';
import {
    type CallRow,
    elapsed,
    fileName,
    formatTime,
    getVolume,
    nowPlaying,
    numberList,
    onPlayingChange,
    playBuffer,
    playCall,
    rowTimeline,
    type SampleEntry,
    type SoundIndex,
    type SoundSet,
    type StreamEntry,
    sampleBuffer,
    sampleGroups,
    setVolume,
    stopAll,
    streamBuffer,
    streamLabel,
    streamSeconds,
    trackList,
} from './sound';
import type { SourceFolder } from './source';

export type SoundSelection =
    | { kind: 'call'; set: string; row: string }
    | { kind: 'stream'; set: string; index: number }
    | { kind: 'sample'; path: string };

const LIST_MAX = 500;

const selKey = (s: SoundSelection) =>
    s.kind === 'call'
        ? `call:${s.set}:${s.row}`
        : s.kind === 'stream'
          ? `stream:${s.set}:${s.index}`
          : `sample:${s.path}`;

/** Re-renders while something plays. */
function usePlaying() {
    const [, tick] = useState(0);
    useEffect(() => onPlayingChange(() => tick((n) => n + 1)), []);
    return nowPlaying();
}

function useFrame(active: boolean) {
    const [, tick] = useState(0);
    useEffect(() => {
        if (!active) return;
        let id = requestAnimationFrame(function f() {
            tick((n) => n + 1);
            id = requestAnimationFrame(f);
        });
        return () => cancelAnimationFrame(id);
    }, [active]);
}

function rowName(row: CallRow) {
    return row.lists[0].description || `Playlist ${row.lists[0].number}`;
}

function rowNumber(row: CallRow) {
    return numberList(row.lists.map((l) => l.number));
}

/** Rows to list, in the order the user can step through them. */
export function soundOrder(
    index: SoundIndex,
    query: string,
    open: Record<string, boolean>,
): SoundSelection[] {
    const out: SoundSelection[] = [];
    for (const g of soundGroups(index, query)) {
        if (!isOpen(g, open, query)) continue;
        out.push(...g.items.slice(0, LIST_MAX));
    }
    return out;
}

interface Group {
    key: string;
    label: string;
    /** The sound ROM set the group belongs to, shown as a heading when there are several. */
    heading?: string;
    loading?: boolean;
    items: SoundSelection[];
    firstOpen: boolean;
}

function isOpen(g: Group, open: Record<string, boolean>, query: string) {
    return open[g.key] ?? (query !== '' || g.firstOpen);
}

function soundGroups(index: SoundIndex, query: string): Group[] {
    const q = query.toUpperCase();
    const groups: Group[] = [];
    const several = index.sets.length > 1;
    for (const set of index.sets) {
        const heading = several ? `Sound ROMs · ${set.label}` : undefined;
        if (index.rows.length && set.item.dcsType === 'romset') {
            const bySection = new Map<string, SoundSelection[]>();
            for (const row of index.rows) {
                if (
                    q &&
                    !rowName(row).toUpperCase().includes(q) &&
                    !row.lists.some((l) =>
                        l.events.some(
                            (e) =>
                                typeof e.args[1] === 'string' &&
                                e.args[1].toUpperCase().includes(q),
                        ),
                    ) &&
                    !rowNumber(row).includes(q)
                )
                    continue;
                const list = bySection.get(row.section) ?? [];
                list.push({ kind: 'call', set: set.id, row: row.key });
                bySection.set(row.section, list);
            }
            let first = groups.length === 0;
            for (const [section, items] of bySection) {
                groups.push({
                    key: `snd:${set.id}:${section}`,
                    label: section,
                    heading,
                    items,
                    firstOpen: first,
                });
                first = false;
            }
        }
        const streams = (set.streams ?? []).filter(
            (s) =>
                !q ||
                streamLabel(s).toUpperCase().includes(q) ||
                String(s.index) === q,
        );
        if (streams.length || !set.streams)
            groups.push({
                key: `snd:${set.id}:streams`,
                label: 'Streams',
                heading,
                loading: !set.streams && !set.error,
                items: streams.map((s) => ({
                    kind: 'stream',
                    set: set.id,
                    index: s.index,
                })),
                firstOpen: groups.length === 0,
            });
    }
    for (const [dir, list] of sampleGroups(index.samples)) {
        const items = list.filter(
            (s) => !q || s.path.toUpperCase().includes(q),
        );
        if (!items.length) continue;
        groups.push({
            key: `snd:samples:${dir}`,
            label: dir,
            heading: 'Source samples',
            items: items.map((s) => ({ kind: 'sample', path: s.path })),
            firstOpen: groups.length === 0,
        });
    }
    return groups;
}

export function SoundCatalog({
    index,
    query,
    open,
    selection,
    onToggle,
    onSelect,
    onPlay,
}: {
    index: SoundIndex | undefined;
    query: string;
    open: Record<string, boolean>;
    selection: SoundSelection | undefined;
    onToggle: (key: string, now: boolean) => void;
    onSelect: (s: SoundSelection) => void;
    onPlay: (s: SoundSelection) => void;
}) {
    const playing = usePlaying();
    if (!index) return <p className="empty-note">Looking for sound files…</p>;
    const groups = soundGroups(index, query);
    if (groups.length === 0)
        return (
            <p className="empty-note">
                {query
                    ? 'Nothing matches.'
                    : 'No sound here. This tab reads DCS sound ROMs (.u2, u2.rom, su2.l1, .bnk, .snd4), names streams from your sound build lists (.LST, .LOC), lists the sound calls of your playlist file (.PLS), and plays source samples (.WAV, .AIF).'}
            </p>
        );
    const sets = new Map(index.sets.map((s) => [s.id, s]));
    const rows = new Map(index.rows.map((r) => [r.key, r]));
    const samples = new Map(index.samples.map((s) => [s.path, s]));
    const current = selection ? selKey(selection) : '';
    return (
        <>
            {groups.map((g, gi) => {
                const isOpenNow = isOpen(g, open, query);
                const showHeading =
                    g.heading && g.heading !== groups[gi - 1]?.heading;
                return (
                    <div key={g.key}>
                        {showHeading && (
                            <p className="group-label is-set">{g.heading}</p>
                        )}
                        <button
                            type="button"
                            className="group-label is-toggle"
                            onClick={() => onToggle(g.key, isOpenNow)}
                        >
                            {isOpenNow ? '▾' : '▸'} {g.label} (
                            {g.loading
                                ? 'reading…'
                                : g.items.length.toLocaleString()}
                            )
                        </button>
                        {isOpenNow &&
                            g.items.slice(0, LIST_MAX).map((s) => {
                                const key = selKey(s);
                                let name = '';
                                let sub = '';
                                if (s.kind === 'call') {
                                    const row = rows.get(s.row);
                                    if (!row) return null;
                                    const set = sets.get(s.set);
                                    const t = rowTimeline(row, set);
                                    name = `${rowNumber(row)} · ${rowName(row)}`;
                                    sub = `${trackList(row)} · ${formatTime(t.length * DCS_FRAME_SECONDS)}${t.loops ? ' · loops until Stop' : ''}`;
                                } else if (s.kind === 'stream') {
                                    const st = sets.get(s.set)?.streams?.[
                                        s.index
                                    ];
                                    if (!st) return null;
                                    name = st.region
                                        ? `${st.index} · ${st.region.name}`
                                        : `Stream ${st.index}`;
                                    sub = `${formatTime(streamSeconds(st))} · ${hex(st.address, 6)}`;
                                } else {
                                    const sm = samples.get(s.path);
                                    if (!sm) return null;
                                    name = fileName(sm.path);
                                    sub =
                                        sm.kind === 'aiff'
                                            ? 'AIFF'
                                            : sm.kind === 'vox'
                                              ? 'OKI ADPCM'
                                              : 'WAV';
                                }
                                return (
                                    <Item
                                        key={key}
                                        name={name}
                                        sub={sub}
                                        current={key === current}
                                        playing={playing?.key === key}
                                        onClick={() => onSelect(s)}
                                        onDoubleClick={() => onPlay(s)}
                                    />
                                );
                            })}
                        {isOpenNow && g.items.length > LIST_MAX && (
                            <p className="empty-note">
                                {(g.items.length - LIST_MAX).toLocaleString()}{' '}
                                more: search to narrow the list.
                            </p>
                        )}
                    </div>
                );
            })}
            {index.sets
                .filter((s) => s.error)
                .map((s) => (
                    <p key={s.id} className="empty-note bad">
                        {s.label}: {s.error}
                    </p>
                ))}
            {index.warnings.map((w) => (
                <p key={w} className="empty-note bad">
                    {w}
                </p>
            ))}
        </>
    );
}

const hex = (n: number, w = 4) =>
    `0x${(n >>> 0).toString(16).toUpperCase().padStart(w, '0')}`;

/** Starts the selection playing (or stops it when it already plays). */
export async function toggleSound(
    src: SourceFolder,
    index: SoundIndex,
    s: SoundSelection,
) {
    const key = selKey(s);
    if (nowPlaying()?.key === key) {
        stopAll();
        return;
    }
    if (s.kind === 'call') {
        const set = index.sets.find((x) => x.id === s.set);
        const row = index.rows.find((r) => r.key === s.row);
        if (set && row) await playCall(key, set, rowTimeline(row, set));
    } else if (s.kind === 'stream') {
        const set = index.sets.find((x) => x.id === s.set);
        const st = set?.streams?.[s.index];
        if (set && st) playBuffer(key, await streamBuffer(set, st.address));
    } else {
        const sm = index.samples.find((x) => x.path === s.path);
        if (sm) playBuffer(key, await sampleBuffer(src, sm));
    }
}

export function SoundStage({
    src,
    index,
    selection,
    order,
    onSelect,
}: {
    src: SourceFolder;
    index: SoundIndex;
    selection: SoundSelection;
    order: SoundSelection[];
    onSelect: (s: SoundSelection) => void;
}) {
    const key = selKey(selection);
    const playing = usePlaying();
    const isPlaying = playing?.key === key;
    useFrame(isPlaying);
    const [error, setError] = useState<string>();
    // biome-ignore lint/correctness/useExhaustiveDependencies: clear the error when the selection changes
    useEffect(() => setError(undefined), [key]);
    const toggle = useCallback(() => {
        toggleSound(src, index, selection).catch((e) =>
            setError(e instanceof Error ? e.message : String(e)),
        );
    }, [src, index, selection]);
    const step = (d: number) => {
        const i = order.findIndex((o) => selKey(o) === key);
        const next = order[i + d];
        if (next) onSelect(next);
    };
    useKeys({
        ' ': toggle,
        Enter: toggle,
        ArrowUp: () => step(-1),
        ArrowDown: () => step(1),
    });

    const set =
        selection.kind !== 'sample'
            ? index.sets.find((s) => s.id === selection.set)
            : undefined;
    let body: ReactNode = null;
    if (selection.kind === 'call' && set) {
        const row = index.rows.find((r) => r.key === selection.row);
        if (row)
            body = (
                <CallView
                    row={row}
                    set={set}
                    index={index}
                    playing={isPlaying}
                    toggle={toggle}
                    onSelect={onSelect}
                />
            );
    } else if (selection.kind === 'stream' && set) {
        const st = set.streams?.[selection.index];
        if (st)
            body = (
                <StreamView
                    st={st}
                    set={set}
                    index={index}
                    playing={isPlaying}
                    toggle={toggle}
                    onSelect={onSelect}
                />
            );
    } else if (selection.kind === 'sample') {
        const sm = index.samples.find((s) => s.path === selection.path);
        if (sm)
            body = (
                <SampleView
                    src={src}
                    sm={sm}
                    playing={isPlaying}
                    toggle={toggle}
                />
            );
    }
    return (
        <div className="stage-wrap sound-panel">
            {body}
            {error && <p className="bad">Could not play: {error}</p>}
        </div>
    );
}

function Controls({
    playing,
    toggle,
    length,
    loops,
    exportName,
    getWav,
}: {
    playing: boolean;
    toggle: () => void;
    length: number;
    loops: boolean;
    exportName?: string;
    getWav?: () => Promise<AudioBuffer | undefined>;
}) {
    const [vol, setVol] = useState(getVolume());
    const t = playing ? elapsed() : 0;
    const shown = loops && length > 0 && t > length ? t % length : t;
    const pct = length > 0 ? Math.min(100, (shown / length) * 100) : 0;
    return (
        <>
            <div className="st-controls">
                <button
                    type="button"
                    className="st-toggle"
                    data-ico={playing ? 'stop' : 'play'}
                    aria-pressed={playing}
                    onClick={toggle}
                >
                    {playing ? 'Stop' : 'Play'}
                </button>
                <label className="st-volume">
                    Volume
                    <input
                        type="range"
                        min={0}
                        max={1}
                        step={0.01}
                        value={vol}
                        onChange={(e) => {
                            const v = Number(e.target.value);
                            setVol(v);
                            setVolume(v);
                        }}
                    />
                </label>
                {getWav && exportName && (
                    <button
                        type="button"
                        className="ghost-btn"
                        data-ico="download"
                        onClick={async () => {
                            const b = await getWav();
                            if (b) download(exportName, bufferToWav(b));
                        }}
                    >
                        Export WAV
                    </button>
                )}
            </div>
            <div className="st-progress">
                <div
                    className={`st-bar${loops && t > length ? ' is-loop' : ''}`}
                    style={{ width: `${pct}%` }}
                />
            </div>
            <p className="st-time mono">
                {formatTime(shown)} / {formatTime(length)}
                {loops ? ' · one pass, loops until Stop' : ''}
            </p>
            <p className="st-status">{playing ? 'Playing' : 'Stopped'}</p>
        </>
    );
}

function CallView({
    row,
    set,
    index,
    playing,
    toggle,
    onSelect,
}: {
    row: CallRow;
    set: SoundSet;
    index: SoundIndex;
    playing: boolean;
    toggle: () => void;
    onSelect: (s: SoundSelection) => void;
}) {
    const timeline = rowTimeline(row, set);
    const [view, setView] = useState<'roll' | 'events'>('roll');
    const list = row.lists[0];
    const F = DCS_FRAME_SECONDS;
    const regions = [
        ...new Set(
            list.events
                .filter((e) => e.op === 'play' && typeof e.args[1] === 'string')
                .map((e) => String(e.args[1])),
        ),
    ];
    const missing = regions.filter((r) => !set.byName?.get(r.toUpperCase()));
    const t = playing ? elapsed() / F : -1;
    return (
        <>
            <p className="st-kind">
                Sound call{' '}
                {numberList(
                    row.calls.length
                        ? row.calls
                        : row.lists.map((l) => l.number),
                )}
            </p>
            <h3>{rowName(row)}</h3>
            <p className="st-note">
                {row.section} · {trackList(row)}
            </p>
            <Controls
                playing={playing}
                toggle={toggle}
                length={timeline.length * F}
                loops={timeline.loops}
            />
            <div className="st-seq">
                <div className="st-seq-head">
                    <span className="st-seq-title">Tracks</span>
                    <span className="st-seq-tabs">
                        <button
                            type="button"
                            className="st-seq-tab"
                            data-ico="roll"
                            aria-pressed={view === 'roll'}
                            onClick={() => setView('roll')}
                        >
                            Roll
                        </button>
                        <button
                            type="button"
                            className="st-seq-tab"
                            data-ico="list"
                            aria-pressed={view === 'events'}
                            onClick={() => setView('events')}
                        >
                            Events
                        </button>
                    </span>
                </div>
                {view === 'roll' ? (
                    <TrackRoll timeline={timeline} at={t} />
                ) : (
                    <pre className="st-events">{eventsText(row)}</pre>
                )}
            </div>
            <p className="st-seq-note">
                Each lane is a DCS track. A block is a region (a compressed
                sample in the sound ROMs) from the moment the playlist starts it
                until it ends, the next region on that track cuts it off, or a
                stop. Striped blocks loop until something stops them. Timing is
                in DCS frames of 7.68 ms, as the playlist gives it.
            </p>
            {missing.length > 0 && (
                <p className="st-seq-note bad">
                    Not in these ROMs (or not matched to a stream):{' '}
                    {missing.join(', ')}. Those parts stay silent.
                </p>
            )}
            <Meta>
                <section>
                    <h2>Sound call</h2>
                    <Detail
                        rows={[
                            ['Call', numberList(row.calls)],
                            ['Playlist', rowNumber(row)],
                            ['Plays on', trackList(row)],
                            ['Section', row.section],
                            [
                                'Length',
                                `${formatTime(timeline.length * F)}${timeline.loops ? ' · loops until Stop' : ''}`,
                            ],
                            ['Events', list.events.length],
                            [
                                'Source',
                                `${index.playlists?.file ?? ''} line ${list.line}`,
                            ],
                        ]}
                    />
                </section>
                <section>
                    <h2>Regions</h2>
                    <div className="link-list">
                        {regions.map((r) => {
                            const st = set.byName?.get(r.toUpperCase());
                            return st ? (
                                <button
                                    key={r}
                                    type="button"
                                    className="link"
                                    onClick={() =>
                                        onSelect({
                                            kind: 'stream',
                                            set: set.id,
                                            index: st.index,
                                        })
                                    }
                                >
                                    {r} · {formatTime(streamSeconds(st))}
                                </button>
                            ) : (
                                <span key={r} className="muted-note">
                                    {r} · not found
                                </span>
                            );
                        })}
                    </div>
                </section>
            </Meta>
        </>
    );
}

function eventsText(row: CallRow): string {
    const list = row.lists[0];
    let t = 0;
    const out = [`playlist ${list.number}, track ${list.track}`];
    for (const e of list.events) {
        t += e.wait;
        const args = e.args
            .map((a) => (typeof a === 'string' ? `'${a}'` : String(a)))
            .join(', ');
        out.push(
            `${String(t).padStart(6)}  +${String(e.wait).padEnd(5)} ${e.op.padEnd(12)} ${args}`,
        );
    }
    return out.join('\n');
}

const LANE_COLORS = [
    '#f0b429',
    '#4cc9f0',
    '#8fd0a8',
    '#f28482',
    '#b39ddb',
    '#e9c46a',
    '#90be6d',
    '#ff9f1c',
];

function TrackRoll({ timeline, at }: { timeline: Timeline; at: number }) {
    const ref = useRef<HTMLCanvasElement>(null);
    // Two passes of a looping playlist, so the loop point shows.
    const domain = Math.max(
        1,
        timeline.loops ? timeline.length * 2 : timeline.length,
    );
    const tracks = timeline.tracks.length ? timeline.tracks : [0];
    useEffect(() => {
        const c = ref.current;
        if (!c) return;
        const draw = () => {
            const dpr = window.devicePixelRatio || 1;
            const w = c.clientWidth;
            const laneH = 34;
            const h = tracks.length * laneH + 22;
            c.style.height = `${h}px`;
            c.width = Math.round(w * dpr);
            c.height = Math.round(h * dpr);
            const g = c.getContext('2d');
            if (!g) return;
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
            g.fillStyle = '#101418';
            g.fillRect(0, 0, w, h);
            const left = 46;
            const x = (f: number) => left + (f / domain) * (w - left - 6);
            g.font = '11px ui-monospace, monospace';
            // Seconds ruler.
            const secs = domain * DCS_FRAME_SECONDS;
            const stepS =
                secs > 120
                    ? 30
                    : secs > 40
                      ? 10
                      : secs > 12
                        ? 2
                        : secs > 4
                          ? 1
                          : 0.25;
            g.fillStyle = '#8ea0b0';
            g.strokeStyle = '#24303a';
            for (let s = 0; s <= secs; s += stepS) {
                const px = x(s / DCS_FRAME_SECONDS);
                g.beginPath();
                g.moveTo(px, 16);
                g.lineTo(px, h);
                g.stroke();
                g.fillText(formatTime(s), px + 2, 11);
            }
            if (timeline.loops) {
                g.strokeStyle = '#f0b42988';
                g.setLineDash([4, 3]);
                g.beginPath();
                g.moveTo(x(timeline.length), 14);
                g.lineTo(x(timeline.length), h);
                g.stroke();
                g.setLineDash([]);
            }
            tracks.forEach((track, i) => {
                const y = 20 + i * laneH;
                g.fillStyle = '#1a2129';
                g.fillRect(left, y, w - left - 6, laneH - 6);
                const color = LANE_COLORS[track % LANE_COLORS.length];
                g.fillStyle = color;
                g.fillText(`T${track}`, 8, y + 18);
                for (const p of timeline.plays) {
                    if (p.track !== track || p.start > domain) continue;
                    const x0 = x(p.start);
                    const x1 = x(Math.min(domain, p.end));
                    g.fillStyle = `${color}55`;
                    g.fillRect(x0, y + 2, Math.max(2, x1 - x0 - 1), laneH - 10);
                    if (!Number.isFinite(p.end) || p.repeat !== 1) {
                        g.save();
                        g.beginPath();
                        g.rect(x0, y + 2, Math.max(2, x1 - x0 - 1), laneH - 10);
                        g.clip();
                        g.strokeStyle = `${color}66`;
                        for (let sx = x0 - laneH; sx < x1; sx += 8) {
                            g.beginPath();
                            g.moveTo(sx, y + laneH);
                            g.lineTo(sx + laneH, y);
                            g.stroke();
                        }
                        g.restore();
                    }
                    g.fillStyle = color;
                    g.fillRect(x0, y + 2, 2, laneH - 10);
                    if (x1 - x0 > 30) {
                        g.save();
                        g.beginPath();
                        g.rect(x0, y, x1 - x0 - 3, laneH);
                        g.clip();
                        g.fillStyle = '#e8eef3';
                        g.fillText(p.region, x0 + 5, y + 18);
                        g.restore();
                    }
                }
            });
            if (at >= 0) {
                const px = x(Math.min(at, domain));
                g.fillStyle = '#f0b429';
                g.fillRect(px - 1, 14, 2, h - 14);
            }
        };
        draw();
        const ro = new ResizeObserver(draw);
        ro.observe(c);
        return () => ro.disconnect();
    }, [timeline, at, domain, tracks]);
    return <canvas ref={ref} className="st-roll-canvas" />;
}

function Waveform({
    buffer,
    at,
}: {
    buffer: AudioBuffer | undefined;
    at: number;
}) {
    const ref = useRef<HTMLCanvasElement>(null);
    useEffect(() => {
        const c = ref.current;
        if (!c) return;
        const draw = () => {
            const dpr = window.devicePixelRatio || 1;
            const w = c.clientWidth;
            const h = 160;
            c.style.height = `${h}px`;
            c.width = Math.round(w * dpr);
            c.height = Math.round(h * dpr);
            const g = c.getContext('2d');
            if (!g) return;
            g.setTransform(dpr, 0, 0, dpr, 0, 0);
            g.fillStyle = '#101418';
            g.fillRect(0, 0, w, h);
            g.fillStyle = '#24303a';
            g.fillRect(0, h / 2, w, 1);
            if (!buffer) return;
            const d = buffer.getChannelData(0);
            const per = Math.max(1, Math.floor(d.length / w));
            g.fillStyle = '#4cc9f0';
            for (let x = 0; x < w; x++) {
                let lo = 1;
                let hi = -1;
                for (
                    let i = x * per, e = Math.min(d.length, i + per);
                    i < e;
                    i++
                ) {
                    const v = d[i];
                    if (v < lo) lo = v;
                    if (v > hi) hi = v;
                }
                if (hi < lo) continue;
                const y0 = ((1 - hi) / 2) * h;
                const y1 = ((1 - lo) / 2) * h;
                g.fillRect(x, y0, 1, Math.max(1, y1 - y0));
            }
            if (at >= 0) {
                g.fillStyle = '#f0b429';
                g.fillRect((at / buffer.duration) * w - 1, 0, 2, h);
            }
        };
        draw();
        const ro = new ResizeObserver(draw);
        ro.observe(c);
        return () => ro.disconnect();
    }, [buffer, at]);
    return <canvas ref={ref} className="st-roll-canvas" />;
}

function useBuffer(
    load: () => Promise<AudioBuffer>,
    key: string,
): AudioBuffer | undefined {
    const [b, setB] = useState<AudioBuffer>();
    const loadRef = useRef(load);
    loadRef.current = load;
    // biome-ignore lint/correctness/useExhaustiveDependencies: reload when the key changes
    useEffect(() => {
        setB(undefined);
        let live = true;
        loadRef
            .current()
            .then((x) => {
                if (live) setB(x);
            })
            .catch(() => {});
        return () => {
            live = false;
        };
    }, [key]);
    return b;
}

function StreamView({
    st,
    set,
    index,
    playing,
    toggle,
    onSelect,
}: {
    st: StreamEntry;
    set: SoundSet;
    index: SoundIndex;
    playing: boolean;
    toggle: () => void;
    onSelect: (s: SoundSelection) => void;
}) {
    const buffer = useBuffer(
        () => streamBuffer(set, st.address),
        `${set.id}:${st.address}`,
    );
    const usedBy = st.region
        ? index.rows.filter((r) =>
              r.lists[0].events.some(
                  (e) =>
                      e.op === 'play' &&
                      typeof e.args[1] === 'string' &&
                      e.args[1].toUpperCase() === st.region?.name.toUpperCase(),
              ),
          )
        : [];
    const length = streamSeconds(st);
    return (
        <>
            <p className="st-kind">Stream {st.index}</p>
            <h3>{streamLabel(st)}</h3>
            <p className="st-note">{set.label}</p>
            <Controls
                playing={playing}
                toggle={toggle}
                length={length}
                loops={false}
                exportName={`${streamLabel(st)}.wav`}
                getWav={() => streamBuffer(set, st.address)}
            />
            <div className="st-seq">
                <div className="st-seq-head">
                    <span className="st-seq-title">Waveform</span>
                </div>
                <Waveform buffer={buffer} at={playing ? elapsed() : -1} />
            </div>
            <p className="st-seq-note">
                Decoded from the sound ROMs by the DCS decoder (31,250 Hz, 240
                samples a frame).
                {st.region
                    ? ` The name comes from ${st.region.file ?? 'your sound list'}, matched by frame count and stored length.`
                    : ' Add your sound build lists (.LST or .LOC) to the folder to name streams.'}
            </p>
            <Meta>
                <section>
                    <h2>Stream</h2>
                    <Detail
                        rows={[
                            ['Name', st.region?.name ?? '—'],
                            ['Stream', st.index],
                            ['Address', hex(st.address, 6)],
                            ['Frames', st.frames.toLocaleString()],
                            ['Length', formatTime(length)],
                            ['Bytes', st.bytes.toLocaleString()],
                            [
                                'Format',
                                `${st.formatType} · ${st.formatSubType}`,
                            ],
                            ['Name from', st.region?.file ?? '—'],
                        ]}
                    />
                </section>
                {usedBy.length > 0 && (
                    <section>
                        <h2>Played by</h2>
                        <div className="link-list">
                            {usedBy.slice(0, 40).map((r) => (
                                <button
                                    key={r.key}
                                    type="button"
                                    className="link"
                                    onClick={() =>
                                        onSelect({
                                            kind: 'call',
                                            set: set.id,
                                            row: r.key,
                                        })
                                    }
                                >
                                    {rowNumber(r)} · {rowName(r)}
                                </button>
                            ))}
                        </div>
                    </section>
                )}
            </Meta>
        </>
    );
}

function SampleView({
    src,
    sm,
    playing,
    toggle,
}: {
    src: SourceFolder;
    sm: SampleEntry;
    playing: boolean;
    toggle: () => void;
}) {
    const buffer = useBuffer(() => sampleBuffer(src, sm), sm.path);
    return (
        <>
            <p className="st-kind">Source sample</p>
            <h3>{fileName(sm.path)}</h3>
            <p className="st-note">{sm.path}</p>
            <Controls
                playing={playing}
                toggle={toggle}
                length={buffer?.duration ?? 0}
                loops={false}
                exportName={`${fileName(sm.path).replace(/\.\w+$/, '')}.wav`}
                getWav={() => sampleBuffer(src, sm)}
            />
            <div className="st-seq">
                <div className="st-seq-head">
                    <span className="st-seq-title">Waveform</span>
                </div>
                <Waveform buffer={buffer} at={playing ? elapsed() : -1} />
            </div>
            <Meta>
                <section>
                    <h2>Sample</h2>
                    <Detail
                        rows={[
                            ['File', fileName(sm.path)],
                            [
                                'Folder',
                                sm.path.slice(0, -fileName(sm.path).length) ||
                                    '.',
                            ],
                            [
                                'Type',
                                sm.kind === 'aiff'
                                    ? 'AIFF'
                                    : sm.kind === 'vox'
                                      ? 'OKI ADPCM'
                                      : 'WAV',
                            ],
                            [
                                'Rate',
                                buffer
                                    ? `${buffer.sampleRate.toLocaleString()} Hz`
                                    : '…',
                            ],
                            ['Channels', buffer?.numberOfChannels ?? '…'],
                            [
                                'Length',
                                buffer ? formatTime(buffer.duration) : '…',
                            ],
                        ]}
                    />
                </section>
            </Meta>
        </>
    );
}

/** 16-bit PCM WAV of a buffer. */
function bufferToWav(b: AudioBuffer): Blob {
    const ch = b.numberOfChannels;
    const n = b.length;
    const out = new DataView(new ArrayBuffer(44 + n * ch * 2));
    const w = (o: number, s: string) => {
        for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i));
    };
    w(0, 'RIFF');
    out.setUint32(4, 36 + n * ch * 2, true);
    w(8, 'WAVE');
    w(12, 'fmt ');
    out.setUint32(16, 16, true);
    out.setUint16(20, 1, true);
    out.setUint16(22, ch, true);
    out.setUint32(24, b.sampleRate, true);
    out.setUint32(28, b.sampleRate * ch * 2, true);
    out.setUint16(32, ch * 2, true);
    out.setUint16(34, 16, true);
    w(36, 'data');
    out.setUint32(40, n * ch * 2, true);
    const data = Array.from({ length: ch }, (_, c) => b.getChannelData(c));
    let o = 44;
    for (let i = 0; i < n; i++)
        for (let c = 0; c < ch; c++) {
            const v = Math.max(-1, Math.min(1, data[c][i]));
            out.setInt16(o, v < 0 ? v * 32768 : v * 32767, true);
            o += 2;
        }
    return new Blob([out.buffer], { type: 'audio/wav' });
}

export function download(name: string, blob: Blob) {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}
