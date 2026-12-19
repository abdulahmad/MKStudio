/**
 * The Ports & sound tab: the home ports (MKT N64, MKT PC, UMK3 iOS, MK Advance)
 * and DCS sound, shown with the readers the upstream img-viewer already has.
 * The folder is only scanned for these when the tab is first opened.
 */
import { parseCue, parseSoundList, type SoundRegion } from '@mkstudio/formats';
import { Component, type ReactNode, useEffect, useState } from 'react';
import {
    type CategorizedFiles,
    type FileNameAndData,
    filterFiles,
} from '../asm/filterFiles';
import type { MktPcFileNameAndData } from '../asm/mktPcImageFile';
import { MktPcImages } from '../MktPcImages';
import { MktN64Images } from '../mkt-n64/MktN64Images';
import type { Plugin, PluginItem } from '../plugin/plugin';
import { PluginItemComponent } from '../plugin-react/PluginImages';
import { DcsItem } from '../plugins/dcs/DcsItem';
import { DcsPlugin } from '../plugins/dcs/DcsPlugin';
import { MkAdvancePlugin } from '../plugins/mk-advance/MkAdvancePlugin';
import { MktN64Roms } from '../plugins/mkt-n64-roms/mktN64Roms';
import { Umk3IosPlugin } from '../plugins/umk3-ios/Umk3IosPlugin';
import { SettingsProvider } from '../Settings';
import { Sidebar } from '../Sidebar';
import type { SourceFolder } from './source';

/** Arcade ROMs are left out: the ROMs tab reads them chip by chip. */
const PORT_PLUGINS: { group: string; plugin: Plugin }[] = [
    { group: 'DCS sound', plugin: new DcsPlugin() },
    { group: 'MKT N64 ROM', plugin: new MktN64Roms() },
    { group: 'UMK3 iOS', plugin: new Umk3IosPlugin() },
    { group: 'MK Advance (GBA)', plugin: new MkAdvancePlugin() },
];

export type PortKind = 'plugin' | 'mktpc' | 'att';

export interface PortEntry {
    id: string;
    kind: PortKind;
    group: string;
    label: string;
    /** Folder-relative path, for MKT PC and N64 asm files. */
    path?: string;
    item?: PluginItem;
}

export interface PortsIndex {
    entries: PortEntry[];
    mktFiles: CategorizedFiles;
    warnings: string[];
}

/** A file the ROMs tab already reads (chip or combined set) is not an MKT PC file. */
function isMktPcFile(path: string, romFiles: Set<string>): boolean {
    const lc = path.toLowerCase();
    if (lc.endsWith('.dat')) return true;
    if (!lc.endsWith('.bin') || romFiles.has(path)) return false;
    // A .bin beside a ROM set's chips is a ROM part (program, graphics set).
    const dir = path.slice(0, path.lastIndexOf('/') + 1);
    for (const r of romFiles)
        if (r.slice(0, r.lastIndexOf('/') + 1) === dir) return false;
    return !/(^|[^a-z])u[a-z]?\d{2,3}/.test(lc.slice(lc.lastIndexOf('/') + 1));
}

export async function scanPorts(
    src: SourceFolder,
    romFiles: Set<string>,
): Promise<PortsIndex> {
    const files = [...src.files.values()];
    const entries: PortEntry[] = [];
    const warnings: string[] = [];
    for (const { group, plugin } of PORT_PLUGINS) {
        try {
            const items = await plugin.getItemsFromFiles(files);
            for (const item of items) {
                // Labels look like "Dcs/<path>/<name>": keep the part after the prefix.
                let label = item.label.slice(item.label.indexOf('/') + 1);
                if (label.startsWith(`${src.name}/`))
                    label = label.slice(src.name.length + 1);
                entries.push({
                    id: `plugin:${item.id}`,
                    kind: 'plugin',
                    group,
                    label,
                    item,
                });
            }
        } catch (e) {
            warnings.push(`${group}: ${String(e)}`);
        }
    }
    // Sound names come from the user's own sound build lists (.LST/.LOC).
    const soundRegions: SoundRegion[] = [];
    for (const [path, file] of src.files) {
        if (!/\.(lst|loc)$/i.test(path) || file.size > 4 * 1024 * 1024)
            continue;
        try {
            soundRegions.push(...parseSoundList(await file.text(), path));
        } catch {
            // Unreadable list: no names from it.
        }
    }
    if (soundRegions.length)
        for (const e of entries)
            if (e.item instanceof DcsItem) e.item.soundRegions = soundRegions;
    // Track files named by a cue sheet are disc images, opened as folders.
    const tracks = new Set<string>();
    for (const [path, file] of src.files) {
        if (!/\.cue$/i.test(path)) continue;
        const dir = path.slice(0, path.lastIndexOf('/') + 1);
        for (const t of parseCue(await file.text()))
            tracks.add((dir + t.file.replace(/\\/g, '/')).toLowerCase());
    }
    for (const [path, file] of src.files) {
        if (tracks.has(path.toLowerCase())) continue;
        // Large .bin files are disc images (opened as folders), not sprite files.
        if (file.size > 4 * 1024 * 1024 && /\.bin$/i.test(path)) continue;
        if (isMktPcFile(path, romFiles))
            entries.push({
                id: `mktpc:${path}`,
                kind: 'mktpc',
                // MKT PC and PS1 share the .dat format; group by top folder or disc.
                group: `MKT .dat · ${path.includes('/') ? path.slice(0, path.indexOf('/')) : src.name}`,
                label: path,
                path,
            });
    }
    const mktFiles = await filterFiles(files);
    for (const f of mktFiles.imgData) {
        entries.push({
            id: `att:${f.name}`,
            kind: 'att',
            group: 'MKT N64 art source (.att)',
            label: f.name.slice(f.name.indexOf('/') + 1),
            path: f.name,
        });
    }
    return { entries, mktFiles, warnings };
}

class Guard extends Component<
    { children: ReactNode; resetKey: string },
    { error?: string }
> {
    state: { error?: string } = {};
    static getDerivedStateFromError(e: unknown) {
        return { error: String(e) };
    }
    componentDidUpdate(prev: { resetKey: string }) {
        if (prev.resetKey !== this.props.resetKey && this.state.error)
            this.setState({ error: undefined });
    }
    render() {
        return this.state.error ? (
            <p className="classic-error">
                This file could not be read: {this.state.error}
            </p>
        ) : (
            this.props.children
        );
    }
}

export interface PortStageProps {
    src: SourceFolder;
    ports: PortsIndex;
    entry: PortEntry;
    /** Renders its children in the details panel on the right. */
    Meta: (p: { children: ReactNode }) => ReactNode;
}

export function PortStage({ src, ports, entry, Meta }: PortStageProps) {
    const [pcFile, setPcFile] = useState<MktPcFileNameAndData>();
    useEffect(() => {
        setPcFile(undefined);
        if (entry.kind !== 'mktpc' || !entry.path) return;
        const file = src.files.get(entry.path);
        if (!file) return;
        let live = true;
        void file.arrayBuffer().then((buffer) => {
            if (live) setPcFile({ name: entry.path as string, buffer });
        });
        return () => {
            live = false;
        };
    }, [src, entry]);

    let body: ReactNode = <p>Loading…</p>;
    let mode: 'img' | 'mktn64' | 'mktpc' = 'img';
    if (entry.kind === 'plugin' && entry.item) {
        body = <PluginItemComponent selectedItem={entry.item} />;
    } else if (entry.kind === 'mktpc') {
        mode = 'mktpc';
        if (pcFile) body = <MktPcImages selectedFile={pcFile} />;
    } else if (entry.kind === 'att') {
        mode = 'mktn64';
        const file = ports.mktFiles.imgData.find((f) => f.name === entry.path);
        if (file)
            body = (
                <MktN64Images
                    selectedFile={file as FileNameAndData}
                    mktFiles={ports.mktFiles}
                />
            );
    }

    return (
        <SettingsProvider>
            <p className="port-title">
                <b>{entry.label}</b> · {entry.group}
            </p>
            <div className="classic-embed">
                <Guard resetKey={entry.id}>{body}</Guard>
            </div>
            <Meta>
                <h2>Settings</h2>
                <div className="classic-sidebar">
                    <Sidebar mode={mode} modeData={undefined} />
                </div>
            </Meta>
        </SettingsProvider>
    );
}
