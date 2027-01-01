// An address book service of our own to try find_person with, in plain Node and with nothing of the program's code: a
// CardDAV server with a name and password.
//
//   startAddressBookStandIn({ user, password, contacts: [vCard text], home?, wholeOnly?, slow? })
//     -> { url, requests, put(at, vCard), close() }
//
//   home       where the server says the address book is, in place of its own path
//   wholeOnly  refuses to leave out parts of a contact, as some servers do
//   slow       milliseconds before each batch of contacts
//   requests   every request so far: { method, path, status, signedIn, cards }; cards: how many contacts it asked for
import { createHash } from "node:crypto";
import http from "node:http";

const escapeXml = (text) => text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll('"', "&quot;");
const lineEnds = (text) => `${text.trim().split(/\r?\n/).join("\r\n")}\r\n`;
const etagOf = (text) => `"${createHash("sha256").update(text).digest("hex").slice(0, 16)}"`;

export async function startAddressBookStandIn({ user, password, contacts, home = "/dav/books/anna/", wholeOnly = false, slow = 0 }) {
	const login = `Basic ${Buffer.from(`${user}:${password}`).toString("base64")}`;
	const BOOK = "/dav/books/anna/default/";
	const files = new Map(contacts.map((text, at) => [`${BOOK}${at + 1}%20c.vcf`, lineEnds(text)]));
	const requests = [];
	const XML = { "Content-Type": "application/xml; charset=utf-8" };
	const response = (href, props) => `<D:response><D:href>${escapeXml(href)}</D:href><D:propstat><D:prop>${props}</D:prop><D:status>HTTP/1.1 200 OK</D:status></D:propstat></D:response>`;
	const multistatus = (rows) => [207, XML, `<?xml version="1.0" encoding="utf-8"?>\n<D:multistatus xmlns:D="DAV:" xmlns="urn:ietf:params:xml:ns:carddav">${rows.join("")}</D:multistatus>`];
	const FOLDER = "<D:resourcetype><D:collection/></D:resourcetype>";
	const AS_BOOK = "<D:resourcetype><D:collection/><addressbook/></D:resourcetype><D:displayname>Contacts</D:displayname>";

	function answer(method, path, headers, body, seen) {
		if (path === "/.well-known/carddav") return [301, { Location: "/dav/" }, ""];
		if (headers.authorization !== login) return [401, { "WWW-Authenticate": 'Basic realm="Stand-in"' }, "Wrong name or password"];
		const deep = headers.depth === "1";
		if (method === "PROPFIND") {
			if (path === "/dav/") return multistatus([response(path, `${FOLDER}<D:current-user-principal><D:href>/dav/principals/anna/</D:href></D:current-user-principal>`)]);
			if (path === "/dav/principals/anna/") return multistatus([response(path, `<D:resourcetype><D:principal/></D:resourcetype><addressbook-home-set><D:href>${escapeXml(home)}</D:href></addressbook-home-set>`)]);
			if (path === "/dav/books/anna/") return multistatus([response(path, FOLDER), ...(deep ? [response(BOOK, AS_BOOK)] : [])]);
			if (path === BOOK) return multistatus([response(BOOK, AS_BOOK), ...(deep ? [...files].map(([href, text]) => response(href, `<D:resourcetype/><D:getetag>${escapeXml(etagOf(text))}</D:getetag>`)) : [])]);
			return [404, {}, "Nothing here"];
		}
		if (method === "REPORT" && path === BOOK) {
			if (headers.depth !== "0" || !/addressbook-multiget/.test(body)) return [400, {}, "Not that way"];
			const wanted = [...body.matchAll(/<d:href>([^<]*)<\/d:href>/g)].map((match) => match[1]);
			seen.cards = wanted.length;
			const names = [...body.matchAll(/prop name="([^"]+)"/g)].map((match) => match[1]);
			if (names.length && wholeOnly) return [403, {}, "Only whole contacts"];
			const part = (text) => (names.length ? `${text.replace(/\r\n[ \t]/g, "").split("\r\n").filter((line) => /^(BEGIN|END):/.test(line) || names.includes(/^(?:[\w-]+\.)?([\w-]+)/.exec(line)?.[1].toUpperCase())).join("\r\n")}\r\n` : text);
			return multistatus(wanted.map((href) => (files.has(href) ? response(href, `<D:getetag>${escapeXml(etagOf(files.get(href)))}</D:getetag><address-data>${escapeXml(part(files.get(href)))}</address-data>`) : `<D:response><D:href>${escapeXml(href)}</D:href><D:status>HTTP/1.1 404 Not Found</D:status></D:response>`)));
		}
		return [405, {}, "Not that way"];
	}

	const server = http.createServer((request, reply) => {
		const pieces = [];
		request.on("data", (piece) => pieces.push(piece));
		request.on("end", async () => {
			const path = new URL(request.url, "http://stand-in").pathname;
			const seen = { method: request.method, path, status: 0, signedIn: request.headers.authorization === login };
			requests.push(seen);
			const [status, headers, text] = answer(request.method, path, request.headers, Buffer.concat(pieces).toString("utf8"), seen);
			seen.status = status;
			if (slow && seen.cards) await new Promise((done) => setTimeout(done, slow));
			reply.writeHead(status, headers);
			reply.end(text);
		});
	});
	await new Promise((done) => server.listen(0, "127.0.0.1", done));
	return {
		url: `http://127.0.0.1:${server.address().port}/`,
		requests,
		put: (at, text) => files.set([...files.keys()][at], lineEnds(text)),
		close: () => new Promise((done) => { server.close(done); server.closeAllConnections(); }),
	};
}
