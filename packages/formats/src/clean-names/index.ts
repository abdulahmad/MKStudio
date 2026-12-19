import { MK3_REV21 } from './mk3';
import type { CleanSheet } from './types';

export * from './types';

export const CLEAN_SHEETS: CleanSheet[] = [MK3_REV21];

export function cleanSheetFor(programSha1: string): CleanSheet | undefined {
    const h = programSha1.toLowerCase();
    return CLEAN_SHEETS.find((s) => s.programSha1 === h);
}
