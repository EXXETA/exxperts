export const BLANKS_AT_END: RegExp;
/** Text from a mail without the characters nobody sees, line breaks kept. */
export function cleanText(text: unknown): string;
/** What the sender wrote this time: without the mail they answer and without their signature. */
export function ownWords(text: string): string;
/** The sentence that asks for something and the one that names a deadline, where there is one. */
export function whatItWants(text: string): { asks?: string; deadline?: string; together: boolean };
/** A subject without the "Re:" and "Fwd:" before it. */
export function baseSubject(subject: string): string;
