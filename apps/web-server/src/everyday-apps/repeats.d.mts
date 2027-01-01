// The types of repeats.mjs beside it; the two change together.
export interface Repeat { words: string; rule: string; until?: number; times?: number; note?: string; wrong?: undefined }
export declare const REPEAT_ARGUMENTS: readonly string[];
export declare const REPEAT_SCHEMA: Readonly<Record<string, unknown>>;
export declare function repeatOf(args: Readonly<Record<string, unknown>>, zone?: string): Repeat | { wrong: string } | null;
