/** The zone this page's clock is in. */
export const myZone = (): string => Intl.DateTimeFormat().resolvedOptions().timeZone;
