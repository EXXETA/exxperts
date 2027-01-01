// A person's Teams at their company or school, through Microsoft Graph: the chats and channels they are in. A message goes
// only into a chat or channel that is there, named as the person was shown it.
import { z } from "zod";
import { readHtml, saidOf } from "./mail-html.mjs";
import { plain } from "./mail-rules.mjs";
import { PlainError } from "./mail-settings.mjs";
import { cleanText, count, DAY, oneLine, sayWhen, snippet, whatItWants, wrapForeign } from "./mail-text.mjs";
import { LOOKING } from "./mail-tools.mjs";
import { MicrosoftTrouble } from "./microsoft-calls.mjs";
import { DISGUISE } from "./recipient.mjs";
import { tellBeforeAsking } from "./rehearsal.mjs";

const at = (id) => encodeURIComponent(id);
const MOST_TEXT = 20_000;
/** A chat of more people than this is told by how many they are. */
const NAMED = 6;

/** What a message says; `told` also says where words are missing. */
function textOf(message, { told = false } = {}) {
	if (String(message.body?.contentType).toLowerCase() === "text") return cleanText(message.body.content).trim();
	const seen = readHtml(message.body?.content ?? "");
	return [cleanText(seen.text).trim(), ...(told ? saidOf(seen) : [])].filter(Boolean).join("\n");
}
const senderOf = (message) => oneLine(message.from?.user?.displayName ?? message.from?.application?.displayName ?? "", 120) || "somebody";
const said = (message) => message.messageType === "message" && !message.deletedDateTime;

function lineOf(message, own) {
	const files = (message.attachments ?? []).map((one) => oneLine(one.name ?? "", 120)).filter(Boolean);
	const mine = own && message.from?.user?.id === own;
	return `== ${sayWhen(new Date(message.createdDateTime))}, ${senderOf(message)}${mine ? " (the person you work for)" : ""}${message.importance === "urgent" || message.importance === "high" ? ", marked as important" : ""}\nid: ${message.id}\n${textOf(message, { told: true }) || "(no text)"}${files.length ? `\nfiles: ${files.join(", ")}` : ""}`;
}

/** The newest that fit, oldest first. */
function shownOf(rows) {
	let room = MOST_TEXT;
	const kept = [];
	for (const row of rows) {
		const text = row.length > 4000 ? `${row.slice(0, 4000)}\n[Cut here.]` : row;
		if (kept.length && text.length > room) break;
		room -= text.length;
		kept.unshift(text);
	}
	return kept;
}

export class Teams {
	/** `settings`: { address, user, userId }. */
	constructor(account, settings) {
		this.account = account;
		this.settings = settings;
	}

	#others = (chat) => (chat.members ?? []).filter((one) => one.userId !== this.settings.userId).map((one) => ({ name: oneLine(one.displayName ?? "", 120) || oneLine(one.email ?? "", 200) || "somebody", address: oneLine(one.email ?? "", 200) }));
	/** What a chat is called: its own name, or who else is in it. */
	nameOf(chat) {
		const others = this.#others(chat);
		if (chat.topic) return oneLine(chat.topic, 200);
		if (!others.length) return "Notes to oneself";
		return `${others.slice(0, NAMED).map((one) => one.name).join(", ")}${others.length > NAMED ? ` and ${others.length - NAMED} more` : ""}`;
	}
	readersOf = (chat) => this.#others(chat).map((one) => (one.address && one.address !== one.name ? `${one.name} (${one.address})` : one.name));

	async chat(id, signal) {
		try {
			return await this.account.get(`/chats/${at(id)}`, { $expand: "members" }, { signal });
		} catch (error) {
			if (error instanceof MicrosoftTrouble && [400, 404].includes(error.status)) throw new PlainError("There is no chat with that id. List the chats again and use an id from there.");
			throw error;
		}
	}

	async channel(id, signal) {
		const [, team, channel] = /^([0-9a-f-]{36})\/(\S+)$/i.exec(id.trim()) ?? [];
		const gone = "There is no channel with that id. List the teams again and use an id from there.";
		if (!channel) throw new PlainError(gone);
		try {
			const [one, other] = await Promise.all([this.account.get(`/teams/${at(team)}`, { $select: "id,displayName" }, { signal }), this.account.get(`/teams/${at(team)}/channels/${at(channel)}`, { $select: "id,displayName" }, { signal })]);
			return { path: `/teams/${at(team)}/channels/${at(channel)}`, name: channelName(one, other) };
		} catch (error) {
			if (error instanceof MicrosoftTrouble && [400, 404].includes(error.status)) throw new PlainError(gone);
			throw error;
		}
	}
}
const channelName = (team, channel) => `${oneLine(team.displayName ?? "", 150)}, ${oneLine(channel.displayName ?? "", 150)}`;

// ── Looking ─────────────────────────────────────────────────────────────────

async function listChats(teams, { text, limit = 20 }, signal) {
	const words = plain(text ?? "").split(/\s+/).filter(Boolean);
	const { items, more } = await teams.account.list("/me/chats", { $expand: "members,lastMessagePreview", $orderby: "lastMessagePreview/createdDateTime desc", $top: 50 }, { signal, most: words.length ? 300 : limit, pages: 6 });
	const fits = items.filter((chat) => { const all = plain(`${chat.topic ?? ""} ${teams.readersOf(chat).join(" ")}`); return words.every((word) => all.includes(word)); });
	const shown = fits.slice(0, limit);
	if (!shown.length) return words.length ? `None of the person's ${more ? "newer " : ""}chats fits that. Only chats that are there already can be used; a new one is started in Teams.` : "The person has no chats in Teams.";
	return [`${count(shown.length, "chat")}, the newest first. read_chat reads one.`, wrapForeign(shown.map((chat, index) => {
		const last = chat.lastMessagePreview;
		const readers = teams.readersOf(chat);
		return [`${index + 1}. ${teams.nameOf(chat)}`, `   id: ${chat.id}`, `   ${chat.chatType === "oneOnOne" ? "with" : chat.chatType === "meeting" ? "a meeting's chat, with" : "a group with"} ${readers.slice(0, NAMED).join(", ") || "nobody else"}${readers.length > NAMED ? ` and ${readers.length - NAMED} more` : ""}`, last?.createdDateTime ? `   last: ${sayWhen(new Date(last.createdDateTime))}, ${senderOf(last)}: ${snippet(textOf(last), 160) || "(no text)"}` : ""].filter(Boolean).join("\n");
	}).join("\n"))].join("\n\n");
}

async function readChat(teams, { id, limit = 30 }, signal) {
	const chat = await teams.chat(id, signal);
	const { items, more } = await teams.account.list(`/chats/${at(id)}/messages`, { $top: 50 }, { signal, most: 200, pages: 4 });
	const messages = items.filter(said).sort((a, b) => Date.parse(b.createdDateTime) - Date.parse(a.createdDateTime)).slice(0, limit);
	if (!messages.length) return `Nothing was written in this chat${more ? " lately" : ""}.`;
	const shown = shownOf(messages.map((message) => lineOf(message, teams.settings.userId)));
	return [`The newest ${count(shown.length, "message")} of this chat, oldest first.`, wrapForeign([`Chat: ${teams.nameOf(chat)}`, ...shown].join("\n\n"))].join("\n\n");
}

async function listTeams(teams, _args, signal) {
	const { items } = await teams.account.list("/me/joinedTeams", { $select: "id,displayName,description" }, { signal, most: 100 });
	if (!items.length) return "The person is in no team.";
	const lists = await Promise.all(items.slice(0, 40).map((team) => teams.account.list(`/teams/${at(team.id)}/channels`, { $select: "id,displayName" }, { signal, most: 100 }).then(({ items: channels }) => channels, (error) => { if (error instanceof MicrosoftTrouble && error.why !== "password") return null; throw error; })));
	return [`${count(items.length, "team")}${items.length > 40 ? ", the first 40 with their channels" : ""}. read_channel reads a channel.`, wrapForeign(lists.map((channels, index) => [`${index + 1}. ${oneLine(items[index].displayName ?? "", 150)}`, ...(channels?.map((channel) => `   - ${oneLine(channel.displayName ?? "", 150)}\n     id: ${items[index].id}/${channel.id}`) ?? ["   (its channels can't be read)"])].join("\n")).join("\n"))].join("\n\n");
}

async function readChannel(teams, { id, days = 14, limit = 20 }, signal) {
	const channel = await teams.channel(id, signal);
	const since = Date.now() - days * DAY;
	const { items, more } = await teams.account.list(`${channel.path}/messages`, { $expand: "replies", $top: 50 }, { signal, most: 200, pages: 4 });
	const whenOf = (thread) => Math.max(...[thread, ...(thread.replies ?? [])].map((one) => Date.parse(one.createdDateTime) || 0));
	const threads = items.filter((one) => one.messageType === "message" && whenOf(one) >= since).sort((a, b) => whenOf(b) - whenOf(a));
	const own = teams.settings.userId;
	const rows = threads.slice(0, limit).map((thread) => {
		const answers = (thread.replies ?? []).filter(said).sort((a, b) => Date.parse(a.createdDateTime) - Date.parse(b.createdDateTime));
		const first = thread.deletedDateTime ? `== (deleted)\nid: ${thread.id}` : `${thread.subject ? `Subject: ${oneLine(thread.subject, 200)}\n` : ""}${lineOf(thread, own)}`;
		return [first, ...answers.slice(-15).map((answer) => lineOf(answer, own).replace(/^/gm, "    "))].join("\n");
	});
	if (!rows.length) return `Nothing was written in this channel in the last ${count(days, "day")}${more ? ", as far as could be looked at" : ""}.`;
	const shown = shownOf(rows);
	return [`${count(shown.length, "conversation")} of the last ${count(days, "day")}${threads.length > shown.length ? ` of ${threads.length}` : ""}, the newest last. Answers are set in.`, wrapForeign([`Channel: ${channel.name}`, ...shown].join("\n\n"))].join("\n\n");
}

// ── Writing ─────────────────────────────────────────────────────────────────

function readText(text) {
	if (!text.trim()) throw new PlainError("The message has no text.");
	if (DISGUISE.test(text) || !text.isWellFormed()) throw new PlainError("The text has hidden or broken characters in it. Write it without them.");
	return text.replace(/\r\n?/g, "\n").trim();
}

async function sendChat(teams, args, signal) {
	const text = readText(args.text);
	const chat = await teams.chat(args.id, signal);
	const name = teams.nameOf(chat);
	if (plain(name) !== plain(args.chat)) throw new PlainError(`Nothing was sent: that chat has another name. Give it as list_chats shows it. It is called:\n${wrapForeign(`"${name}"`)}`);
	tellBeforeAsking(signal, { things: { [args.id]: { title: name, now: { people: teams.readersOf(chat).slice(0, 40).join("\n") } } } });
	await teams.account.change("POST", `/chats/${at(args.id)}/messages`, { body: { contentType: "text", content: text } }, { signal });
	return `Sent in the Teams chat "${name}".`;
}

async function sendChannel(teams, args, signal) {
	const text = readText(args.text);
	const channel = await teams.channel(args.id, signal);
	if (plain(channel.name) !== plain(args.channel)) throw new PlainError(`Nothing was sent: that channel has another name. Give it as the team's name, a comma and the channel's name. It is:\n${wrapForeign(`"${channel.name}"`)}`);
	let answered;
	if (args.answers_id) {
		try {
			answered = await teams.account.get(`${channel.path}/messages/${at(args.answers_id)}`, undefined, { signal });
		} catch (error) {
			if (error instanceof MicrosoftTrouble && [400, 404].includes(error.status)) throw new PlainError("Nothing was sent: there is no message with the id in answers_id in this channel. Answers go to the first message of a conversation.");
			throw error;
		}
		tellBeforeAsking(signal, { answers: `${senderOf(answered)}, ${sayWhen(new Date(answered.createdDateTime))}`, wrote: textOf(answered) });
	}
	await teams.account.change("POST", `${channel.path}/messages${answered ? `/${at(args.answers_id)}/replies` : ""}`, { body: { contentType: "text", content: text } }, { signal });
	return `Sent in the Teams channel "${channel.name}"${answered ? ", as an answer" : ""}.`;
}

// ── What the assistant is told ──────────────────────────────────────────────

const id = (what) => z.string().min(1).max(500).describe(what);
const text = z.string().min(1).max(20_000).describe("What the message says, as it will be read. Plain text: no Markdown and no HTML.");
const SEND = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: true };

export const TEAMS_TOOLS = [
	{
		name: "list_chats",
		title: "List Teams chats",
		description: "Lists the person's chats in Teams with who is in them and the last message, the newest first. With text: the chats with those people or that name. Messages can't be searched by their words.",
		annotations: LOOKING,
		parts: ["chats"],
		schema: z.strictObject({ text: z.string().max(200).optional().describe("Part of a person's name or of the chat's name."), limit: z.number().int().min(1).max(50).default(20).describe("The most chats to list.") }),
		run: listChats,
	},
	{
		name: "read_chat",
		title: "Read a Teams chat",
		description: "Gives the newest messages of a chat, oldest first.",
		annotations: LOOKING,
		parts: ["chats"],
		schema: z.strictObject({ id: id("The chat's id, from list_chats."), limit: z.number().int().min(1).max(100).default(30).describe("The most messages to give.") }),
		run: readChat,
	},
	{
		name: "list_teams",
		title: "List teams and channels",
		description: "Lists the teams the person is in, each with its channels.",
		annotations: LOOKING,
		parts: ["channels"],
		schema: z.strictObject({}),
		run: listTeams,
	},
	{
		name: "read_channel",
		title: "Read a Teams channel",
		description: "Gives the newest conversations of a channel with their answers.",
		annotations: LOOKING,
		parts: ["channels"],
		schema: z.strictObject({ id: id("The channel's id, from list_teams."), days: z.number().int().min(1).max(90).default(14).describe("How many days back to look."), limit: z.number().int().min(1).max(50).default(20).describe("The most conversations to give.") }),
		run: readChannel,
	},
	{
		name: "send_teams_chat",
		title: "Send in a Teams chat",
		description: "Sends a message in one of the person's chats in Teams, in their name, right away. The person sees who reads it and what it says, and has to agree first. Only for a chat that is there already.",
		annotations: SEND,
		parts: ["chats"],
		schema: z.strictObject({ id: id("The chat's id, from list_chats."), chat: z.string().min(1).max(1000).describe("The chat's name, exactly as list_chats shows it."), text }),
		run: sendChat,
	},
	{
		name: "send_teams_channel",
		title: "Send in a Teams channel",
		description: "Writes in a channel in Teams, in the person's name, right away. Everybody in the team can read it. The person has to agree first.",
		annotations: SEND,
		parts: ["channels"],
		schema: z.strictObject({ id: id("The channel's id, from list_teams."), channel: z.string().min(1).max(400).describe("The team's name, a comma and the channel's name, as read_channel shows it."), answers_id: id("To answer in a conversation: the id of its first message.").optional(), text }),
		run: sendChannel,
	},
];
