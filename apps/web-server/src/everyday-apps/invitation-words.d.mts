// The types of invitation-words.mjs beside it; the two change together.
export declare function answerMail(answer: string, title: string, message?: string): { subject: string; text: string } | null;
export interface MailedEvent { title?: unknown; starts?: unknown; ends?: unknown; place?: unknown; zone?: unknown; message?: unknown }
export declare const MAILED_DAY: RegExp;
export declare function eventBelow(event: MailedEvent): string;
export declare function mailedInvitation(event: MailedEvent): { subject: string; text: string };
