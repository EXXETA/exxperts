/**
 * What a company's network asks of every program on its computers: to go out through its proxy, and to trust the
 * certificate it signs traffic with. Browsers take both from the system. Node takes neither by itself, so behind such a
 * network no AI answered and the error said only that the connection failed.
 *
 * Loaded by index.ts before anything calls out. The room's web reader connects by itself (it must know the address it
 * reaches), and rooms' commands have a proxy of their own; neither is changed here.
 */
import { execFile } from "node:child_process";
import * as tls from "node:tls";
import { Agent, Dispatcher, EnvHttpProxyAgent, setGlobalDispatcher } from "undici";

export interface CompanyProxy { http?: string; https?: string; except: string[] }

/** What stands on this computer or in the same house or office is reached straight: an AI that runs here or on the machine next door, and exxperts itself. */
const NEAR = /^(?:localhost|[^.:]+|.+\.(?:local|localhost|home\.arpa)|127\..+|10\..+|192\.168\..+|169\.254\..+|172\.(?:1[6-9]|2\d|3[01])\..+|\[?(?:::1|f[cde][0-9a-f]{2}:.*)\]?)$/i;
export const isNear = (host: string): boolean => NEAR.test(host);

const withScheme = (address: string): string => (/^[a-z][a-z0-9+.-]*:\/\//i.test(address) ? address : `http://${address}`);
const usable = (address: string | undefined): string | undefined => {
	const whole = address?.trim() ? withScheme(address.trim()) : undefined;
	// A SOCKS proxy or a mistyped one would fail every call, where without it some still go out.
	return whole && URL.canParse(whole) && /^https?:$/.test(new URL(whole).protocol) ? whole : undefined;
};
const together = (http: string | undefined, https: string | undefined, except: string[]): CompanyProxy | null =>
	(http || https ? { ...(http ? { http } : {}), ...(https ? { https } : {}), except } : null);

/** The proxy someone set by hand, as every command-line tool reads it. */
export function proxyFromEnv(env: NodeJS.ProcessEnv): CompanyProxy | null {
	const all = env.all_proxy ?? env.ALL_PROXY;
	return together(usable(env.http_proxy ?? env.HTTP_PROXY ?? all), usable(env.https_proxy ?? env.HTTPS_PROXY ?? all), (env.no_proxy ?? env.NO_PROXY ?? "").split(/[\s,]+/).filter(Boolean));
}

/** The proxy in a Mac's network settings, from `scutil --proxy`. */
export function proxyFromScutil(said: string): CompanyProxy | null {
	const value = (name: string) => new RegExp(`^\\s*${name} : (.+)$`, "m").exec(said)?.[1]?.trim();
	const one = (kind: string) => (value(`${kind}Enable`) === "1" && value(`${kind}Proxy`) ? usable(`${value(`${kind}Proxy`)}:${value(`${kind}Port`) ?? "80"}`) : undefined);
	const except = /ExceptionsList : <array> \{([^}]*)\}/.exec(said)?.[1]?.split("\n").flatMap((line) => /^\s*\d+ : (.+)$/.exec(line)?.[1]?.trim() ?? []) ?? [];
	return together(one("HTTP"), one("HTTPS"), except);
}

/** The proxy in Windows' settings, from `reg query` on its Internet Settings. */
export function proxyFromRegistry(said: string): CompanyProxy | null {
	const value = (name: string) => new RegExp(`^\\s*${name}\\s+REG_\\w+\\s+(.+)$`, "m").exec(said)?.[1]?.trim();
	const server = value("ProxyServer");
	if (!server || Number(value("ProxyEnable") ?? 0) !== 1) return null;
	const each = new Map(server.split(";").flatMap((part) => (part.includes("=") ? [[part.slice(0, part.indexOf("=")).trim().toLowerCase(), part.slice(part.indexOf("=") + 1)] as const] : [])));
	const [http, https] = each.size > 0 ? [each.get("http"), each.get("https")] : [server, server];
	return together(usable(http), usable(https), (value("ProxyOverride") ?? "").split(";").map((name) => name.trim()).filter((name) => name && name !== "<local>"));
}

/** `*.local` and `.local` are the same to people; the agent knows the second. */
const exceptions = (proxy: CompanyProxy): string => proxy.except.map((name) => name.replace(/^\*\./, ".")).join(",");

/** How long the other side may send nothing before a call ends: as Node has it, five minutes. */
const SILENCE_MS = Number(process.env.EXXPERTS_TEST_SILENCE_MS) || 300_000;
/** An AI on this computer says nothing while it reads a long chat, and on a slow one that takes longer. Cut off, it had read in vain. */
const SILENCE_HERE_MS = 3 * SILENCE_MS;
const patience = (ms: number) => ({ headersTimeout: ms, bodyTimeout: ms });
const HERE = /^(?:(?:.+\.)?localhost|127\..+|\[?::1\]?)$/i;

class Network extends Dispatcher {
	private readonly here = new Agent(patience(SILENCE_HERE_MS));
	private readonly straight = new Agent(patience(SILENCE_MS));
	private readonly out: Dispatcher;
	constructor(proxy: CompanyProxy | null) {
		super();
		this.out = proxy ? new EnvHttpProxyAgent({ httpProxy: proxy.http ?? "", httpsProxy: proxy.https ?? "", noProxy: exceptions(proxy), ...patience(SILENCE_MS) }) : this.straight;
	}
	dispatch(options: Dispatcher.DispatchOptions, handler: Dispatcher.DispatchHandler): boolean {
		const { hostname } = new URL(String(options.origin));
		return (HERE.test(hostname) ? this.here : isNear(hostname) ? this.straight : this.out).dispatch(options as Dispatcher.DispatchOptions & { origin: string }, handler);
	}
}

export function goThrough(proxy: CompanyProxy | null): void {
	setGlobalDispatcher(new Network(proxy));
}

/** Trusts what the computer trusts, beside Node's own list: a company's certificate stands only there. */
function trustSystemCertificates(): void {
	// Node 22.19 and 24.5 brought both; an older one goes on with its own list, and NODE_EXTRA_CA_CERTS.
	const { getCACertificates, setDefaultCACertificates } = tls as typeof tls & { getCACertificates?: (kind: "default" | "system") => string[]; setDefaultCACertificates?: (list: string[]) => void };
	if (!getCACertificates || !setDefaultCACertificates) return;
	try {
		const system = getCACertificates("system");
		if (system.length > 0) setDefaultCACertificates([...new Set([...getCACertificates("default"), ...system])]);
	} catch (error) {
		console.warn(`[network] the computer's own certificates could not be read (${error instanceof Error ? error.message : String(error)})`);
	}
}

const answerOf = (command: string, args: string[]): Promise<string> => new Promise((resolve) => execFile(command, args, { timeout: 5_000, windowsHide: true }, (error, out) => resolve(error ? "" : String(out))));

async function proxyOfTheSystem(): Promise<CompanyProxy | null> {
	if (process.platform === "darwin") return proxyFromScutil(await answerOf("/usr/sbin/scutil", ["--proxy"]));
	if (process.platform === "win32") return proxyFromRegistry(await answerOf("reg", ["query", "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Internet Settings"]));
	return null;
}

/** Sets both up for every call the server makes from here on. One set by hand wins over the system's. */
export async function joinCompanyNetwork(): Promise<void> {
	trustSystemCertificates();
	const set = proxyFromEnv(process.env);
	goThrough(set ?? await proxyOfTheSystem());
}
