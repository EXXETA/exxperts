// A calendar service of our own to try the calendar program with, in plain Node
// and with nothing of the program's code: a CalDAV server with a name and
// password, and a private link to all its events as one calendar file.
//
//   startCalendarStandIn({ user, password, calendars: [{ name, events: [ics text], readOnly? }] })
//     -> { url, linkUrl, newLink(), events(name), put(name, file, ics), requests, mailed, reply(name, address, answer), dropNext(n), answerNext(status), cutNext(n), close() }
//
//   url           the address a person would type (discovery starts at its /.well-known/caldav)
//   linkUrl       the private link as it is now
//   newLink()     the person makes a new one on the service's page: the old one leads nowhere
//   events(name)  the calendar's entries as they are now, as texts
//   put(...)      changes an entry behind the program's back
//   requests      every request so far: { method, path, status, signedIn }
//   mailed        every message it sent to guests: { method: "REQUEST" | "CANCEL", to, from, title }. It mails them by
//                 itself as RFC 6638 has it, and notes beside each how that went; with invites: false it keeps the
//                 guests and says nothing, and an address in unreachable gets no mail. Where somebody else invites, a
//                 changed answer goes to them as { method: "REPLY", to, from, title, answer, date }, and a guest who
//                 changes anything else is refused
//   reply(...)    a guest answers: ACCEPTED, DECLINED or TENTATIVE
//   dropNext(n)   breaks off the next n connections without an answer; with "after", once the change is made
//   answerNext(s) answers the next request with this status
//   cutNext(n)    the link's next n files stop in the middle, with nothing in the answer that says so
//
// An event may be given as a whole VCALENDAR or as its VEVENT parts alone.
//
// By itself, `node everyday-calendar-stand-in.mjs` serves a believable day until
// it is stopped and prints what to type into the app.
import { createHash, randomBytes, randomUUID } from "node:crypto";
import http from "node:http";
import { pathToFileURL } from "node:url";

const escapeXml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const etagOf = (text) => `"${createHash("sha256").update(text).digest("hex").slice(0, 16)}"`;
const lineEnds = (text) => `${text.trim().split(/\r?\n/).join("\r\n")}\r\n`;
const asCalendar = (text) => (/BEGIN:VCALENDAR/.test(text) ? lineEnds(text) : lineEnds(`BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Stand-in//EN\n${text.trim()}\nEND:VCALENDAR`));
const unfold = (text) => text.replace(/\r?\n[ \t]/g, "");
const uidOf = (text) => /^UID:(.+)$/m.exec(unfold(text))?.[1].trim();

/** Roughly when an entry is, as UTC days; a repeating one could be any time. The program has to sort out the rest itself. */
function mayTouch(text, from, to) {
	const lines = unfold(text);
	if (/^(RRULE|RDATE|RECURRENCE-ID)/m.test(lines)) return true;
	const day = (name) => {
		const m = new RegExp(`^${name}[^:\\n]*:(\\d{4})(\\d\\d)(\\d\\d)`, "m").exec(lines.slice(lines.indexOf("BEGIN:VEVENT")));
		return m && Date.UTC(m[1], m[2] - 1, m[3]);
	};
	const start = day("DTSTART");
	const end = day("DTEND") ?? start;
	return start === null || (end + 2 * 86_400_000 > from && start - 86_400_000 < to);
}
const readTime = (text) => {
	const m = /^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/.exec(text ?? "");
	return m && Date.UTC(m[1], m[2] - 1, m[3], m[4], m[5], m[6]);
};

export async function startCalendarStandIn({ user = "robin@example.com", password = "stand-in-password", calendars = [], port = 0, invites = true, unreachable = [], addresses = [user] } = {}) {
	const login = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
	const freshPath = () => `/feeds/private-${randomBytes(16).toString("hex")}/basic.ics`;
	let linkPath = freshPath();
	let cuts = 0;
	const shelves = new Map();
	calendars.forEach(({ name, events = [], readOnly = false }, at) => {
		const files = new Map();
		for (const event of events) files.set(`${encodeURIComponent(uidOf(event) ?? randomUUID())}.ics`, asCalendar(event));
		shelves.set(`/dav/calendars/robin/cal-${at + 1}/`, { name, files, readOnly });
	});
	const requests = [];
	const mailed = [];
	const guestsOf = (text) => {
		const lines = unfold(text ?? "").split(/\r?\n/);
		const from = lines.find((line) => /^ORGANIZER[;:]/.test(line))?.replace(/^.*?mailto:/i, "").toLowerCase();
		if (!addresses.includes(from)) return { from, people: new Set() };
		return { from, people: new Set(lines.filter((line) => /^ATTENDEE[;:]/.test(line)).map((line) => line.replace(/^.*?mailto:/i, "").toLowerCase()).filter((address) => !addresses.includes(address))) };
	};
	const factsOf = (text) => unfold(text ?? "").split(/\r?\n/).filter((line) => /^(DTSTART|DTEND|RRULE|EXDATE|RECURRENCE-ID)[;:]/.test(line) && !/^DTSTART:\d{8}T\d{6}$/.test(line)).sort().join("\n");
	/** Mails the guests of what is being saved or deleted, and gives the text as the service keeps it. */
	function schedule(before, after) {
		const [was, is] = [guestsOf(before), guestsOf(after)];
		const title = /^SUMMARY:(.*)$/m.exec(unfold(after ?? before))?.[1].trim();
		const send = (method, to) => { if (!unreachable.includes(to)) mailed.push({ method, to, from: is.from ?? was.from, title }); };
		for (const one of was.people) if (!is.people.has(one)) send("CANCEL", one);
		for (const one of is.people) send("REQUEST", one);
		if (after === undefined || !is.people.size) return after;
		const moved = before !== undefined && factsOf(before) !== factsOf(after);
		return `${unfold(after).trim().split(/\r?\n/).map((line) => {
			const address = /^ATTENDEE[;:]/.test(line) && line.replace(/^.*?mailto:/i, "").toLowerCase();
			if (!address || !is.people.has(address)) return line;
			const kept = line.replace(/;SCHEDULE-STATUS="?[\d.,]+"?/, "").replace(/^ATTENDEE/, `ATTENDEE;SCHEDULE-STATUS="${unreachable.includes(address) ? "5.1" : "1.1"}"`);
			return moved ? kept.replace(/PARTSTAT=[A-Z-]+/, "PARTSTAT=NEEDS-ACTION") : kept;
		}).join("\r\n")}\r\n`;
	}
	/** An entry's events, each with its lines and the date of a series it stands for. */
	const eventsOf = (text) => [...unfold(text ?? "").matchAll(/BEGIN:VEVENT\r?\n([\s\S]*?)END:VEVENT/g)].map(([, body]) => {
		const lines = body.trim().split(/\r?\n/);
		return { lines, date: lines.find((line) => line.startsWith("RECURRENCE-ID"))?.replace(/^.*:/, "") };
	});
	const isOwnLine = (line) => /^ATTENDEE[;:]/.test(line) && addresses.includes(line.replace(/^.*?mailto:/i, "").toLowerCase());
	const answerIn = ({ lines }) => /;PARTSTAT=([A-Z-]+)/.exec((lines.find(isOwnLine) ?? "").replace(/"[^"]*"/g, ""))?.[1] ?? "NEEDS-ACTION";
	/** What a guest may leave different in an event (RFC 6638, 3.2.2.1): their answer, times of change and reminders; a date taken out of a series has its own times too. */
	const fixedLines = ({ lines }, asDate) => lines.filter((line) => !/^(DTSTAMP|LAST-MODIFIED|CREATED|TRANSP)[;:]/.test(line) && !(asDate && /^(DTSTART|DTEND|RRULE|EXDATE|RDATE|RECURRENCE-ID)[;:]/.test(line))).map((line) => (isOwnLine(line) ? line.replace(/;PARTSTAT=[A-Z-]+/, "") : line)).sort().join("\n");
	/** A guest saves an event somebody else invited them to. Gives the text as the service keeps it, or null where they changed what isn't theirs. */
	function reply(before, after) {
		const was = eventsOf(before);
		let kept = unfold(after);
		for (const event of eventsOf(after)) {
			const same = was.find(({ date }) => date === event.date);
			const old = same ?? was.find(({ date }) => date === undefined);
			if (!old || fixedLines(old, !same) !== fixedLines(event, !same)) return null;
			if (answerIn(old) === answerIn(event)) continue;
			const line = event.lines.find((one) => one.startsWith("ORGANIZER"));
			if (/SCHEDULE-AGENT=(CLIENT|NONE)/i.test(line)) continue;
			const to = line.replace(/^.*?mailto:/i, "").toLowerCase();
			if (!unreachable.includes(to)) mailed.push({ method: "REPLY", to, from: event.lines.find(isOwnLine).replace(/^.*?mailto:/i, ""), title: event.lines.find((one) => one.startsWith("SUMMARY"))?.slice(8), answer: answerIn(event), ...(event.date ? { date: event.date } : {}) });
			const noted = event.lines.map((one) => (one === line ? line.replace(/;SCHEDULE-STATUS="?[\d.,]+"?/, "").replace(/^ORGANIZER/, `ORGANIZER;SCHEDULE-STATUS="${unreachable.includes(to) ? "5.1" : "1.1"}"`) : one));
			kept = kept.replace(event.lines.join("\r\n"), () => noted.join("\r\n"));
		}
		return kept;
	}
	let drops = 0;
	let dropAfter = false;
	let nextStatus;

	const propsOf = {
		root: () => "<d:resourcetype><d:collection/></d:resourcetype><d:current-user-principal><d:href>/dav/principals/robin/</d:href></d:current-user-principal>",
		principal: () => `<d:resourcetype><d:principal/></d:resourcetype><c:calendar-home-set><d:href>/dav/calendars/robin/</d:href></c:calendar-home-set><c:calendar-user-address-set>${addresses.map((address) => `<d:href>mailto:${escapeXml(address)}</d:href>`).join("")}</c:calendar-user-address-set>`,
		home: () => "<d:resourcetype><d:collection/></d:resourcetype><d:displayname>Robin</d:displayname>",
		tasks: () => '<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>Reminders</d:displayname><c:supported-calendar-component-set><c:comp name="VTODO"/></c:supported-calendar-component-set>',
		calendar: ({ name, readOnly }) => `<d:resourcetype><d:collection/><c:calendar/></d:resourcetype><d:displayname>${escapeXml(name)}</d:displayname><c:supported-calendar-component-set><c:comp name="VEVENT"/></c:supported-calendar-component-set><d:current-user-privilege-set><d:privilege><d:read/></d:privilege>${readOnly ? "" : "<d:privilege><d:write/></d:privilege>"}</d:current-user-privilege-set>`,
	};
	const response = (href, props) => `<d:response><d:href>${escapeXml(href)}</d:href><d:propstat><d:prop>${props}</d:prop><d:status>HTTP/1.1 200 OK</d:status></d:propstat></d:response>`;
	const multistatus = (rows) => `<?xml version="1.0" encoding="utf-8"?>\n<d:multistatus xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav">${rows.join("")}</d:multistatus>`;
	const XML = { "Content-Type": "application/xml; charset=utf-8" };

	function answer(method, path, headers, body) {
		if (path === linkPath) {
			const parts = [...shelves.values()].flatMap(({ files }) => [...files.values()]).map((text) => text.replace(/^[\s\S]*?(?=BEGIN:(VEVENT|VTIMEZONE))/, "").replace(/END:VCALENDAR\s*$/, ""));
			const text = `BEGIN:VCALENDAR\r\nVERSION:2.0\r\nPRODID:-//Stand-in//EN\r\nX-WR-CALNAME:${[...shelves.values()][0]?.name ?? "Calendar"}\r\n${parts.join("")}END:VCALENDAR\r\n`;
			if (cuts > 0) {
				cuts -= 1;
				return [200, { "Content-Type": "text/calendar; charset=utf-8" }, text.slice(0, Math.floor(text.length / 2))];
			}
			const etag = etagOf(text);
			if (headers["if-none-match"] === etag) return [304, { ETag: etag }];
			return [200, { "Content-Type": "text/calendar; charset=utf-8", ETag: etag }, text];
		}
		if (path === "/.well-known/caldav") return [301, { Location: "/dav/" }];
		if (headers.authorization !== login) return [401, { "WWW-Authenticate": 'Basic realm="Stand-in"' }, "Wrong name or password"];
		if (method === "OPTIONS") return [200, { Allow: "OPTIONS, GET, PUT, DELETE, PROPFIND, REPORT", DAV: `1, 3, access-control, calendar-access${invites ? ", calendar-auto-schedule" : ""}` }];
		if (method === "PROPFIND") {
			const deep = headers.depth === "1";
			if (path === "/dav/") return [207, XML, multistatus([response(path, propsOf.root())])];
			if (path === "/dav/principals/robin/") return [207, XML, multistatus([response(path, propsOf.principal())])];
			if (path === "/dav/calendars/robin/") return [207, XML, multistatus([response(path, propsOf.home()), ...(deep ? [...[...shelves].map(([href, shelf]) => response(href, propsOf.calendar(shelf))), response("/dav/calendars/robin/tasks/", propsOf.tasks())] : [])])];
			if (shelves.has(path)) return [207, XML, multistatus([response(path, propsOf.calendar(shelves.get(path)))])];
			return [404, {}, "Nothing here"];
		}
		if (method === "REPORT" && shelves.has(path)) {
			const range = /time-range[^>]*start="([^"]+)"[^>]*end="([^"]+)"/.exec(body);
			const [from, to] = [readTime(range?.[1]) ?? -Infinity, readTime(range?.[2]) ?? Infinity];
			const rows = [...shelves.get(path).files].filter(([, text]) => mayTouch(text, from, to)).map(([file, text]) => response(path + file, `<d:getetag>${escapeXml(etagOf(text))}</d:getetag><c:calendar-data>${escapeXml(text)}</c:calendar-data>`));
			return [207, XML, multistatus(rows)];
		}
		const cut = path.lastIndexOf("/") + 1;
		const shelf = shelves.get(path.slice(0, cut));
		const file = path.slice(cut);
		if (!shelf || !file) return [404, {}, "Nothing here"];
		const now = shelf.files.get(file);
		if (method === "GET") return now === undefined ? [404, {}, "Nothing here"] : [200, { "Content-Type": "text/calendar; charset=utf-8", ETag: etagOf(now) }, now];
		if (method !== "PUT" && method !== "DELETE") return [405, {}, "Not that way"];
		if (shelf.readOnly) return [403, {}, "This calendar is read only"];
		if (headers["if-none-match"] === "*" && now !== undefined) return [412, {}, "Exists already"];
		if (headers["if-match"] !== undefined && (now === undefined || headers["if-match"] !== etagOf(now))) return [412, {}, "Another version"];
		if (method === "DELETE") {
			if (now === undefined) return [404, {}, "Nothing here"];
			if (invites) schedule(now, undefined);
			shelf.files.delete(file);
			return [204, {}];
		}
		if (!/^BEGIN:VCALENDAR\r\n[\s\S]*BEGIN:VEVENT\r\n[\s\S]*END:VCALENDAR\r\n$/.test(body) || /^METHOD:/m.test(body)) return [400, {}, "Not a calendar entry"];
		const others = now !== undefined && /^ORGANIZER/m.test(now) && !addresses.includes(guestsOf(now).from);
		const kept = !invites ? body : others ? reply(now, body) : schedule(now, body);
		if (kept === null) return [403, XML, '<?xml version="1.0"?><d:error xmlns:d="DAV:" xmlns:c="urn:ietf:params:xml:ns:caldav"><c:allowed-attendee-scheduling-object-change/></d:error>'];
		shelf.files.set(file, kept);
		// A service that changed what it was given says no version, so that the program reads it again.
		if (kept !== body) return [now === undefined ? 201 : 204, {}];
		return [now === undefined ? 201 : 204, { ETag: etagOf(body) }];
	}

	const server = http.createServer((request, reply) => {
		const pieces = [];
		request.on("data", (piece) => pieces.push(piece));
		request.on("end", () => {
			const path = new URL(request.url, "http://stand-in").pathname;
			const seen = { method: request.method, path, status: 0, signedIn: request.headers.authorization === login };
			requests.push(seen);
			if (drops > 0 && !dropAfter) {
				drops -= 1;
				return request.socket.destroy();
			}
			const [status, headers, text = ""] = nextStatus ? [nextStatus, {}, "As told"] : answer(request.method, path, request.headers, Buffer.concat(pieces).toString("utf8"));
			nextStatus = undefined;
			seen.status = status;
			if (drops > 0) {
				drops -= 1;
				return request.socket.destroy();
			}
			reply.writeHead(status, headers);
			reply.end(text);
		});
	});
	await new Promise((done, failed) => {
		server.on("error", failed);
		server.listen(port, "127.0.0.1", done);
	});
	const base = `http://127.0.0.1:${server.address().port}`;
	const shelfNamed = (name) => [...shelves.values()].find((shelf) => shelf.name === name);
	return {
		url: `${base}/`,
		get linkUrl() { return `${base}${linkPath}`; },
		newLink: () => { linkPath = freshPath(); },
		requests,
		mailed,
		reply: (name, address, answer) => {
			const { files } = shelfNamed(name);
			for (const [file, text] of files) files.set(file, unfold(text).split("\r\n").map((line) => (/^ATTENDEE[;:]/.test(line) && line.toLowerCase().endsWith(`mailto:${address}`) ? line.replace(/PARTSTAT=[A-Z-]+/, `PARTSTAT=${answer}`) : line)).join("\r\n"));
		},
		events: (name) => [...(shelfNamed(name)?.files.values() ?? [])],
		put: (name, file, ics) => shelfNamed(name).files.set(file, asCalendar(ics)),
		dropNext: (count = 1, when = "before") => {
			drops = count;
			dropAfter = when === "after";
		},
		answerNext: (status) => {
			nextStatus = status;
		},
		cutNext: (count = 1) => { cuts = count; },
		close: () => new Promise((done) => {
			server.close(done);
			server.closeAllConnections();
		}),
	};
}

/** A day as a person might have it, today and around it, in the computer's own time zone. `invited`: their address, for two invitations that wait for an answer. */
export function sampleCalendars(today = new Date(), invited = undefined) {
	const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
	const day = (offset) => {
		const d = new Date(today.getFullYear(), today.getMonth(), today.getDate() + offset, 12);
		return `${d.getFullYear()}${String(d.getMonth() + 1).padStart(2, "0")}${String(d.getDate()).padStart(2, "0")}`;
	};
	const event = (title, start, end, ...more) => [`BEGIN:VEVENT`, `UID:${randomUUID()}@example.com`, "DTSTAMP:20260101T000000Z", start.length === 8 ? `DTSTART;VALUE=DATE:${start}` : `DTSTART;TZID=${zone}:${start}`, end.length === 8 ? `DTEND;VALUE=DATE:${end}` : `DTEND;TZID=${zone}:${end}`, `SUMMARY:${title}`, ...more, "END:VEVENT"].join("\n");
	return [
		{
			name: "Work",
			events: [
				event("Team stand-up", `${day(-28)}T091500`, `${day(-28)}T093000`, "RRULE:FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR", "LOCATION:Room Linden"),
				event("Quarter figures with Priya", `${day(0)}T110000`, `${day(0)}T120000`, "LOCATION:Priya's office", "DESCRIPTION:Bring the printed table.\\nShe wants to see the travel costs first."),
				event("Call with Northwind Bakery", `${day(0)}T143000`, `${day(0)}T150000`, "DESCRIPTION:They ask about the new delivery days."),
				event("Workshop: spring catalogue", `${day(1)}T100000`, `${day(1)}T123000`, "LOCATION:Studio 2"),
				event("Interview: Sam Okafor", `${day(2)}T130000`, `${day(2)}T140000`, "ORGANIZER:mailto:dana@example.org", "ATTENDEE;CN=Sam Okafor:mailto:sam@example.org", "ATTENDEE;CN=Robin:mailto:robin@example.com"),
				...(invited ? [
					event("Choose the wood at the yard", `${day(1)}T113000`, `${day(1)}T123000`, "LOCATION:Reiter timber yard\\, Gate 2", "DESCRIPTION:Oak and larch are both here until Friday.", "ORGANIZER;CN=Tom Reiter:mailto:tom.reiter@example.org", "ATTENDEE;CN=Tom Reiter;PARTSTAT=ACCEPTED:mailto:tom.reiter@example.org", `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${invited}`),
					event("Neighbours' winter dinner", `${day(12)}T190000`, `${day(12)}T220000`, "LOCATION:Mia's place", "ORGANIZER;CN=Mia Keller:mailto:mia.keller@example.org", `ATTENDEE;PARTSTAT=NEEDS-ACTION;RSVP=TRUE:mailto:${invited}`),
				] : []),
				event("Focus time", `${day(1)}T140000`, `${day(1)}T160000`, "TRANSP:TRANSPARENT"),
			],
		},
		{
			name: "Home",
			events: [
				event("Dentist", `${day(0)}T170000`, `${day(0)}T174500`, "LOCATION:12 Mill Lane"),
				event("Choir", `${day(-21)}T193000`, `${day(-21)}T210000`, "RRULE:FREQ=WEEKLY"),
				event("Grandma visits", day(4), day(7)),
				event("Bins out", `${day(-14)}T070000`, `${day(-14)}T071000`, "RRULE:FREQ=WEEKLY;INTERVAL=2"),
			],
		},
		{ name: "School holidays", readOnly: true, events: [event("School holidays", day(3), day(17), "TRANSP:TRANSPARENT")] },
	];
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const user = "robin@example.com";
	const password = "stand-in-password";
	const standIn = await startCalendarStandIn({ user, password, calendars: sampleCalendars(), port: Number(process.argv[2] ?? 0) });
	console.log(`Calendar account\n  server    ${standIn.url}\n  name      ${user}\n  password  ${password}\nPrivate link\n  ${standIn.linkUrl}\nStop it with Ctrl+C.`);
}
