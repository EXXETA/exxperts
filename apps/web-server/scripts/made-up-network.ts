import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

/** What a practice server heard: `POST intranet/news`, a live line as `LINE intranet/line`. */
export type Page = (asked: { method: string; path: string; cookies: string; body: string }) => { status?: number; headers?: Record<string, string | string[] | undefined>; body?: string } | string | undefined;

/** The made-up network (made-up-network-preload.mjs) with one practice server behind all of its addresses. */
export async function startMadeUpNetwork(names: Record<string, string[]>, pages: Record<string, Page>, ports: readonly number[] = [80]) {
	const folder = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-made-up-network-"));
	const [file, dialled] = [path.join(folder, "map"), path.join(folder, "dialled.txt")];
	fs.writeFileSync(dialled, "");
	const heard: string[] = [];
	const hostOf = (req: http.IncomingMessage): string => String(req.headers.host ?? "").replace(/:80$/, "");
	const server = http.createServer((req, res) => {
		const parts: Buffer[] = [];
		req.on("data", (part) => parts.push(part));
		req.on("end", () => {
			const host = hostOf(req), at = req.url ?? "/";
			if (at !== "/favicon.ico") heard.push(`${req.method} ${host}${at}`);
			const page = pages[host]?.({ method: req.method ?? "GET", path: at, cookies: String(req.headers.cookie ?? ""), body: Buffer.concat(parts).toString("utf8") });
			const { status = page === undefined ? 404 : 200, headers = {}, body = "" } = typeof page === "string" ? { body: page } : page ?? {};
			res.writeHead(status, { "content-type": "text/html; charset=utf-8", ...headers });
			res.end(body);
		});
	});
	server.on("upgrade", (req, socket) => {
		heard.push(`LINE ${hostOf(req)}${req.url}`);
		socket.destroy();
	});
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	const { port } = server.address() as net.AddressInfo;
	const set = (next: Record<string, string[]>) => {
		names = { ...names, ...next };
		const addresses = [...new Set(Object.values(names).flat())];
		fs.writeFileSync(file, JSON.stringify({ names, dialled, places: Object.fromEntries(addresses.flatMap((address) => ports.map((each) => [`${address}:${each}`, port]))) }));
	};
	set({});
	const preload = `${pathToFileURL(path.join(import.meta.dirname, "made-up-network-preload.mjs")).href}?map=${encodeURIComponent(file)}`;
	return {
		heard, preload, set, port,
		/** What NODE_OPTIONS has to say for a process that lives in this network. */
		nodeOptions: `${process.env.NODE_OPTIONS ?? ""} --import ${preload}`.trim(),
		/** The addresses that were dialled since the last time this was asked. */
		dialled: (): string[] => {
			const lines = fs.readFileSync(dialled, "utf8").split("\n").filter(Boolean);
			fs.writeFileSync(dialled, "");
			return lines;
		},
		close: () => {
			server.closeAllConnections();
			server.close();
			fs.rmSync(folder, { recursive: true, force: true });
		},
	};
}
