/**
 * DCS sound playlists, read from the user's own playlist source (.PLS).
 *
 * A DCS sound build turns a playlist file into the sound calls the game sends.
 * The file has a SOUNDCALLS table (call number -> playlist), a TRANSITION
 * table, then the playlists. Each playlist is a list of timed events:
 *
 *     playlist  5, 0, 'description'
 *     0    setvol  0, 105
 *     0    play    0, 'region', 1
 *     495  play    0, 'region2', 1
 *     65535 end
 *     end
 *
 * The first column is the wait, in DCS frames, before the event runs. The
 * event names and their arguments come from the build's event definitions
 * (play track, region, repeat; stop track; setvol track, volume; ...).
 * Headings in comment boxes between playlists are kept as sections.
 *
 * Nothing here holds names: descriptions, sections and region names come from
 * the user's file at runtime.
 */

/** One DCS frame: 240 samples at 31,250 Hz. */
export const DCS_FRAME_SECONDS = 240 / 31250;

export type PlaylistArg = number | string;

export interface PlaylistEvent {
    /** Wait in frames before this event runs. */
    wait: number;
    op: string;
    args: PlaylistArg[];
    /** Line in the file (1-based). */
    line: number;
}

export interface Playlist {
    number: number;
    /** The track the playlist is written for (second header value). */
    track: number;
    description: string;
    /** The heading of the comment box above it, if any. */
    section?: string;
    events: PlaylistEvent[];
    line: number;
}

export interface SoundCall {
    call: number;
    kind: string;
    playlist: number;
    comment?: string;
}

export interface PlaylistFile {
    file?: string;
    calls: SoundCall[];
    playlists: Playlist[];
}

/** Splits off a ; comment that is not inside quotes. */
function splitComment(line: string): [string, string | undefined] {
    let quote = '';
    for (let i = 0; i < line.length; i++) {
        const c = line[i];
        if (quote) {
            if (c === quote) quote = '';
        } else if (c === "'" || c === '"') quote = c;
        else if (c === ';') return [line.slice(0, i), line.slice(i + 1)];
    }
    return [line, undefined];
}

function parseArgs(text: string): PlaylistArg[] {
    const out: PlaylistArg[] = [];
    const re = /'([^']*)'|"([^"]*)"|([^,\s][^,]*)/g;
    for (let m = re.exec(text); m; m = re.exec(text)) {
        if (m[1] !== undefined || m[2] !== undefined) {
            out.push(m[1] ?? m[2] ?? '');
            continue;
        }
        const raw = (m[3] ?? '').trim();
        if (!raw) continue;
        const n = /^0x[0-9a-f]+$/i.test(raw)
            ? Number.parseInt(raw, 16)
            : Number(raw);
        out.push(Number.isFinite(n) ? n : raw);
    }
    return out;
}

/** The text of a "; *   Heading   *" comment box line, or undefined. */
function boxText(comment: string): string | undefined {
    const m = /^\s*\*+\s*(.*?)\s*\*+\s*$/.exec(comment);
    if (!m) return undefined;
    return m[1];
}

export function parsePlaylistFile(text: string, file?: string): PlaylistFile {
    const calls: SoundCall[] = [];
    const playlists: Playlist[] = [];
    let block: 'none' | 'calls' | 'transition' = 'none';
    let current: Playlist | undefined;
    let section: string | undefined;
    // Text lines of the comment box being read.
    let box: string[] | undefined;
    const lines = text.split(/\r?\n/);
    for (let i = 0; i < lines.length; i++) {
        const [code, comment] = splitComment(lines[i]);
        const body = code.trim();
        if (!body && comment !== undefined) {
            const t = boxText(comment);
            if (t !== undefined) {
                box ??= [];
                if (t) box.push(t);
            } else if (box) {
                if (box.length === 1) section = box[0];
                box = undefined;
            }
            continue;
        }
        if (box) {
            if (box.length === 1) section = box[0];
            box = undefined;
        }
        if (!body) continue;
        const words = body.split(/\s+/);
        const key = words[0].toUpperCase();
        if (block !== 'none') {
            if (key === 'END') block = 'none';
            else if (block === 'calls' && words.length >= 3) {
                const call = Number(words[0]);
                const playlist = Number(words[2]);
                if (Number.isFinite(call) && Number.isFinite(playlist))
                    calls.push({
                        call,
                        kind: words[1].toLowerCase(),
                        playlist,
                        comment: comment?.trim() || undefined,
                    });
            }
            continue;
        }
        if (key === 'SOUNDCALLS') {
            block = 'calls';
            continue;
        }
        if (key === 'TRANSITION') {
            block = 'transition';
            continue;
        }
        if (key === 'PLAYLIST') {
            const args = parseArgs(body.slice(words[0].length));
            current = {
                number: Number(args[0]),
                track: typeof args[1] === 'number' ? args[1] : 0,
                description: typeof args[2] === 'string' ? args[2] : '',
                section,
                events: [],
                line: i + 1,
            };
            playlists.push(current);
            continue;
        }
        if (key === 'END' && words.length === 1) {
            current = undefined;
            continue;
        }
        if (current && /^\d+$/.test(words[0]) && words.length >= 2) {
            const rest = body.slice(body.indexOf(words[1]) + words[1].length);
            current.events.push({
                wait: Number(words[0]),
                op: words[1].toLowerCase(),
                args: parseArgs(rest),
                line: i + 1,
            });
        }
    }
    return { file, calls, playlists };
}

/** A region played on a track, placed on the playlist's timeline (frames). */
export interface TimelinePlay {
    track: number;
    region: string;
    start: number;
    /** End in frames, or Infinity for a region that loops until stopped. */
    end: number;
    /** Repeat count as written: 0 loops until stopped. */
    repeat: number;
}

/** A volume change on a track. Volumes are the playlist's own 0-255 values. */
export interface TimelineVolume {
    track: number;
    time: number;
    /** Volume reached at time + ramp. */
    volume: number;
    ramp: number;
}

export interface Timeline {
    plays: TimelinePlay[];
    volumes: TimelineVolume[];
    stops: { track: number; time: number }[];
    /** Last finite moment anything happens, in frames. */
    length: number;
    /** True when the playlist repeats or holds a looping region forever. */
    loops: boolean;
    tracks: number[];
}

/**
 * Lays a playlist out in time. Loops that never end are unrolled until
 * maxFrames; `length` is one pass. regionFrames gives a region's length in
 * frames (undefined when the region is not in the ROMs).
 */
export function playlistTimeline(
    list: Playlist,
    regionFrames: (name: string) => number | undefined,
    maxFrames = 60 / DCS_FRAME_SECONDS,
): Timeline {
    const plays: TimelinePlay[] = [];
    const volumes: TimelineVolume[] = [];
    const stops: { track: number; time: number }[] = [];
    const vol = new Map<number, number>();
    const tracks = new Set<number>();
    let loops = false;
    let length = 0;
    let t = 0;
    let passLength = -1;
    const stack: { at: number; left: number }[] = [];
    const cut = (track: number, time: number) => {
        for (const p of plays)
            if (p.track === track && p.end > time && p.start <= time)
                p.end = time;
    };
    const volOf = (track: number) => vol.get(track) ?? 255;
    let steps = 0;
    for (let i = 0; i < list.events.length && t <= maxFrames; i++) {
        if (++steps > 100000) break;
        const e = list.events[i];
        t += e.wait;
        const [a0, a1, a2] = e.args;
        const track = typeof a0 === 'number' ? a0 : list.track;
        switch (e.op) {
            case 'play': {
                if (typeof a1 !== 'string') break;
                const repeat = typeof a2 === 'number' ? a2 : 1;
                const frames = regionFrames(a1);
                cut(track, t);
                const end =
                    repeat === 0
                        ? Number.POSITIVE_INFINITY
                        : t + (frames ?? 0) * repeat;
                if (repeat === 0) loops = true;
                plays.push({ track, region: a1, start: t, end, repeat });
                tracks.add(track);
                // A region that loops forever still counts once toward the length.
                length = Math.max(
                    length,
                    t + (frames ?? 0) * Math.max(1, repeat),
                );
                break;
            }
            case 'stop':
                cut(track, t);
                stops.push({ track, time: t });
                break;
            case 'setvol':
            case 'upvol':
            case 'downvol':
            case 'rampvol':
            case 'rampupvol':
            case 'rampdownvol': {
                const amount = typeof a1 === 'number' ? a1 : 0;
                const ramp =
                    e.op.startsWith('ramp') && typeof a2 === 'number' ? a2 : 0;
                let v = volOf(track);
                if (e.op === 'setvol' || e.op === 'rampvol') v = amount;
                else if (e.op === 'upvol' || e.op === 'rampupvol') v += amount;
                else v -= amount;
                v = Math.max(0, Math.min(255, v));
                vol.set(track, v);
                volumes.push({ track, time: t, volume: v, ramp });
                break;
            }
            case 'loopstart':
                stack.push({
                    at: i,
                    left: typeof a0 === 'number' && a0 > 0 ? a0 - 1 : -1,
                });
                break;
            case 'loopend': {
                const top = stack[stack.length - 1];
                if (!top) break;
                if (top.left === -1) {
                    loops = true;
                    if (passLength < 0) passLength = t;
                    i = top.at;
                } else if (top.left > 0) {
                    top.left--;
                    i = top.at;
                } else stack.pop();
                break;
            }
            case 'end':
                if (e.wait >= 65535) {
                    t -= e.wait;
                    if (plays.some((p) => !Number.isFinite(p.end)))
                        loops = true;
                }
                i = list.events.length;
                break;
        }
    }
    // A playlist that repeats forever: one pass, up to its first jump back.
    if (passLength > 0) length = passLength;
    else length = Math.max(length, t);
    return {
        plays,
        volumes,
        stops,
        length,
        loops,
        tracks: [...tracks].sort((a, b) => a - b),
    };
}

/**
 * The description prefix most playlists share ("Game: "), so a list can show
 * the rest. Empty when fewer than half have it.
 */
export function commonDescriptionPrefix(lists: Playlist[]): string {
    const counts = new Map<string, number>();
    for (const l of lists) {
        const m = /^([^:]{1,12}:\s*)/.exec(l.description);
        if (m) counts.set(m[1], (counts.get(m[1]) ?? 0) + 1);
    }
    let best = '';
    let n = 0;
    for (const [p, c] of counts)
        if (c > n) {
            best = p;
            n = c;
        }
    return n * 2 >= lists.length ? best : '';
}

/** The same playlist written once per track: same description and events apart from the track. */
export function sameButTrack(a: Playlist, b: Playlist): boolean {
    if (a.description !== b.description || a.events.length !== b.events.length)
        return false;
    for (let i = 0; i < a.events.length; i++) {
        const x = a.events[i];
        const y = b.events[i];
        if (x.wait !== y.wait || x.op !== y.op) return false;
        for (let k = 0; k < x.args.length; k++) {
            if (k === 0 && x.args[0] === a.track && y.args[0] === b.track)
                continue;
            if (x.args[k] !== y.args[k]) return false;
        }
    }
    return true;
}
