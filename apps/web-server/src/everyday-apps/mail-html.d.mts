/** The visible text of an HTML mail. */
export function htmlToText(html: string, options?: { quotes?: boolean; links?: boolean }): string;
/** The same, with whether something of it was left out or cut. */
export function readHtml(html: string, options?: { quotes?: boolean; links?: boolean }): { text: string; leftOut: boolean; cut: boolean };
