/**
 * What a connector is reached with (its key, the values it is started with, its sign-in) is for the connector alone. A service
 * that turns a call down sometimes repeats the key it was given, and a program its whole start line. What comes back from a
 * connector goes into the chat, the chat's file and to the AI, so those values are taken out of it first.
 *
 * Only values this app itself holds for a connector are looked for, never what merely looks like a key: a service may answer
 * with a key somebody asked it for.
 */
import { SECRET_MASK } from "./memory-learn-mask.js";
import { openedConnectorEntry } from "./stored-values.js";

type Entry = Record<string, unknown>;

/** Shorter ones are left: a password of a few letters is also a word or a number in any answer. */
const LEAST_CHARS = 8;
/** A key a service cut short still counts from this many of its first characters on, and from half of it. */
const LEAST_PIECE = 16;
/** An old value stays known: a room that is open goes on with the settings it started with. */
const KEPT_PER_CONNECTOR = 40;

interface Known {
	/** The entry the settings' values were read from. */
	entry: string;
	settings: Set<string>;
	signIns: Set<string>;
	/** Reads the settings once more: a value of them didn't open, as while the computer's key store is locked. */
	again?: () => void;
}

const known = new Map<string, Known>();

const isRecord = (value: unknown): value is Entry => typeof value === "object" && value !== null && !Array.isArray(value);
const wordsOf = (name: string): string[] => name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
const SECRET_WORD = /(?:key|token|secret|password|passwd|passphrase|pwd|credentials?|cookie|bearer|signature|jwt)$|^(?:auth|authorization|pass|pat|sig)$/;
/** What such a name ends with when it names something beside the secret: where it lies, what kind it is, whose it is. */
const BESIDE_WORD = /^(?:id|ids|name|type|mode|url|uri|endpoint|host|file|path|dir|user|username|email|scopes?|region|version|expiry|ttl|limit)$/;
/** AUTH_PROVIDER, API_KEY_HEADER or --key-column mostly name something beside the secret too, but some hold it: there only what looks like a key is one. */
const MOSTLY_BESIDE_WORD = /^(?:provider|domain|realm|issuer|audience|header|column|field|method|strategy|flow|prefix|format|algorithm|alg)$/;
/** "X-API-Key-App" is as often the key for the app as AUTH_SERVICE is the service's name: there everything is a secret but what is known to be none. */
const HOLDER_WORD = /^(?:service|server|backend|store|vault|app)$/;
const KNOWN_HOLDER = /^(?:(?:oauth2?|openid|keycloak|authentik|authelia|firebase|supabase|cognito|postgres(?:ql)?|database|memcached|filesystem|localhost|in-?memory|header|kubernetes|hashicorp|bitwarden|onepassword|1password|keychain|osxkeychain|keyring|wincred|libsecret|secret-?service|secrets?-?manager|key-?vault|credential-?manager|vault)|(?:[a-z\d-]+\.)+[a-z]{2,}(?::\d+)?)$/i;
const OPEN_WORD = /^(?:public|publishable|idempotency)$/;

/** Whether a header, a setting or an address's part says by its name that a secret stands in it. */
function namesSecret(name: string): boolean {
	const words = wordsOf(name);
	return words.some((word) => SECRET_WORD.test(word)) && !BESIDE_WORD.test(words.at(-1)!) && !words.some((word) => OPEN_WORD.test(word));
}

/** A long run of letters and digits mixed, as keys have one. A date, a version and a name in words have none. */
const holdsKeyRun = (value: string): boolean => (value.match(/[A-Za-z0-9]{16,}/g) ?? []).some((run) => /[A-Za-z]/.test(run) && /\d/.test(run));
const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
/** "hGbYtrEwQaZx": it changes between small letters, capitals and digits more often than "customerIdNumber" does. */
const scrambled = (value: string): boolean => (value.match(/[A-Za-z0-9]{8,}/g) ?? []).some((run) => (run.match(/[a-z](?=[A-Z0-9])|[A-Z](?=[0-9])|[0-9](?=[A-Za-z])/g) ?? []).length > run.length / 4);
/** What gives a key away where its name doesn't: a run as keys have one, an id, or the word before it in a header. */
const looksLikeKey = (value: string): boolean => holdsKeyRun(value) || scrambled(value) || UUID.test(value) || /^(?:bearer|basic|token|apikey|api-key)\s+\S/i.test(value);
const isPath = (value: string): boolean => /^(?:~|\.{0,2}\/|[A-Za-z]:\\)/.test(value) && !holdsKeyRun(value);

function decodedBase64(text: string): string {
	return /^[A-Za-z0-9+/]+={0,2}$/.test(text) ? Buffer.from(text, "base64").toString("utf-8") : "";
}

/** The secrets of one value, by what its name says of it; `add` takes each. */
function collect(name: string, value: string, add: (secret: string) => void): void {
	const said = value.trim();
	if (!said) return;
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(said)) return collectAddress(said, add);
	if (/^[{[]/.test(said)) {
		try {
			return collectIn(name, JSON.parse(said), add);
		} catch {
			// Not JSON: a value like any other.
		}
	}
	const last = wordsOf(name).at(-1) ?? "";
	const secret = namesSecret(name) && (looksLikeKey(said) || !(MOSTLY_BESIDE_WORD.test(last) || (HOLDER_WORD.test(last) && KNOWN_HOLDER.test(said))));
	if (!(secret ? !isPath(said) : holdsKeyRun(said) && !/\s/.test(said) && !BESIDE_WORD.test(last))) return;
	add(said);
	const [, scheme, rest] = /^([A-Za-z][\w-]*)\s+(\S+)$/.exec(said) ?? [];
	if (rest) {
		add(rest);
		if (/^basic$/i.test(scheme!)) {
			const both = decodedBase64(rest);
			add(both);
			add(both.slice(both.indexOf(":") + 1));
		}
	}
	if (/cookie$/i.test(name)) for (const part of said.split(/;\s*/)) add(part.slice(part.indexOf("=") + 1));
}

function collectIn(name: string, value: unknown, add: (secret: string) => void): void {
	if (typeof value === "string") collect(name, value, add);
	else if (Array.isArray(value)) for (const one of value) collectIn(name, one, add);
	else if (isRecord(value)) for (const [key, one] of Object.entries(value)) collectIn(key, one, add);
}

/** What stands behind these in an address says whose data it is, and stands in the links of ordinary answers. */
const OWNER_PART = /^(?:projects?|workspaces?|org|orgs|organi[sz]ations?|teams?|accounts?|tenants?|users?|sites?|companies|customers?|spaces?|databases?)$/i;

/** An address may carry a key as its password, as a part after the "?" or as a stretch of its path. */
function collectAddress(address: string, add: (secret: string) => void): void {
	let url: URL;
	try {
		url = new URL(address);
	} catch {
		return;
	}
	const plain = (text: string): string => {
		try {
			return decodeURIComponent(text);
		} catch {
			return text;
		}
	};
	// "postgres:postgres", as a database on this computer has it, is a word of every answer. A key given as both is still one.
	if (url.password && (url.password !== url.username || looksLikeKey(plain(url.password)))) add(plain(url.password));
	for (const [name, value] of url.searchParams) collect(name, value, add);
	const parts = url.pathname.split("/").map(plain);
	parts.forEach((part, at) => {
		if ((holdsKeyRun(part) || UUID.test(part)) && !OWNER_PART.test(parts[at - 1] ?? "")) add(part);
	});
}

/** A program's start line: "--api-key abc", "--token=abc", "API_KEY=abc", "Authorization: Bearer abc". */
function collectArguments(args: readonly string[], add: (secret: string) => void): void {
	// Named twice in "--header=Authorization: Bearer abc", so what stands behind a name is looked at once more.
	const named = (text: string): boolean => {
		const [, name, value] = /^-{0,2}([A-Za-z][\w.-]*)(?:=|:\s+)(.+)$/s.exec(text) ?? [];
		if (!name || !value) return false;
		collect(name, value, add);
		named(value);
		return true;
	};
	let flag = "";
	for (const arg of args) {
		if (!named(arg) && !arg.startsWith("-")) collect(flag, arg, add);
		flag = /^--?[A-Za-z][\w.-]*$/.test(arg) ? arg : "";
	}
}

/** The passwords programs come with. They keep nothing from anybody, and are words of ordinary answers. */
const USUAL_PASSWORD = /^(?:postgres|postgresql|password|changeme|minioadmin|administrator)$/i;

function keep(values: Set<string>, value: string): void {
	const secret = value.trim();
	if (secret.length < LEAST_CHARS || USUAL_PASSWORD.test(secret)) return;
	values.delete(secret);
	values.add(secret);
	if (values.size > KEPT_PER_CONNECTOR) values.delete(values.values().next().value!);
}

/** Notes what these connectors are reached with. `expand` puts in the environment's values where an entry names them, as the connection does. */
export function knowConnectorSecrets(servers: Record<string, Entry>, expand: (value: string) => string): void {
	for (const [server, stored] of Object.entries(servers)) {
		const print = JSON.stringify(stored);
		const before = known.get(server);
		if (!isRecord(stored) || before?.entry === print) continue;
		const values = before?.settings ?? new Set<string>();
		const now: Known = { entry: print, settings: values, signIns: before?.signIns ?? new Set() };
		known.set(server, now);
		let entry: Entry = stored;
		try {
			entry = openedConnectorEntry(server, stored);
		} catch {
			// It reaches no connector as it is, but may open by the time the connector is called.
			now.entry = "";
			now.again = () => knowConnectorSecrets({ [server]: stored }, expand);
		}
		const add = (secret: string) => keep(values, secret);
		if (typeof entry.bearerToken === "string") collect("token", expand(entry.bearerToken), add);
		if (typeof entry.bearerTokenEnv === "string") collect("token", process.env[entry.bearerTokenEnv] ?? "", add);
		for (const list of [entry.headers, entry.env]) if (isRecord(list)) for (const [name, value] of Object.entries(list)) if (typeof value === "string") collect(name, expand(value), add);
		if (isRecord(entry.oauth) && typeof entry.oauth.clientSecret === "string") collect("client_secret", expand(entry.oauth.clientSecret), add);
		if (typeof entry.url === "string") collectAddress(entry.url, add);
		if (Array.isArray(entry.args)) collectArguments(entry.args.filter((arg): arg is string => typeof arg === "string").map(expand), add);
	}
}

/** A connector's stored sign-in, as pi-mcp-adapter's mcp-auth.ts keeps it. */
interface SignIn {
	tokens?: { accessToken?: string; refreshToken?: string };
	clientInfo?: { clientSecret?: string };
	codeVerifier?: string;
}

/** Notes the sign-ins of now, and the settings that didn't open before: a service gives new ones while it is used, also in the middle of a call. */
export function knowConnectorSignIns(signInOf: (server: string) => SignIn | undefined): void {
	for (const { again } of [...known.values()]) again?.();
	for (const [server, { signIns }] of known) {
		let signIn: SignIn | undefined;
		try {
			signIn = signInOf(server);
		} catch {
			continue;
		}
		for (const value of [signIn?.tokens?.accessToken, signIn?.tokens?.refreshToken, signIn?.clientInfo?.clientSecret, signIn?.codeVerifier]) if (typeof value === "string") keep(signIns, value);
	}
}

/** What a service writes for a letter in JSON, in an address or in a page: some write "\/" for "/", or "\u002B" for "+", where others leave the letter. */
const WRITTEN = /\\(?:u([0-9a-f]{4})|x([0-9a-f]{2})|(["'\\/bfnrt]))|%[0-7][0-9a-f]|%[c-f][0-9a-f](?:%[89ab][0-9a-f]){1,3}|&(?:#x([0-9a-f]{1,6})|#(\d{1,7})|(amp|lt|gt|quot|apos|sol|plus|equals));/gi;
const SHORT_FOR: Record<string, string> = { b: "\b", f: "\f", n: "\n", r: "\r", t: "\t", amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", sol: "/", plus: "+", equals: "=" };
/** JSON inside JSON, an address inside a page: so many times one is looked for in another. */
const MOST_LAYERS = 8;

/** Where a reading replaced letters: from `at` on, `length` letters of the reading stand for `wrote` letters at `from`. */
interface Replaced {
	at: number;
	length: number;
	from: number;
	wrote: number;
}

/** The text with each such spelling read once, and where. */
function readOnce(text: string): { text: string; replaced: Replaced[] } {
	const replaced: Replaced[] = [];
	let shorter = 0;
	const read = text.replace(WRITTEN, (written: string, unicode?: string, byte?: string, escaped?: string, hex?: string, decimal?: string, named?: string, from = 0) => {
		let letter = written;
		if (written.startsWith("%")) {
			try {
				letter = decodeURIComponent(written);
			} catch {
				return written;
			}
		} else if (escaped ?? named) letter = SHORT_FOR[(escaped ?? named)!.toLowerCase()] ?? (escaped ?? named)!;
		else if (unicode ?? byte) letter = String.fromCharCode(Number.parseInt((unicode ?? byte)!, 16));
		else {
			const code = hex ? Number.parseInt(hex, 16) : Number(decimal);
			if (code > 0x10ffff) return written;
			letter = String.fromCodePoint(code);
		}
		replaced.push({ at: from - shorter, length: letter.length, from, wrote: written.length });
		shorter += written.length - letter.length;
		return letter;
	});
	return { text: read, replaced };
}

/** The text read until nothing in it is a spelling any more, with each reading's places. The same letters come out the same, however they were written. */
function readWhole(text: string): { text: string; layers: Replaced[][] } {
	const layers: Replaced[][] = [];
	while (layers.length < MOST_LAYERS) {
		const once = readOnce(text);
		if (once.replaced.length === 0) break;
		layers.push(once.replaced);
		text = once.text;
	}
	return { text, layers };
}

/** Where the letter at `place` of a reading stands in the text that was read: its start, or, as `end`, what follows it. */
function writtenAt(replaced: readonly Replaced[], place: number, end: boolean): number {
	let [low, high] = [0, replaced.length];
	while (low < high) {
		const middle = (low + high) >> 1;
		if (replaced[middle]!.at <= place) low = middle + 1;
		else high = middle;
	}
	const last = replaced[low - 1];
	if (!last) return end ? place + 1 : place;
	if (place < last.at + last.length) return end ? last.from + last.wrote : last.from;
	return last.from + last.wrote + (place - last.at - last.length) + (end ? 1 : 0);
}

interface Forms {
	/** As it is written. */
	written: string[];
	/** The same, read as a whole answer is. */
	read: string[];
}

/** A secret as it may stand in an answer: as it is, with "+" for a space as a form sends it, and in Base64, whose letters depend on what stands before it. */
function formsOf(secret: string): Forms {
	const forms = [secret, secret.replace(/ /g, "+")];
	for (const before of [0, 1, 2]) {
		const bytes = Buffer.concat([Buffer.alloc(before), Buffer.from(secret, "utf-8")]);
		// The first and the last letters also hold bits of the neighbours.
		const inner = bytes.toString("base64").replace(/=+$/, "").slice(before === 0 ? 0 : before + 1, bytes.length % 3 === 0 ? undefined : -1);
		forms.push(inner, inner.replace(/\+/g, "-").replace(/\//g, "_"));
	}
	return { written: [...new Set(forms)], read: [...new Set(forms.map((form) => readWhole(form).text))].filter((form) => form.length >= LEAST_CHARS) };
}

const formsKnown = new Map<string, Forms>();

function allForms(): Forms {
	const secrets = new Set([...known.values()].flatMap(({ settings, signIns }) => [...settings, ...signIns]));
	for (const secret of formsKnown.keys()) if (!secrets.has(secret)) formsKnown.delete(secret);
	for (const secret of secrets) if (!formsKnown.has(secret)) formsKnown.set(secret, formsOf(secret));
	const all = [...formsKnown.values()];
	return { written: all.flatMap((one) => one.written), read: all.flatMap((one) => one.read) };
}

function placesOf(text: string, forms: readonly string[]): Array<[number, number]> {
	const found: Array<[number, number]> = [];
	for (const form of forms) {
		const piece = form.slice(0, Math.max(LEAST_PIECE, Math.ceil(form.length / 2)));
		for (let at = text.indexOf(piece); at >= 0; at = text.indexOf(piece, at + 1)) {
			let length = piece.length;
			while (length < form.length && text[at + length] === form[length]) length++;
			found.push([at, at + length]);
		}
	}
	return found;
}

function cleanText(text: string, forms: Forms): string {
	const found = placesOf(text, forms.written);
	const { text: read, layers } = readWhole(text);
	if (layers.length > 0) for (const [from, to] of placesOf(read, forms.read)) {
		let [first, last] = [from, to - 1];
		let after = to;
		for (const replaced of [...layers].reverse()) {
			first = writtenAt(replaced, first, false);
			after = writtenAt(replaced, last, true);
			last = after - 1;
		}
		found.push([first, after]);
	}
	if (found.length === 0) return text;
	let out = "";
	let done = 0;
	let end = -1;
	for (const [from, to] of found.sort((a, b) => a[0] - b[0])) {
		if (from > end) out += text.slice(done, from) + SECRET_MASK;
		end = Math.max(end, to);
		done = end;
	}
	return out + text.slice(done);
}

/** The value with every secret of a connector taken out, wherever it stands in it; the very same value when it holds none. */
export function withoutConnectorSecrets<T>(value: T): T {
	const forms = allForms();
	if (forms.written.length === 0) return value;
	const seen = new Map<object, unknown>();
	const clean = (one: unknown): unknown => {
		if (typeof one === "string") return cleanText(one, forms);
		if (typeof one !== "object" || one === null) return one;
		if (seen.has(one)) return seen.get(one);
		seen.set(one, one);
		if (Array.isArray(one)) {
			const items = one.map(clean);
			return items.some((item, at) => item !== one[at]) ? items : one;
		}
		const kind = Object.getPrototypeOf(one);
		if (kind !== Object.prototype && kind !== null) return one;
		const entries = Object.entries(one).map(([name, part]) => [cleanText(name, forms), clean(part)] as const);
		const now = Object.fromEntries(entries);
		return Object.entries(one).some(([name, part], at) => entries[at]![0] !== name || entries[at]![1] !== part) ? now : one;
	};
	return clean(value) as T;
}
