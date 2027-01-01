// A change to the calendar whose connection breaks, and that arrives only after the program looked and sent it once
// more: the server then turns the second one down, and it is still our own change that is there. Nobody else's is ever
// taken for ours.
import assert from "node:assert/strict";

const { CalDavAccount, CalendarTrouble } = await import("../src/everyday-apps/calendar-dav.mjs" as string);
const text = (created: string) => `BEGIN:VCALENDAR\r\nBEGIN:VEVENT\r\nUID:one\r\nCREATED:${created}\r\nDTSTART:20270105T090000Z\r\nEND:VEVENT\r\nEND:VCALENDAR\r\n`;
const ours = text("20261226T100000Z"), theirs = text("20261226T100500Z");

/** Writes with a server that breaks off the first try, shows `looks` one after the other, and answers `status` to the second. */
async function write(what: string | undefined, looks: Array<string | undefined>, status: number, etag?: string): Promise<string> {
	const account = new CalDavAccount({ server: "http://127.0.0.1:1/", user: "anna", password: "x", may: "write" });
	let tries = 0;
	account.request = async () => {
		if (++tries === 1) throw new CalendarTrouble("unreachable", "The calendar can't be reached (ECONNRESET).");
		return { status, text: "" };
	};
	account.entry = async () => {
		const now = looks.shift();
		return now === undefined ? undefined : { text: now, etag };
	};
	const url = new URL("http://127.0.0.1:1/work/");
	return account.write({ href: new URL("one.ics", url), calendar: { name: "Work", url }, etag }, what, AbortSignal.timeout(5000)).then(() => "done", (error: Error) => error.message);
}

assert.equal(await write(ours, [undefined], 201), "done");
assert.equal(await write(ours, [undefined, ours], 412), "done");
assert.match(await write(ours, [undefined, theirs], 412), /changed somewhere else/);
assert.equal(await write(undefined, [ours, undefined], 404, '"1"'), "done");
assert.match(await write(undefined, [ours, theirs], 412, '"1"'), /changed somewhere else/);
console.log("PASS a change that arrives late is known as our own");
