import type { CleanSheet } from './types';

/** Mortal Kombat II L3.1: first pass, fighters and image families. */
export const MK2_L31: CleanSheet = {
    game: 'Mortal Kombat II',
    revision: 'L3.1',
    programSha1: '0504173c0fd00cb826789114247ea25540cb7387',
    note: 'First pass: images grouped by fighter or family, checked against what they show. Moves and single frames are not named yet.',
    groups: [
        { name: 'Score bar', from: '04F1B4', to: '04F4AA' },
        {
            name: 'Finishing moves and select screen',
            from: '062D68',
            to: '0658B6',
        },
        { name: 'Kung Lao', from: '065B6E', to: '067798' },
        { name: 'Liu Kang', from: '0677A6', to: '069984' },
        { name: 'Johnny Cage', from: '069992', to: '06BAC0' },
        { name: 'Baraka', from: '06BACE', to: '06D95C' },
        { name: 'Kitana and Mileena', from: '06D96A', to: '06FEBE' },
        { name: 'Shang Tsung', from: '06FECC', to: '071F82' },
        { name: 'Raiden', from: '071F90', to: '074D98' },
        {
            name: 'Scorpion, Sub-Zero and Reptile',
            from: '074DA6',
            to: '077C74',
        },
        { name: 'Jax', from: '077C82', to: '07A308' },
        { name: 'Kintaro', from: '07A316', to: '07B706' },
        { name: 'Shao Kahn', from: '07B714', to: '07D0CA' },
        { name: 'Blood and effects', from: '07D0D8', to: '07E586' },
        { name: 'Fatality pieces', from: '07E594', to: '080494' },
        { name: 'Background animations', from: '0804A2', to: '081192' },
        { name: 'Text', from: '0811FA', to: '081B62' },
    ],
};
