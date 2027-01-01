export const CHECK_BEFORE_ASKING: string;
export function asRehearsal(signal: AbortSignal): AbortSignal;
/** What a program told, by its kind: the one a calendar tells is `sameTime`. */
export function toldBeforeAsking(signal: AbortSignal): Record<string, any> | undefined;
