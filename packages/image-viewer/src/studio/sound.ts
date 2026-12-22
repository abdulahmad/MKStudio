/**
 * The Sound tab's data: DCS sound ROM sets, their streams, the sound calls of
 * the user's own playlist source (.PLS) and loose source samples (WAV, AIFF).
 * Playback runs on Web Audio: a sound call is laid out with playlistTimeline
 * and each region is scheduled on its track at the playlist's own timing.
 */
import {
    DCS_FRAME_SECONDS,
    decodeOkiAdpcm,
    findRiffWaves,
    nameSoundStreams,
    OKI_DEFAULT_RATE,
    type Playlist,
    type PlaylistFile,
    parsePlaylistFile,
    parseSoundList,
    playlistTimeline,
    type SoundRegion,
    sameButTrack,
    type Timeline,
} from '@mkstudio/formats';
import type { DcsItem } from '../plugins/dcs/DcsItem';
import { DcsPlugin } from '../plugins/dcs/DcsPlugin';
import { dirOf, fileName, type SourceFolder } from './source';

export interface StreamEntry {
    index: number;
    address: number;
    frames: number;
    bytes: number;
    formatType: number;
    formatSubType: number;
    region?: SoundRegion;
}

/** One row of the sound call list: a playlist, or the same playlist written for several tracks. */
export interface CallRow {
    key: string;
    lists: Playlist[];
    section: string;
    calls: number[];
}

export interface SoundSet {
    id: string;
    label: string;
    item: DcsItem;
    streams?: StreamEntry[];
    /** Upper-cased region name to stream. */
    byName?: Map<string, StreamEntry>;
    error?: string;
}

export interface SampleEntry {
    /** The file, or for a sample inside a bigger file "<file>/<number>". */
    path: string;
    kind: 'wav' | 'aiff' | 'vox' | 'u8';
    /** For a sample inside a bigger file: that file and the byte range. */
    file?: string;
    start?: number;
    end?: number;
}

/** Raw 8-bit samples (MK2 DOS .u8): the DOS ports' usual rate. */
const RAW_U8_RATE = 11025;

export interface SoundIndex {
    sets: SoundSet[];
    playlists?: PlaylistFile;
    rows: CallRow[];
    samples: SampleEntry[];
    regions: SoundRegion[];
    warnings: string[];
}

const MAX_TEXT = 8 * 1024 * 1024;

export async function scanSound(src: SourceFolder): Promise<SoundIndex> {
    const files = [...src.files.values()];
    const warnings: string[] = [];
    const sets: SoundSet[] = [];
    try {
        const items = await new DcsPlugin().getItemsFromFiles(files);
        for (const item of items) {
            let label = item.label.slice(item.label.indexOf('/') + 1);
            if (label.startsWith(`${src.name}/`))
                label = label.slice(src.name.length + 1);
            sets.push({ id: item.id, label, item });
        }
    } catch (e) {
        warnings.push(`DCS sound: ${String(e)}`);
    }
    const regions: SoundRegion[] = [];
    let playlists: PlaylistFile | undefined;
    const samples: SampleEntry[] = [];
    for (const [path, file] of src.files) {
        const lc = path.toLowerCase();
        if (/\.(lst|loc)$/.test(lc) && file.size <= MAX_TEXT) {
            try {
                regions.push(...parseSoundList(await file.text(), path));
            } catch {
                // Unreadable list: no names from it.
            }
        } else if (lc.endsWith('.pls') && file.size <= MAX_TEXT) {
            try {
                const f = parsePlaylistFile(await file.text(), path);
                // Several playlist files: keep the biggest (the build's own).
                if (
                    f.playlists.length &&
                    (!playlists ||
                        f.playlists.length > playlists.playlists.length)
                )
                    playlists = f;
            } catch (e) {
                warnings.push(`${path}: ${String(e)}`);
            }
        } else if (/\.wav$/.test(lc) && file.size <= 64 * 1024 * 1024) {
            samples.push({ path, kind: 'wav' });
        } else if (/\.aiff?$/.test(lc) && file.size <= 64 * 1024 * 1024) {
            samples.push({ path, kind: 'aiff' });
        } else if (/\.vox$/.test(lc) && file.size <= 16 * 1024 * 1024) {
            samples.push({ path, kind: 'vox' });
        } else if (/\.u8$/.test(lc) && file.size <= 16 * 1024 * 1024) {
            samples.push({ path, kind: 'u8' });
        } else if (/\.asg$/.test(lc) && file.size <= 64 * 1024 * 1024) {
            // WAV files stored one after another (MK3 DOS).
            try {
                findRiffWaves(new Uint8Array(await file.arrayBuffer())).forEach(
                    (w, i) =>
                        samples.push({
                            path: `${path}/${String(i + 1).padStart(3, '0')}`,
                            kind: 'wav',
                            file: path,
                            start: w.start,
                            end: w.end,
                        }),
                );
            } catch (e) {
                warnings.push(`${path}: ${String(e)}`);
            }
        }
    }
    for (const s of sets) s.item.soundRegions = regions;
    samples.sort((a, b) => a.path.localeCompare(b.path));
    return {
        sets,
        playlists,
        rows: playlists ? callRows(playlists) : [],
        samples,
        regions,
        warnings,
    };
}

function callRows(file: PlaylistFile): CallRow[] {
    const callsOf = new Map<number, number[]>();
    for (const c of file.calls) {
        const list = callsOf.get(c.playlist) ?? [];
        list.push(c.call);
        callsOf.set(c.playlist, list);
    }
    const rows: CallRow[] = [];
    for (const p of file.playlists) {
        const last = rows[rows.length - 1];
        const prev = last?.lists[last.lists.length - 1];
        if (prev && sameButTrack(prev, p) && p.section === prev.section) {
            last.lists.push(p);
            last.calls.push(...(callsOf.get(p.number) ?? []));
            continue;
        }
        rows.push({
            key: `pl:${p.number}`,
            lists: [p],
            section: p.section ?? 'Playlists',
            calls: [...(callsOf.get(p.number) ?? [])],
        });
    }
    return rows;
}

/** Reads a set's ROMs and lists its streams (once). */
export async function loadSoundSet(set: SoundSet): Promise<SoundSet> {
    if (set.streams || set.error) return set;
    try {
        await set.item.loadElements();
        const info = set.item.itemInfo;
        const decoder = set.item.decoder;
        const streams: StreamEntry[] = (info?.streams ?? []).map(
            (address, index) => {
                const s =
                    set.item.dcsType === 'bnk'
                        ? decoder.getStreamInfoFromPtr(address)
                        : decoder.getStreamInfo(address);
                return {
                    index,
                    address,
                    frames: s.nFrames,
                    bytes: s.nBytes,
                    formatType: s.formatType,
                    formatSubType: s.formatSubType,
                };
            },
        );
        const names =
            set.item.dcsType === 'romset' && set.item.soundRegions?.length
                ? nameSoundStreams(streams, set.item.soundRegions)
                : new Map<number, SoundRegion>();
        const byName = new Map<string, StreamEntry>();
        for (const s of streams) {
            s.region = names.get(s.address);
            if (s.region) byName.set(s.region.name.toUpperCase(), s);
        }
        set.streams = streams;
        set.byName = byName;
        if (!streams.length)
            set.error =
                'No streams: the ROM set is incomplete or not a DCS sound set.';
    } catch (e) {
        set.error = e instanceof Error ? e.message : String(e);
    }
    return set;
}

export function streamLabel(s: StreamEntry): string {
    return s.region?.name ?? `Stream ${s.index}`;
}

export function streamSeconds(s: StreamEntry): number {
    return s.frames * DCS_FRAME_SECONDS;
}

const timelines = new WeakMap<CallRow, Map<SoundSet | undefined, Timeline>>();

export function rowTimeline(row: CallRow, set: SoundSet | undefined): Timeline {
    let m = timelines.get(row);
    if (!m) {
        m = new Map();
        timelines.set(row, m);
    }
    // Recomputed once the set's streams are read (region lengths change).
    const cached = m.get(set);
    if (cached) return cached;
    const t = playlistTimeline(
        row.lists[0],
        (name) => set?.byName?.get(name.toUpperCase())?.frames,
        10 * 60 * (1 / DCS_FRAME_SECONDS),
    );
    if (!set || set.streams || set.error) m.set(set, t);
    return t;
}

export function formatTime(seconds: number): string {
    if (!Number.isFinite(seconds)) return '∞';
    const m = Math.floor(seconds / 60);
    const s = seconds - m * 60;
    return `${m}:${s.toFixed(1).padStart(4, '0')}`;
}

export function trackList(row: CallRow): string {
    const t = row.lists.map((l) => l.track);
    if (t.length === 1) return `track ${t[0]}`;
    const run = t.every((x, i) => i === 0 || x === t[i - 1] + 1);
    return run ? `tracks ${t[0]}–${t[t.length - 1]}` : `tracks ${t.join(', ')}`;
}

export function numberList(n: number[]): string {
    if (n.length === 0) return '—';
    if (n.length === 1) return String(n[0]);
    const run = n.every((x, i) => i === 0 || x === n[i - 1] + 1);
    return run ? `${n[0]}–${n[n.length - 1]}` : n.join(', ');
}

export function sampleGroups(
    samples: SampleEntry[],
): [string, SampleEntry[]][] {
    const m = new Map<string, SampleEntry[]>();
    for (const s of samples) {
        const d = dirOf(s.path) || '.';
        const list = m.get(d) ?? [];
        list.push(s);
        m.set(d, list);
    }
    return [...m];
}

export { fileName };

// ---------------------------------------------------------------- audio

let ctx: AudioContext | undefined;
let master: GainNode | undefined;
let masterLevel = 0.8;

export function audioContext(): AudioContext {
    if (!ctx) {
        ctx = new AudioContext();
        master = ctx.createGain();
        master.gain.value = masterLevel;
        master.connect(ctx.destination);
    }
    return ctx;
}

export function setVolume(v: number) {
    masterLevel = v;
    if (master) master.gain.value = v;
}

export function getVolume() {
    return masterLevel;
}

const streamBuffers = new WeakMap<DcsItem, Map<number, Promise<AudioBuffer>>>();

/** A stream decoded to an AudioBuffer (cached per set). */
export function streamBuffer(
    set: SoundSet,
    address: number,
): Promise<AudioBuffer> {
    let m = streamBuffers.get(set.item);
    if (!m) {
        m = new Map();
        streamBuffers.set(set.item, m);
    }
    let p = m.get(address);
    if (!p) {
        const wav =
            set.item.dcsType === 'bnk'
                ? set.item.decoder.extractStreamFromPtr(address).slice(0)
                : set.item.decoder.extractStream(address).slice(0);
        p = audioContext().decodeAudioData(wav.buffer);
        m.set(address, p);
    }
    return p;
}

/** WAV, AIFF and OKI ADPCM (.VOX) files as WAV bytes (AIFF is converted: browsers do not all read it). */
export async function sampleBuffer(
    src: SourceFolder,
    s: SampleEntry,
): Promise<AudioBuffer> {
    const key = `snd:${s.path}`;
    let p = src.cache.get(key) as Promise<AudioBuffer> | undefined;
    if (!p) {
        p = (async () => {
            const file = src.files.get(s.file ?? s.path);
            if (!file) throw new Error('file missing');
            let bytes = await file.arrayBuffer();
            if (s.start !== undefined) bytes = bytes.slice(s.start, s.end);
            if (s.kind === 'u8') {
                // MK2 DOS: a 32-byte header, then signed 8-bit samples.
                const raw = new Int8Array(
                    bytes.byteLength > 32 ? bytes.slice(32) : bytes,
                );
                const buf = audioContext().createBuffer(
                    1,
                    Math.max(1, raw.length),
                    RAW_U8_RATE,
                );
                const ch = buf.getChannelData(0);
                for (let i = 0; i < raw.length; i++) ch[i] = raw[i] / 128;
                return buf;
            }
            if (s.kind === 'aiff') return aiffToBuffer(bytes);
            if (s.kind === 'vox') {
                const pcm = decodeOkiAdpcm(new Uint8Array(bytes));
                const buf = audioContext().createBuffer(
                    1,
                    Math.max(1, pcm.length),
                    OKI_DEFAULT_RATE,
                );
                buf.copyToChannel(pcm as Float32Array<ArrayBuffer>, 0);
                return buf;
            }
            return audioContext().decodeAudioData(bytes);
        })();
        src.cache.set(key, p);
    }
    return p;
}

/** 80-bit IEEE extended (AIFF sample rate). */
function extended(v: DataView, o: number): number {
    const exp = v.getUint16(o) & 0x7fff;
    const hi = v.getUint32(o + 2);
    const lo = v.getUint32(o + 6);
    if (exp === 0 && hi === 0 && lo === 0) return 0;
    return (hi * 2 ** 32 + lo) * 2 ** (exp - 16383 - 63);
}

export function aiffToBuffer(bytes: ArrayBuffer): AudioBuffer {
    const v = new DataView(bytes);
    const tag = (o: number) =>
        String.fromCharCode(
            v.getUint8(o),
            v.getUint8(o + 1),
            v.getUint8(o + 2),
            v.getUint8(o + 3),
        );
    if (tag(0) !== 'FORM' || !/^AIF[FC]$/.test(tag(8)))
        throw new Error('not an AIFF file');
    let channels = 1;
    let frames = 0;
    let bits = 16;
    let rate = 22050;
    let data = -1;
    for (let o = 12; o + 8 <= v.byteLength; ) {
        const id = tag(o);
        const size = v.getUint32(o + 4);
        if (id === 'COMM') {
            channels = v.getUint16(o + 8);
            frames = v.getUint32(o + 10);
            bits = v.getUint16(o + 14);
            rate = extended(v, o + 16);
        } else if (id === 'SSND') {
            data = o + 16 + v.getUint32(o + 8);
        }
        o += 8 + size + (size & 1);
    }
    if (data < 0) throw new Error('AIFF has no sound data');
    const step = Math.ceil(bits / 8);
    frames = Math.min(
        frames,
        Math.floor((v.byteLength - data) / (step * channels)),
    );
    const buf = audioContext().createBuffer(
        channels,
        Math.max(1, frames),
        rate || 22050,
    );
    for (let c = 0; c < channels; c++) {
        const out = buf.getChannelData(c);
        for (let i = 0; i < frames; i++) {
            const o = data + (i * channels + c) * step;
            out[i] =
                step === 1
                    ? v.getInt8(o) / 128
                    : step === 2
                      ? v.getInt16(o) / 32768
                      : v.getInt32(o) / 2147483648;
        }
    }
    return buf;
}

/** What is playing now. */
export interface Playing {
    key: string;
    start: number;
    /** One pass, in seconds. */
    length: number;
    loops: boolean;
    stop: () => void;
}

let current: Playing | undefined;
const listeners = new Set<() => void>();

export function nowPlaying(): Playing | undefined {
    return current;
}

export function onPlayingChange(f: () => void): () => void {
    listeners.add(f);
    return () => listeners.delete(f);
}

function setCurrent(p: Playing | undefined) {
    current = p;
    for (const f of listeners) f();
}

export function stopAll() {
    current?.stop();
    setCurrent(undefined);
}

export function elapsed(): number {
    return current && ctx ? ctx.currentTime - current.start : 0;
}

/** Plays one buffer. */
export function playBuffer(key: string, buffer: AudioBuffer, loop = false) {
    stopAll();
    const c = audioContext();
    void c.resume();
    const node = c.createBufferSource();
    node.buffer = buffer;
    node.loop = loop;
    node.connect(master as GainNode);
    const start = c.currentTime + 0.03;
    node.start(start);
    const p: Playing = {
        key,
        start,
        length: buffer.duration,
        loops: loop,
        stop: () => {
            try {
                node.stop();
            } catch {
                // Already stopped.
            }
        },
    };
    node.onended = () => {
        if (current === p) setCurrent(undefined);
    };
    setCurrent(p);
}

/** Track volume (0-255 in the playlist) to gain; 128 plays a region as decoded. */
const trackGain = (v: number) => Math.max(0, v) / 128;

/**
 * Plays a sound call: every region on its track at the playlist's timing,
 * with its volume changes. Missing regions are skipped.
 */
export async function playCall(key: string, set: SoundSet, timeline: Timeline) {
    stopAll();
    const c = audioContext();
    void c.resume();
    const F = DCS_FRAME_SECONDS;
    const buffers = new Map<string, AudioBuffer>();
    for (const p of timeline.plays) {
        const k = p.region.toUpperCase();
        if (buffers.has(k)) continue;
        const s = set.byName?.get(k);
        if (s) buffers.set(k, await streamBuffer(set, s.address));
    }
    const start = c.currentTime + 0.05;
    const gains = new Map<number, GainNode>();
    const gainOf = (track: number) => {
        let g = gains.get(track);
        if (!g) {
            g = c.createGain();
            g.gain.setValueAtTime(trackGain(255), start);
            g.connect(master as GainNode);
            gains.set(track, g);
        }
        return g;
    };
    for (const v of timeline.volumes) {
        const g = gainOf(v.track).gain;
        const at = start + v.time * F;
        if (v.ramp > 0) {
            g.setValueAtTime(g.value, at);
            g.linearRampToValueAtTime(trackGain(v.volume), at + v.ramp * F);
        } else g.setValueAtTime(trackGain(v.volume), at);
    }
    const nodes: AudioBufferSourceNode[] = [];
    for (const p of timeline.plays) {
        const buffer = buffers.get(p.region.toUpperCase());
        if (!buffer) continue;
        const node = c.createBufferSource();
        node.buffer = buffer;
        node.loop = p.repeat !== 1;
        node.connect(gainOf(p.track));
        node.start(start + p.start * F);
        if (Number.isFinite(p.end)) node.stop(start + p.end * F);
        nodes.push(node);
    }
    const last = Math.max(
        0,
        ...timeline.plays.map((p) => (Number.isFinite(p.end) ? p.end : 0)),
    );
    const endsForever = timeline.plays.some((p) => !Number.isFinite(p.end));
    const p: Playing = {
        key,
        start,
        length: timeline.length * F,
        loops: timeline.loops,
        stop: () => {
            for (const n of nodes)
                try {
                    n.stop();
                } catch {
                    // Already stopped.
                }
            for (const g of gains.values()) g.disconnect();
        },
    };
    setCurrent(p);
    if (!endsForever) {
        const ms = (last * F + 0.1) * 1000;
        setTimeout(() => {
            if (current === p) stopAll();
        }, ms);
    }
}
