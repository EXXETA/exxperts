import { fork } from "node:child_process";
import { randomUUID } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { fileURLToPath } from "node:url";

import { publicAddressOf } from "../../../../pi-package/extensions/fetch_url/index.js";

/**
 * The room browser's only way out. Chromium dials nothing by itself: every
 * connection, a page's own requests, its frames, its web sockets, goes through
 * this proxy on the loopback, which looks the name up once, refuses an address
 * on this computer or the person's own network, and connects to the very
 * addresses it checked. A page can therefore never reach the app's own server, a
 * router or a cloud's metadata address, whatever its script or a redirect says.
 *
 * The connections are held by a process of their own (guard-process.mjs). On a
 * Mac with a content filter, as many companies have, closing one waits for the
 * filter for up to a second, and a page closes dozens: in the app's own process
 * every room and every picture stood still for each. What may be reached is
 * still decided here, for each connection anew. The process only dials the
 * addresses it is given, and none when it gets no answer.
 */
export interface GuardProxy {
	readonly address: string;
	/** Settles once the guard is gone, by `close` or by itself. A browser behind it reaches nothing from then on. */
	readonly ended: Promise<void>;
	/**
	 * Whether a browser keeps to this guard: `open` opens each address it is given in it. A made-up name has to arrive
	 * here, and so has a place on this computer, which has to hear nothing: a company's rules can send single addresses
	 * around the guard. A rule for one address in the company's own network would not show.
	 */
	keptBy(open: (address: string) => Promise<unknown>): Promise<boolean>;
	close(): void;
}

const START_LIMIT_MS = 20_000;
/** What Node needs to run and to dial. Keys and other settings of the app stay out of a process that websites talk to. */
const PASSED_ON = new Set(["systemroot", "windir", "home", "userprofile", "path", "temp", "tmp", "tmpdir", "node_options"]);

type Address = { address: string; family: number };
/** Where a connection to this name and port may go, and where else if that doesn't answer; it throws where none may. */
export type AddressFor = (host: string, port: number) => Promise<Address & { others?: Address[] }>;

export async function startGuardProxy(addressFor: AddressFor = publicAddressOf): Promise<GuardProxy> {
	const child = fork(fileURLToPath(new URL("./guard-process.mjs", import.meta.url)), [], {
		env: Object.fromEntries(Object.entries(process.env).filter(([name]) => PASSED_ON.has(name.toLowerCase()))),
		execArgv: [],
		stdio: ["ignore", "ignore", "inherit", "ipc"],
	});
	// Heard from the first moment on: an error nobody hears ends the server.
	const ended = new Promise<void>((resolve) => child.once("exit", () => resolve()).once("error", () => resolve()));
	const signs = new Set<string>(), asked = new Set<string>();
	let around = false;
	const here = http.createServer((_request, answer) => {
		around = true;
		answer.end();
	});
	await new Promise<void>((resolve, reject) => here.once("error", reject).listen(0, "127.0.0.1", resolve));
	here.unref();
	const inside = `127.0.0.1:${(here.address() as AddressInfo).port}`;
	const close = (): void => void child.kill("SIGKILL");
	void ended.then(() => here.close());
	const port = await new Promise<number>((resolve, reject) => {
		const late = setTimeout(() => reject(new Error("the browser's guard did not start in time")), START_LIMIT_MS);
		void ended.then(() => reject(new Error("the browser's guard ended as it started")));
		child.on("message", (message: { listens?: number; id?: number; host?: string; port?: number }) => {
			if (message.listens) {
				clearTimeout(late);
				return resolve(message.listens);
			}
			// One that is gone meanwhile needs no answer.
			const answer = (addresses: Address[]) => child.connected && child.send({ id: message.id, addresses }, () => {});
			const place = `${message.host}:${message.port}`;
			if (place === inside || signs.has(place)) {
				asked.add(place);
				return answer([]);
			}
			addressFor(String(message.host), Number(message.port)).then(({ address, family, others = [] }) => answer([{ address, family }, ...others]), () => answer([]));
		});
		void ended.then(() => clearTimeout(late));
	}).catch((error: unknown) => {
		close();
		throw error;
	});
	// It alone never keeps the app running. When the app ends, however it does, the guard ends with it.
	child.unref();
	child.channel?.unref();
	const keptBy = async (open: (address: string) => Promise<unknown>): Promise<boolean> => {
		const sign = `${randomUUID()}.invalid:80`;
		signs.add(sign);
		// A computer that wakes, or changes its network, breaks off what a browser is opening.
		for (let tries = 0; tries < 3 && !around; tries++) {
			await open(`http://${sign}/`);
			await open(`http://${inside}/`);
			if (asked.has(sign) && asked.has(inside)) break;
		}
		const kept = asked.delete(sign) && asked.delete(inside) && !around;
		signs.delete(sign);
		return kept;
	};
	return { address: `http://127.0.0.1:${port}`, ended, keptBy, close };
}
