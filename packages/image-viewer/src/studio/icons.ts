/**
 * Button icons in NHL9X Studio's line style (24px grid, 1.7 stroke), drawn
 * with a CSS mask on ::before and picked by a data-ico attribute, so a
 * button's label can change (Play / Pause) without losing its icon.
 */
const S =
    'fill="none" stroke="black" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"';

export const ICONS = {
    open: 'M3 7.5A1.5 1.5 0 0 1 4.5 6H9l2 2.5h8.5A1.5 1.5 0 0 1 21 10v8a1.5 1.5 0 0 1-1.5 1.5h-15A1.5 1.5 0 0 1 3 18z',
    download: 'M12 4v11M7.5 10.5L12 15l4.5-4.5M4.5 19.5h15',
    play: 'M7 4.5v15l12-7.5z',
    pause: 'M8 5v14M16 5v14',
    stop: 'M6 6h12v12H6z',
    prev: 'M17 5.5L7 12l10 6.5zM5 5v14',
    next: 'M7 5.5L17 12 7 18.5zM19 5v14',
    info: 'M12 11v6M12 7.5v.5M3.5 12a8.5 8.5 0 1 0 17 0 8.5 8.5 0 1 0-17 0',
    image: 'M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M15.5 9.5v.01',
    back: 'M10 6l-6 6 6 6M4 12h16',
    list: 'M8 6h12M8 12h12M8 18h12M4 6v.01M4 12v.01M4 18v.01',
    film: 'M4 4h16v16H4zM8 4v16M16 4v16M4 9h4M4 15h4M16 9h4M16 15h4',
    wave: 'M3 12h2.5l2-6 3 12 3-14 2.5 10 1.5-2H21',
    target: 'M12 3v4M12 17v4M3 12h4M17 12h4M9 12a3 3 0 1 0 6 0 3 3 0 1 0-6 0',
    chip: 'M7 7h10v10H7zM10 3v4M14 3v4M10 17v4M14 17v4M3 10h4M3 14h4M17 10h4M17 14h4',
    note: 'M9 18V6l11-2v12M6 21a3 3 0 1 0 0-6 3 3 0 0 0 0 6zM17 19a3 3 0 1 0 0-6 3 3 0 0 0 0 6z',
    zip: 'M5 3h10l4 4v14H5zM12 3v10M12 8h2M10 10h2M12 12h2M10 14h4v3h-4z',
    loop: 'M17 3l3 3-3 3M4 11V9.5A3.5 3.5 0 0 1 7.5 6H20M7 21l-3-3 3-3M20 13v1.5a3.5 3.5 0 0 1-3.5 3.5H4',
    clock: 'M12 7v5l3 2M3.5 12a8.5 8.5 0 1 0 17 0 8.5 8.5 0 1 0-17 0',
    checker: 'M4 4h16v16H4zM12 4v16M4 12h16M4 4h8v8H4zM12 12h8v8h-8z',
    disc: 'M3.5 12a8.5 8.5 0 1 0 17 0 8.5 8.5 0 1 0-17 0M10 12a2 2 0 1 0 4 0 2 2 0 1 0-4 0',
    layers: 'M12 3.5l8.5 4.5L12 12.5 3.5 8zM3.5 12l8.5 4.5 8.5-4.5M3.5 16l8.5 4.5 8.5-4.5',
    roll: 'M4 4h16v16H4zM4 9h16M4 15h16M8 6.5h4M13 12h5M7 17.5h6',
    box: 'M4 4h16v16H4z" stroke-dasharray="3 2.5',
    place: 'M3 3h18v18H3zM3 9h18M3 15h18M9 3v18M15 3v18',
    volume: 'M4 9.5h3.5L12 5.5v13l-4.5-4H4zM15.5 9a4 4 0 0 1 0 6M18 6.5a7.5 7.5 0 0 1 0 11',
    pc: 'M3.5 5h17v11h-17zM9 20h6M12 16v4',
} as const;

export type IconName = keyof typeof ICONS;

let injected = false;

/** Adds the icon rules to the page once. */
export function injectIconStyles() {
    if (injected || typeof document === 'undefined') return;
    injected = true;
    const css = Object.entries(ICONS)
        .map(([n, d]) => {
            const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 24 24" ${S}><path d="${d}"/></svg>`;
            return `[data-ico="${n}"]{--ico:url("data:image/svg+xml,${encodeURIComponent(svg)}")}`;
        })
        .join('\n');
    const style = document.createElement('style');
    style.textContent = `${css}
[data-ico]::before{content:"";display:inline-block;width:18px;height:18px;flex:none;background:currentColor;-webkit-mask:var(--ico) center/contain no-repeat;mask:var(--ico) center/contain no-repeat}`;
    document.head.appendChild(style);
}
