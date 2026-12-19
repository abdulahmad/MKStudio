import { MK2_L31 } from './mk2';
import { MK3_REV21 } from './mk3';
import type { CleanSheet } from './types';
import { UMK3_REV12 } from './umk3';

export * from './types';

export const CLEAN_SHEETS: CleanSheet[] = [MK2_L31, MK3_REV21, UMK3_REV12];

export function cleanSheetFor(programSha1: string): CleanSheet | undefined {
    const h = programSha1.toLowerCase();
    return CLEAN_SHEETS.find((s) => s.programSha1 === h);
}
