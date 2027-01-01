// The room browser's guard: the process that holds its connections (guard-proxy.ts says why it is one of its own).
//
// Plain .mjs without a package of its own, so fork() with a bare node works the same under tsx and in the shipped app. It
// decides nothing: for each connection it asks the app for the addresses, and dials one of those or nothing.
import http from "node:http";
import net from "node:net";

const CONNECT_TIMEOUT_MS = 20_000;
/** A site often has an address of the newer kind that a company's network or a VPN lets nowhere: then its other one is next, as in any browser. */
const NEXT_ADDRESS_AFTER_MS = 500;

let asked = 0;
/** The questions the app hasn't answered yet. */
const waiting = new Map();
process.on("message", ({ id, addresses = [] }) => {
	waiting.get(id)?.(addresses);
	waiting.delete(id);
});
// The app is gone, and nobody says any more what may be reached.
process.on("disconnect", () => process.exit(0));
// Ctrl+C and the end of a service reach every process at once: the app still writes down sign-ins then, and its browser needs the guard as long.
for (const signal of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(signal, () => {});

const addressesOf = (host, port) => new Promise((resolve, reject) => {
	const id = ++asked;
	// Only an address is dialled: a name would be looked up a second time.
	waiting.set(id, (found) => (found.length > 0 && found.every(({ address }) => net.isIP(address)) ? resolve(found) : reject(new Error("not to be reached"))));
	process.send({ id, host, port });
});

async function dial(hostname, port) {
	const addresses = await addressesOf(hostname, port);
	return new Promise((resolve, reject) => {
		// Without it a small request in two parts, as each with a body is, waits some 40 ms for the site's receipt of the first.
		// The name is never looked up: whatever Node asks, the answer is what the app gave.
		const socket = net.connect({ host: "checked.invalid", port, noDelay: true, autoSelectFamily: true, autoSelectFamilyAttemptTimeout: NEXT_ADDRESS_AFTER_MS, lookup: (_name, _options, answer) => answer(null, addresses) });
		const timer = setTimeout(() => socket.destroy(new Error("the site didn't answer in time")), CONNECT_TIMEOUT_MS);
		socket.once("connect", () => {
			clearTimeout(timer);
			resolve(socket);
		});
		socket.once("error", (error) => {
			clearTimeout(timer);
			reject(error);
		});
	});
}

const server = http.createServer((req, res) => {
	let url;
	try {
		url = new URL(req.url ?? "");
	} catch {
		res.writeHead(400).end();
		return;
	}
	if (url.protocol !== "http:") {
		res.writeHead(400).end();
		return;
	}
	void dial(url.hostname, Number(url.port) || 80).then((socket) => {
		const { "proxy-connection": _hop, "proxy-authorization": _auth, ...headers } = req.headers;
		const onward = http.request({ createConnection: () => socket, method: req.method, path: `${url.pathname}${url.search}`, headers }, (answer) => {
			res.writeHead(answer.statusCode ?? 502, answer.statusMessage, answer.headers);
			answer.pipe(res);
		});
		onward.on("error", () => (res.headersSent ? res.destroy() : res.writeHead(502).end()));
		res.on("close", () => onward.destroy());
		req.pipe(onward);
	}, () => {
		if (!res.headersSent) res.writeHead(502).end();
	});
});
const tunnel = (req, client, head) => {
	client.on("error", () => client.destroy());
	const match = /^(.+):(\d+)$/.exec(req.url ?? "");
	if (!match) return void client.end("HTTP/1.1 400 Bad Request\r\n\r\n");
	void dial(match[1], Number(match[2])).then((socket) => {
		socket.on("error", () => client.destroy());
		client.on("close", () => socket.destroy());
		client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
		if (head.length > 0) socket.write(head);
		socket.pipe(client);
		client.pipe(socket);
	}, () => client.end("HTTP/1.1 502 Bad Gateway\r\n\r\n"));
};
server.on("connect", tunnel);
server.listen(0, "127.0.0.1", () => process.send({ listens: server.address().port }));
