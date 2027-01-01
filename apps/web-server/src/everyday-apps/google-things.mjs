// What a change at Google is for, read right before the person is asked about it: a call names a mail, an event or a file
// by a number nobody knows. Google is told that nobody can be asked meanwhile, so what it would ask about stays unnamed.

const NAME_TIME = 7000;
/** Google isn't there just now, which says nothing of the call. An error with no reason of its own is our own time running out. */
const AWAY = new Set(["away", "too-slow", "unreachable", "offline"]);
const words = (value, most = 160) => (typeof value === "string" ? value.replace(/\s+/g, " ").trim().slice(0, most) : "");

/** Google's own labels, as people know them. Archiving is taking a mail out of the inbox. */
const LABELS = { INBOX: "Inbox", UNREAD: "Unread", STARRED: "Starred", IMPORTANT: "Important", SPAM: "Spam", TRASH: "Trash", CATEGORY_PERSONAL: "Primary", CATEGORY_SOCIAL: "Social", CATEGORY_PROMOTIONS: "Promotions", CATEGORY_UPDATES: "Updates", CATEGORY_FORUMS: "Forums" };

const mail = ({ subject, sender, date } = {}) => ({ title: words(subject) || "(no subject)", now: { from: words(sender), date: words(date, 40) } });
const LOOKS = {
	message: { what: "mail", service: "gmail", tool: "get_message", args: (messageId) => ({ messageId, messageFormat: "MINIMAL" }), read: mail },
	thread: { what: "mail", service: "gmail", tool: "get_thread", args: (threadId) => ({ threadId, messageFormat: "MINIMAL" }), read: ({ messages }) => mail(Array.isArray(messages) ? messages.at(-1) : undefined) },
	draft: { what: "draft", service: "gmail", tool: "get_draft", args: (draftId) => ({ draftId }), read: ({ subject, plaintextBody, toRecipients }) => ({ title: words(subject) || "(no subject)", now: { to: (toRecipients ?? []).map((one) => words(one)).join(", "), text: String(plaintextBody ?? "").slice(0, 4000) } }) },
	event: {
		what: "event",
		service: "calendar",
		tool: "get_event",
		args: (eventId, { calendarId }) => ({ eventId, ...(calendarId ? { calendarId } : {}) }),
		read: ({ summary, start, end, attendees, organizer, recurrence, recurringEventId }) => ({
			title: words(summary) || "(no title)",
			now: {
				starts: words(start?.dateTime ?? start?.date, 40),
				ends: words(end?.dateTime ?? end?.date, 40),
				guests: (Array.isArray(attendees) ? attendees : []).filter((one) => one?.self !== true).map((one) => words(one?.email)).filter(Boolean).slice(0, 100).join(", "),
				organizer: organizer?.self === true ? "" : words(organizer?.email),
				...(Array.isArray(recurrence) && recurrence.length ? { series: "every" } : recurringEventId ? { series: "one" } : {}),
			},
		}),
	},
	file: { what: "file", service: "drive", tool: "get_file_metadata", args: (fileId) => ({ fileId, excludeContentSnippets: true }), read: ({ title, owner, mimeType }) => ({ title: words(title) || "(no name)", now: { owner: words(owner), kind: words(mimeType, 80) } }) },
};
const NAMED_BY = { messageId: "message", replyToMessageId: "message", threadId: "thread", replyThreadId: "thread", draftId: "draft", eventId: "event", fileId: "file", parentId: "file", documentId: "file", spreadsheetId: "file" };

/** What an answer says, as Google's own object. */
export function objectIn({ structuredContent, content }) {
	if (structuredContent && typeof structuredContent === "object") return structuredContent;
	for (const part of Array.isArray(content) ? content : []) {
		try {
			const read = JSON.parse(part.text);
			if (read && typeof read === "object") return read;
		} catch {}
	}
	return null;
}

/** `things`: what the call's numbers stand for, by number. `missing`: what Google says it doesn't have. `unsaid`: what Google didn't answer for, and why, so the question would show a bare number, and not whom it tells. What it answers in a form not known here, and names of labels and calendars, are only left out. */
export async function thingsOf(account, tool, args, signal) {
	if (!tool.changes) return { things: {} };
	const things = {};
	let missing, unsaid;
	const look = async (service, name, given) => {
		const result = await account.call(service, name, given, { signal, ms: NAME_TIME }).catch((error) => ({ trouble: error }));
		if (result.trouble) return { trouble: result.trouble };
		return !result.wantsToAsk ? { gone: result.isError === true && /not.?found|no such|404|does not exist/i.test(JSON.stringify(result.content ?? "")), refused: result.isError === true, read: result.isError === true ? null : objectIn(result) } : null;
	};
	const asked = Object.entries(NAMED_BY).filter(([name]) => typeof args[name] === "string" && args[name] && !(name === "parentId" && args[name] === "root")).map(async ([name, kind]) => {
		const { what, service, tool: reads, args: given, read } = LOOKS[kind];
		const found = await look(service, reads, given(args[name], args));
		if (found?.gone) missing ??= what;
		else if (found?.read) things[args[name]] = read(found.read);
		// Of an event the question has to say whom it tells. Elsewhere a look that Google always refuses would stop changes it takes.
		else if (found?.trouble ? kind === "event" || AWAY.has(found.trouble.why ?? "away") : found?.refused && kind === "event") unsaid ??= { what, why: found.trouble?.detail ?? "" };
	});
	if (Array.isArray(args.labelIds)) {
		for (const id of args.labelIds) if (Object.hasOwn(LABELS, id)) things[id] = { title: LABELS[id] };
		if (args.labelIds.some((id) => !Object.hasOwn(LABELS, id))) asked.push(look("gmail", "list_labels", {}).then((found) => {
			for (const label of found?.read?.labels ?? []) if (args.labelIds.includes(label?.labelId)) things[label.labelId] = { title: words(label.name) };
		}));
	}
	if (typeof args.calendarId === "string" && args.calendarId !== "primary") asked.push(look("calendar", "list_calendars", { pageSize: 100 }).then((found) => {
		for (const calendar of found?.read?.calendars ?? []) if (calendar?.id === args.calendarId) things[calendar.id] = { title: words(calendar.summary) };
	}));
	await Promise.all(asked);
	return { things, ...(missing ? { missing } : unsaid ? { unsaid } : {}) };
}
