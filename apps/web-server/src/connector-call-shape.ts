/**
 * A call to the connectors in a shape their tool doesn't know. A small AI wrote {"server":"mail","action":"mail_send_mail"}
 * three times and got the same list back each time, or {"tool":"mail","args":...} with the whole mail in it, and gave up. It
 * is answered with what helps next: how that tool is called, or which tools there are. Nothing is ever called from a guess.
 * And a time of the person's own that an AI marks as UTC is put right before they are asked about it.
 */
import { OTHER_CLOCK } from "./day-meant.js";

const ACTIONS: ReadonlySet<string> = new Set(["ui-messages", "auth-start", "auth-complete"]);

/** The tools of the mail that go to people. */
const GOES_TO_PEOPLE = /(?:^|_)(?:send_mail|save_draft|invite_by_mail|change_invitation_by_mail|call_off_by_mail)$/;
/** The tools of the calendar that take a time of an event to be. */
const WRITES_A_TIME = /(?:^|_)(?:add|prepare|change)_event$/;
export const writesATime = ({ tool }: Record<string, unknown>): boolean => typeof tool === "string" && WRITES_A_TIME.test(tool);

function argsOf(input: Record<string, unknown>): Record<string, unknown> | null {
	const { args } = input;
	let given: unknown;
	try { given = typeof args === "string" ? JSON.parse(args) : args; } catch { return null; }
	return given && typeof given === "object" && !Array.isArray(given) ? given as Record<string, unknown> : null;
}
const giveArgs = (input: Record<string, unknown>, own: Record<string, unknown>): void => { input.args = typeof input.args === "string" ? JSON.stringify(own) : own; };

/**
 * One person given as a text where a list of people belongs is that list: a small AI was told so three times and sent the
 * same call again. Who it goes to stays as written, and is judged and asked about as ever. Only for our own mail programs:
 * another connector's send_mail may want the text (namesOnePerson, connectorCalled).
 */
export function peopleAsList(input: Record<string, unknown>): void {
	const args = typeof input.tool === "string" && GOES_TO_PEOPLE.test(input.tool) ? argsOf(input) : null;
	if (!args) return;
	const lists = ["to", "cc", "bcc"].flatMap((name) => { const people = args[name]; return typeof people === "string" && people.trim() ? [[name, [people.trim()]] as const] : []; });
	if (lists.length > 0) giveArgs(input, { ...args, ...Object.fromEntries(lists) });
}

/** A mail with a person written as a text, by the tool's name alone: whose tool it is decides whether that becomes a list. */
export function namesOnePerson(input: Record<string, unknown>): boolean {
	const args = typeof input.tool === "string" && GOES_TO_PEOPLE.test(input.tool) ? argsOf(input) : null;
	return args !== null && ["to", "cc", "bcc"].some((name) => typeof args[name] === "string");
}

/** Which of the room's connectors a call goes to: the one it names, or the one whose name its tool begins with. Nothing where that isn't clear. */
export function connectorCalled({ server, tool }: Record<string, unknown>, connectors: readonly string[]): string | undefined {
	if (server !== undefined) return typeof server === "string" && connectors.includes(server) ? server : undefined;
	const begins = typeof tool === "string" ? connectors.filter((name) => tool.replace(GOES_TO_PEOPLE, "").replace(WRITES_A_TIME, "") === name.replace(/-/g, "_")) : [];
	return begins.length === 1 ? begins[0] : undefined;
}

const IN_UTC = /^(\d{4}-\d\d-\d\d)T(\d\d):(\d\d)(?::\d\d(?:\.\d+)?)?(?:Z|\+00:?00)$/;

/** Whether their words name this hour as a time: "at 14:00", "um 14 Uhr", "2 pm", "at 2". "For 14 people" doesn't. */
function namesHour(words: string, hour: number, minute: number): boolean {
	const said = String.raw`0?(?:${hour}|${hour % 12 || 12})`, before = String.raw`(?<![\d:.,/-])`, ends = String.raw`(?![:.h,/-]?\d)`;
	const to = String.raw`(?:@|at|by|from|um|ab|gegen|von|bis|à|dès|vers|a las?|las|desde|hasta|alle|dalle|all['’]|dall['’])`, after = String.raw`\s?(?:[ap]\.?m(?!\p{L})|(?:h|uhr|heures?|o['’]clock|ore|horas?)(?!\p{L}))`;
	const minutes = String(minute).padStart(2, "0"), moved = String.raw`(?<!\p{L})(?:to|auf)\s?`, noWord = String.raw`(?!\s?\p{L})`;
	return new RegExp(`${before}${said}[:.h]${minutes}(?!\\d)${minute === 0 ? `|(?<!\\p{L})${to}\\s?${said}${ends}|${moved}${said}${ends}${noWord}|${before}${said}${after}` : ""}`, "iu").test(words);
}

/** The words where they say from when to when, or none: "from 2 to 3 pm", "14-15 Uhr", "de 14h à 15h". Then the later hour is the end, not what the first is in their zone. */
function rangeSaid(words: string, [hour, minute]: readonly [number, number], [endHour, endMinute]: readonly [number, number]): string | undefined {
	const said = (h: number, m: number) => String.raw`0?(?:${h}|${h % 12 || 12})${m === 0 ? "(?:[:.h]00)?" : `[:.h]${String(m).padStart(2, "0")}`}(?:\s?(?:[ap]\.?m\.?|h|uhr|heures?|ore|horas?)(?!\p{L}))?`;
	return new RegExp(String.raw`(?<![\d:.,/-])${said(hour, minute)}\s?(?:[-\u2010-\u2015]|(?:to|till?|until|and|bis|und|à|et|jusqu['’]à|a|y|hasta|alle|e)(?!\p{L}))\s?(?:las? )?${said(endHour, endMinute)}(?![\d:/-]|[.,]\d)`, "iu").exec(words)?.[0];
}

/** A place whose own clock is UTC for a part of the year, where a Z behind the hour they said can be right: "at 2 pm in London". */
const AT_UTC = /(?<!\p{L})(?:in|à|en|au|a|nel|nella) (?:the |la |el |il |l['’])?(?:london|londres|londra|edinburgh|edimburgo?|édimbourg|glasgow|manchester|birmingham|liverpool|bristol|leeds|cardiff|belfast|dublin|dublino|dublín|cork|galway|lissabon|lisbon|lisbonne|lisboa|lisbona|porto|oporto|faro|madeira|reykjav[ií]k|uk|u\.k\.|united kingdom|britain|great britain|england|scotland|wales|ireland|portugal|iceland|gro(?:ß|ss)britannien|schottland|irland|island|royaume-uni|grande-bretagne|angleterre|écosse|irlande|islande|reino unido|gran bretaña|inglaterra|escocia|irlanda|islandia|regno unito|gran bretagna|inghilterra|scozia|portogallo|islanda)(?!\p{L})/iu;

/**
 * "Tomorrow at 14:00" was written as 14:00Z by a small AI each time, which is 15:00 in Zurich in winter. Where the hour the
 * person said is the one that stands there, it is their own time, and the Z goes. Where they say UTC, or the time in
 * their zone is one they said too, or another place's clock is meant, it stays. Only for our own calendar, as with the mail.
 */
export function timeAsSaid(input: Record<string, unknown>, words: string): void {
	if (!writesATime(input) || /(?<!\p{L})(?:utc|gmt|zulu|\d\d? ?z)(?!\p{L})/iu.test(words) || OTHER_CLOCK.test(words) || AT_UTC.test(words)) return;
	const given = argsOf(input);
	if (!given) return;
	const { starts, ends } = given;
	const at = typeof starts === "string" ? IN_UTC.exec(starts) : null;
	if (!at) return;
	const [hour, minute] = [Number(at[2]), Number(at[3])], here = new Date(starts as string);
	if (Number.isNaN(here.getTime()) || (here.getHours() === hour && here.getMinutes() === minute)) return;
	const end = typeof ends === "string" ? IN_UTC.exec(ends) : null;
	const range = end ? rangeSaid(words, [hour, minute], [Number(end[2]), Number(end[3])]) : undefined;
	// "At 15:00 with 2 to 3 people" names the hour here beside the two numbers.
	if ((range === undefined && !namesHour(words, hour, minute)) || namesHour(range === undefined ? words : words.replace(range, " , "), here.getHours(), here.getMinutes())) return;
	giveArgs(input, { ...given, starts: `${at[1]}T${at[2]}:${at[3]}`, ...(end ? { ends: `${end[1]}T${end[2]}:${end[3]}` } : {}) });
}

type Session = { getAllTools?(): ReadonlyArray<{ name: string; description?: string }> } | null | undefined;
/** The room's connectors, as the description of the tool that reaches them all names them. */
export function connectorNames(session: Session): string[] {
	const line = /^Servers: (.*)$/m.exec(session?.getAllTools?.().find(({ name }) => name === "mcp")?.description ?? "")?.[1] ?? "";
	return [...line.matchAll(/(?:^|, )([^,()]+?) \(/g)].map(([, name]) => name!);
}

/** The tools of our own mail and calendar programs, which a room calls with the connector's name before them. */
export const OURS: Readonly<Record<"mail" | "calendar", ReadonlySet<string>>> = {
	mail: new Set(["needs_answer", "search_mail", "read_mail", "save_attachments", "read_conversation", "invitations_in_mail", "sent_invitations", "find_person", "list_folders", "send_mail", "answer_invitation_by_mail", "invite_by_mail", "change_invitation_by_mail", "call_off_by_mail", "save_draft", "organise_mail"]),
	calendar: new Set(["list_events", "search_events", "free_time", "open_invitations", "list_calendars", "answer_invitation", "add_event", "prepare_event", "change_event", "remove_event"]),
};

/** Puts such an input right in place, as the runtime hands the same one to the tool. */
export function putCallRight(input: Record<string, unknown>, connectors: readonly string[]): void {
	const { action, tool, server } = input;
	if (typeof action === "string" && !ACTIONS.has(action) && tool === undefined && input.describe === undefined) {
		delete input.action;
		delete input.args;
		if (/^[\w.-]{1,200}$/.test(action) && !["list", "search", "status", "describe", "connect", "call"].includes(action)) input.describe = action;
		return;
	}
	// "find_person" for "mail_find_person": the same call by its whole name.
	const ours = typeof tool === "string" ? (["mail", "calendar"] as const).find((app) => OURS[app].has(tool) && connectors.includes(app) && (server === undefined || server === app)) : undefined;
	if (ours) {
		input.tool = `${ours}_${tool as string}`;
		return;
	}
	if (typeof tool === "string" && connectors.includes(tool) && (server === undefined || server === tool)) {
		delete input.tool;
		delete input.args;
		input.server = tool;
	}
}
