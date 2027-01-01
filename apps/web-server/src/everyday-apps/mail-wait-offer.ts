/**
 * "Tell me when the school writes": what the chat's AI filled in, and what the person's own window sends. Read the same way by
 * the server and the page. Nothing waits by it: that takes the person's own press. Browser-safe.
 */

/** The value of suggest_task's `repeat` for it. */
export const WHEN_MAIL_COMES = "mail";

export interface MailWaitAsk {
	name: string;
	instructions: string;
	/** Addresses, @domains, or words of a name. Any of them is enough. */
	from: string[];
	/** Words that all stand in the subject; empty for any. */
	subject: string;
}
/** The most one may name. */
export const MAIL_WAIT_LIMITS = { name: 160, instructions: 20_000, from: 10, one: 200, subject: 200 } as const;

const UNSEEN = /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]+/gu;
const line = (value: unknown, most: number): string => (typeof value === "string" ? value.replace(UNSEEN, " ").replace(/\s+/g, " ").trim().slice(0, most) : "");
/** A name and an address as a mail program shows them come down to the address, which is what tells people apart. */
const sender = (value: unknown): string => {
	const said = line(value, MAIL_WAIT_LIMITS.one);
	return /<\s*([^\s<>@]*@[^\s<>@]+)\s*>$/.exec(said)?.[1] ?? said;
};

/** The wait, or what is wrong with it, in words for whoever filled it in. */
export function readMailWait(raw: unknown): MailWaitAsk | { problem: string } {
	const given = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
	const name = line(given.name, MAIL_WAIT_LIMITS.name), subject = line(given.subject, MAIL_WAIT_LIMITS.subject);
	const instructions = typeof given.instructions === "string" ? given.instructions.trim() : "";
	const from = [...new Set((Array.isArray(given.from) ? given.from : []).map(sender).filter((one) => /[\p{L}\p{N}]/u.test(one)))];
	if (!name || !instructions) return { problem: "Give it a name and instructions." };
	if (instructions.length > MAIL_WAIT_LIMITS.instructions) return { problem: "The instructions are too long." };
	if (from.length > MAIL_WAIT_LIMITS.from) return { problem: `Name ${MAIL_WAIT_LIMITS.from} senders at most.` };
	if (from.length === 0 && !/[\p{L}\p{N}]/u.test(subject)) return { problem: "Say who the mail comes from, or what its subject says." };
	return { name, instructions, from, subject };
}

/** suggest_task's call, where it is about a mail that comes; null for a task at a time. */
export function readMailOffer(args: unknown): MailWaitAsk | { problem: string } | null {
	const said = args && typeof args === "object" ? args as Record<string, unknown> : {};
	return said.repeat === WHEN_MAIL_COMES ? readMailWait({ name: said.name, instructions: said.instructions, from: said.mail_from, subject: said.mail_subject }) : null;
}

/**
 * One run of a room that waits for mail. It is kept as a one-time task, but the person made the wait and not the task, so the
 * lists of tasks leave it out: the wait's own line says what it does.
 */
export const isMailWaitRun = (job: { type: string; prompt: string }): boolean => job.type === "once" && /^(?:A mail this room waits|\d+ mails this room waits) for ha(?:s|ve) come\. /.test(job.prompt);
