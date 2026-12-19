import type { CleanSheet } from './types';

/** Ultimate Mortal Kombat 3 rev 1.2: first pass, fighters and image families. */
export const UMK3_REV12: CleanSheet = {
    game: 'Ultimate Mortal Kombat 3',
    revision: '1.2',
    programSha1: '538e46d676fe46a518e94b3ae9a869dbff338dfa',
    note: 'First pass: images grouped by fighter or family, checked against what they show. Moves and single frames are not named yet.',
    groups: [
        { name: 'Kano', from: '07857A', to: '079E38' },
        { name: 'Sonya', from: '079E46', to: '07B990' },
        { name: 'Jax', from: '07B99E', to: '07D940' },
        { name: 'Nightwolf', from: '07D94E', to: '08124E' },
        { name: 'Sub-Zero', from: '08125C', to: '0830AC' },
        { name: 'Stryker', from: '0830BA', to: '084E2A' },
        { name: 'Sindel', from: '084E38', to: '086F2E' },
        { name: 'Cyrax, Sektor and Smoke', from: '086F3C', to: '089886' },
        { name: 'Kung Lao', from: '089894', to: '08B7E0' },
        { name: 'Kabal', from: '08B7F2', to: '08DDCE' },
        { name: 'Sheeva', from: '08DDDC', to: '08F710' },
        { name: 'Shang Tsung', from: '08F7D8', to: '0916BA' },
        { name: 'Liu Kang', from: '0916DA', to: '092EB4' },
        { name: 'Motaro', from: '092EC2', to: '094F3C' },
        { name: 'Shao Kahn', from: '094F4A', to: '096326' },
        { name: 'Kitana, Jade and Mileena', from: '096334', to: '0987F6' },
        {
            name: 'Scorpion, Reptile, Ermac and other ninjas',
            from: '09A614',
            to: '09C766',
        },
        { name: 'Background animations', from: '09C774', to: '09D5BE' },
        { name: 'Title and attract text', from: '09D5CC', to: '09D6DA' },
        { name: 'Score bar', from: '0A7528', to: '0A78B6' },
        { name: 'Finishing moves', from: '0A78C4', to: '0AB6F8' },
        {
            name: 'Select, versus and ladder screens',
            from: '0AB706',
            to: '0ACEEA',
        },
        { name: 'Blood, effects and text', from: '0AD334', to: '0AFDEE' },
    ],
};
