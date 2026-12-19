import type { CleanSheet } from './types';

/** Mortal Kombat 3 rev 2.1: first pass, whole fighters and effect families. */
export const MK3_REV21: CleanSheet = {
    game: 'Mortal Kombat 3',
    revision: '2.1',
    programSha1: 'de875e52ab8820ad032c892472f3112071491a26',
    note: 'First pass: images grouped by fighter or effect from what they show. Moves and single frames are not named yet.',
    groups: [
        { name: 'Kano', from: '061AD4', to: '063380' },
        { name: 'Sonya', from: '0633A0', to: '064ED8' },
        { name: 'Jax', from: '064EF8', to: '066E7A' },
        { name: 'Nightwolf', from: '066E88', to: '0699E4' },
        { name: 'Sub-Zero', from: '06A7E0', to: '06C78A' },
        { name: 'Stryker', from: '06C798', to: '06E440' },
        { name: 'Sindel', from: '06E4FE', to: '0700C2' },
        { name: 'Cyrax, Sektor and Smoke', from: '070B4C', to: '07376A' },
        { name: 'Kung Lao', from: '073918', to: '0753B4' },
        { name: 'Kabal', from: '075A8E', to: '077AF8' },
        { name: 'Sheeva', from: '078150', to: '079742' },
        { name: 'Liu Kang', from: '079B84', to: '07B096' },
        { name: 'Shang Tsung', from: '07B360', to: '07BA34' },
        { name: 'Motaro', from: '07D25C', to: '07F2D6' },
        { name: 'Shao Kahn', from: '07F2E4', to: '08027E' },
        { name: 'Animalities', from: '08BA5A', to: '08D6EE' },
        { name: 'Blood and hit effects', from: '08FFFA', to: '091DD8' },
    ],
};
