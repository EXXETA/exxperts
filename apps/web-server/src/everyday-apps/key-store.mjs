// Keeps an app password in the computer's own key store: the Keychain on a Mac,
// the Secret Service on Linux (GNOME Keyring, KWallet), Windows' protection for
// the signed-in user. The settings then hold only a note of where it is.
//
// The secret goes to the key store's tool on standard input, never as an
// argument: any program on the computer can read another one's arguments. What a
// tool prints is never passed on, because it could quote what it was given.
//
// A key store that is locked or missing would open a window of the system's
// own. On a Mac that window even offers to reset the Keychain, and nobody who
// sees it knows that it is about Exxperts. So a Mac is first asked in a way that
// opens none, and what isn't open counts as no key store. Linux is asked first
// only where the caller says `quiet`: a keyring that stays closed after an
// automatic sign-in is ordinary there, and that window is how it is opened.
import { spawn } from "node:child_process";
import os from "node:os";
import path from "node:path";

export const SETTINGS_VARIABLE = "EXXPERTS_APP_SETTINGS";
const SERVICE = "Exxperts";
/** A locked key store asks the person in a window of its own, which nobody may be there to answer. */
const LIMIT_MS = 15_000;
const CLEAN_UP_MS = 5000;
const STATE_MS = 5000;
/** The Mac's tool reads lines of at most 4096 characters, and base64 adds a third. */
const MOST_BYTES = 2800;
const MOST_OUTPUT = 64_000;

const DAMAGED = "The settings of this app don't say where its sign-in is kept. Set the app up again.";
const ELSEWHERE = "The sign-in for this app was kept on another kind of computer. Set the app up again.";
const SILENT = "This computer's key store didn't answer. It may be locked or waiting for an answer in a window of its own.";
const LOCKED = "This computer's key store is locked, so the sign-in for this app can't be read. Unlock it, on a Mac in Keychain Access, then restart exxperts.";
const REFUSED = "This computer's key store didn't hand over the sign-in for this app. Unlock the key store, or set the app up again.";

/** Its text is a sentence for the person and never holds the secret or a tool's own words. */
export class KeyStoreError extends Error {
	name = "KeyStoreError";
	/** It is locked or silent now, so the same question can be answered later. */
	get canWait() {
		return this.message === LOCKED || this.message === SILENT;
	}
}

const encode = (secret) => Buffer.from(secret, "utf8").toString("base64url");
const decode = (text) => Buffer.from(text, "base64url").toString("utf8");
const isId = (id) => typeof id === "string" && /^[a-z0-9-]{1,80}$/.test(id);

/** The tools at work. One that waits for an answer in a window would go on doing so after the app. */
const atWork = new Set();
const SIGNALS = ["SIGINT", "SIGTERM", "SIGHUP"];
const endTools = () => {
	for (const child of atWork) child.kill("SIGKILL");
};
const endOnSignal = (signal) => {
	endTools();
	// Listening took the signal's own effect away; where nobody else handles it, it gets it back.
	if (process.listenerCount(signal) > 1) return;
	listen(false);
	process.kill(process.pid, signal);
};
let listening = false;
function listen(on) {
	if (on === listening) return;
	listening = on;
	const change = on ? "on" : "off";
	process[change]("exit", endTools);
	for (const signal of SIGNALS) process[change](signal, endOnSignal);
}
function working(child) {
	atWork.add(child);
	listen(true);
	const done = () => {
		atWork.delete(child);
		if (atWork.size === 0) listen(false);
	};
	child.once("exit", done);
	child.once("error", done);
}

/** Runs a tool and says how it ended: its exit code and output, or that it is missing or took too long. */
function runTool(file, args, { input, env, timeoutMs }) {
	return new Promise((resolve) => {
		const child = spawn(file, args, { env, stdio: ["pipe", "pipe", "ignore"], windowsHide: true });
		working(child);
		let out = "";
		// Waiting for the end instead of answering right here would wait for anything the tool left running, too.
		const timer = setTimeout(() => {
			child.kill("SIGKILL");
			child.stdin.destroy();
			child.stdout.destroy();
			child.unref();
			resolve({ late: true });
		}, timeoutMs);
		child.stdout.setEncoding("utf8");
		child.stdout.on("data", (chunk) => {
			if (out.length < MOST_OUTPUT) out += chunk;
		});
		child.on("error", () => {
			clearTimeout(timer);
			resolve({ missing: true });
		});
		child.on("close", (code) => {
			clearTimeout(timer);
			resolve({ code, out });
		});
		// A tool that ends without reading breaks this pipe; its exit code says enough.
		child.stdin.on("error", () => {});
		child.stdin.end(input ?? "");
	});
}

/** The variables a tool needs and no others: the app's hold settings and keys that are none of its business. */
function toolEnvironment(env, names, more = {}) {
	const given = Object.entries(env).filter(([name, value]) => value !== undefined && names.includes(name.toUpperCase()));
	return { ...Object.fromEntries(given), ...more };
}

/** The home of the account itself. HOME may be another folder, such as a moved data folder, and there the Mac finds no Keychain. */
function accountHome(env) {
	try {
		return os.userInfo().homedir || env.HOME;
	} catch {
		return env.HOME;
	}
}

/**
 * Says whether the default Keychain is open: "0 7" is no error, and open,
 * readable and writable. The Mac's own tool can't be asked that: on a locked
 * Keychain its question opens the window. The first call forbids windows to
 * this script as well.
 */
const KEYCHAIN_STATE = [
	"ObjC.import('Security')",
	"ObjC.bindFunction('SecKeychainSetUserInteractionAllowed', ['int', ['bool']])",
	"ObjC.bindFunction('SecKeychainGetStatus', ['int', ['void *', 'unsigned int *']])",
	"$.SecKeychainSetUserInteractionAllowed(false)",
	"var state = Ref()",
	"var code = $.SecKeychainGetStatus(null, state)",
	"code + ' ' + (code === 0 ? state[0] : 0)",
].join("; ");
const KEYCHAIN_OPEN = 1;

const mac = {
	name: "macos-keychain",
	/** Where the default Keychain is, and whether it is "open", "locked" or "none"; "unclear" where the Mac doesn't say. */
	state: async (env, run) => {
		const [file, args, options] = mac.call(["default-keychain"], env);
		const found = await run(file, args, { ...options, timeoutMs: STATE_MS });
		if (found.missing || found.late) return { is: "unclear" };
		const at = /^\s*"(.+)"\s*$/.exec(found.out ?? "")?.[1];
		if (found.code !== 0 || !at) return { is: "none" };
		const said = await run("/usr/bin/osascript", ["-l", "JavaScript", "-e", KEYCHAIN_STATE], { env: options.env, timeoutMs: STATE_MS });
		const [, code, bits] = /^(-?\d+) (\d+)$/.exec(cleaned(said.out)) ?? [];
		if (said.code !== 0 || code === undefined) return { is: "unclear", at };
		return { is: code !== "0" ? "none" : Number(bits) & KEYCHAIN_OPEN ? "open" : "locked", at };
	},
	call: (args, env, input) => ["/usr/bin/security", args, { input, env: toolEnvironment(env, ["HOME", "PATH", "USER", "LOGNAME"]) }],
	// -i takes whole commands from standard input. Both values are plain letters, digits, - and _, so nothing needs quoting.
	keep: (id, value, env) => mac.call(["-i"], env, `add-generic-password -U -s ${SERVICE} -a ${id} -w ${value}\n`),
	// Only in the Keychain that was asked about: another one may be locked.
	open: ({ id }, env, at) => mac.call(["find-generic-password", "-s", SERVICE, "-a", id, "-w", ...(at ? [at] : [])], env),
	forget: ({ id }, env, at) => mac.call(["delete-generic-password", "-s", SERVICE, "-a", id, ...(at ? [at] : [])], env),
	/** Its tool's own number for an entry that isn't there. */
	wasGone: async (_ref, { code }) => code === 44,
	ref: (id) => ({ in: "macos-keychain", id }),
};

const linux = {
	name: "secret-service",
	/** Reading this never opens the keyring's window, which looking up an entry does. */
	state: async (env, run) => {
		const [, , options] = linux.call([], env);
		const said = await run("dbus-send", ["--session", "--print-reply=literal", "--dest=org.freedesktop.secrets", "/org/freedesktop/secrets/aliases/default", "org.freedesktop.DBus.Properties.Get", "string:org.freedesktop.Secret.Collection", "string:Locked"], { env: options.env, timeoutMs: STATE_MS });
		const locked = said.code === 0 ? /\bboolean (true|false)\b/.exec(said.out ?? "")?.[1] : undefined;
		return { is: locked === "false" ? "open" : locked ? "locked" : "unclear" };
	},
	call: (args, env, input) => {
		// Programs the app starts don't get the address of the person's session, but it has a fixed place.
		const runtime = env.XDG_RUNTIME_DIR || `/run/user/${process.getuid?.() ?? 0}`;
		const session = { XDG_RUNTIME_DIR: runtime, DBUS_SESSION_BUS_ADDRESS: env.DBUS_SESSION_BUS_ADDRESS || `unix:path=${runtime}/bus` };
		return ["secret-tool", args, { input, env: toolEnvironment(env, ["HOME", "PATH", "USER", "LOGNAME"], session) }];
	},
	// "--" because an id may begin with a dash.
	keep: (id, value, env) => linux.call(["store", `--label=${SERVICE} (${id})`, "--", "app", "exxperts", "id", id], env, value),
	open: ({ id }, env) => linux.call(["lookup", "--", "app", "exxperts", "id", id], env),
	forget: ({ id }, env) => linux.call(["clear", "--", "app", "exxperts", "id", id], env),
	/** Its tool says the same for an entry that isn't there and for one it can't reach. Only an open keyring is asked again: that opens no window. */
	wasGone: async (ref, _answer, { env, run }) => {
		if ((await linux.state(env, run)).is !== "open") return false;
		const [file, args, options] = linux.open(ref, env);
		const { code, late, missing } = await run(file, args, { ...options, timeoutMs: STATE_MS });
		return !late && !missing && code !== 0;
	},
	ref: (id) => ({ in: "secret-service", id }),
};

/**
 * PowerShell may read standard input itself and offer it as $input, or leave it
 * to the script; only taking whichever holds the text is right in both cases.
 * It names no command of a module (Add-Type is one): PowerShell would look for
 * it through every module on the computer first, which takes many seconds where
 * there are many.
 */
const protectScript = (action) => [
	"$ErrorActionPreference = 'Stop'",
	"$null = [System.Reflection.Assembly]::Load('System.Security, Version=4.0.0.0, Culture=neutral, PublicKeyToken=b03f5f7f11d50a3a')",
	"$text = @($input) -join ''",
	"if (-not $text) { $text = [Console]::In.ReadToEnd() }",
	"$given = [Convert]::FromBase64String($text.Trim())",
	`$made = [System.Security.Cryptography.ProtectedData]::${action}($given, $null, [System.Security.Cryptography.DataProtectionScope]::CurrentUser)`,
	"[Console]::Out.Write([Convert]::ToBase64String($made))",
].join("; ");

const windows = {
	name: "windows-user",
	call: (action, env, input) => {
		// PSModulePath is left out on purpose: a newer PowerShell's modules in it stop this one from loading its own.
		const clean = toolEnvironment(env, ["SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "PATH", "TEMP", "TMP", "USERNAME", "USERPROFILE", "APPDATA", "LOCALAPPDATA"]);
		const root = Object.entries(clean).find(([name]) => name.toUpperCase() === "SYSTEMROOT")?.[1] || "C:\\Windows";
		const file = path.win32.join(root, "System32", "WindowsPowerShell", "v1.0", "powershell.exe");
		return [file, ["-NoProfile", "-NonInteractive", "-InputFormat", "Text", "-OutputFormat", "Text", "-Command", protectScript(action)], { input, env: clean }];
	},
	// Ordinary base64 on this road: .NET reads no other.
	keep: (_id, value, env) => windows.call("Protect", env, Buffer.from(value).toString("base64")),
	open: ({ sealed }, env) => windows.call("Unprotect", env, sealed),
	read: (out) => Buffer.from(out, "base64").toString("utf8"),
	ref: (_id, out) => ({ in: "windows-user", sealed: out }),
};

/** Windows' protection opens no window, so it has no state to ask for. */
const stateOf = async (store, { env, run, quiet }) => {
	if (!store.state || (store !== mac && !quiet)) return { is: "open" };
	return store.state(env, run);
};
/** What a tool may see, with the account's own home on a Mac. */
const own = (env, platform, home) => (platform === "darwin" ? { ...env, HOME: home ?? accountHome(env) } : env);

const STORES = { darwin: mac, linux, win32: windows };

const cleaned = (out) => String(out ?? "").replace(/^\uFEFF/, "").trim();
const isEncoded = (text) => /^[A-Za-z0-9+/_-]+={0,2}$/.test(text);

/**
 * Puts a secret into the computer's key store and says where it is.
 * null: there is no key store that works here, and nothing was left in it.
 * @param options `quiet`: never open a window, for a secret nobody is adding
 * just now. `run` and `home` stand in for the tools and the home in tests.
 */
export async function keepSecret(id, secret, { env: given = process.env, platform = process.platform, run = runTool, quiet = false, home } = {}) {
	const store = STORES[platform];
	if (!store || !isId(id) || typeof secret !== "string" || secret === "" || Buffer.byteLength(secret) > MOST_BYTES) return null;
	if (/^off$/i.test(given.EXXPERTS_KEY_STORE?.trim() ?? "")) return null;
	const env = own(given, platform, home);
	let ref = store.ref(id);
	let at;
	try {
		const state = await stateOf(store, { env, run, quiet });
		if (state.is !== "open") return null;
		at = state.at;
		const until = Date.now() + LIMIT_MS;
		const [file, args, options] = store.keep(id, encode(secret), env);
		const kept = await run(file, args, { ...options, timeoutMs: LIMIT_MS });
		if (kept.missing) return null;
		ref = store.ref(id, cleaned(kept.out));
		if (kept.code === 0) {
			// The app's programs open it later without these two: a key store they can't reach is of no use.
			const { DBUS_SESSION_BUS_ADDRESS: _bus, XDG_RUNTIME_DIR: _runtime, ...later } = env;
			if (await ask(store, ref, { env: later, run, at, timeoutMs: Math.max(1, until - Date.now()) }) === secret) return ref;
		}
	} catch {
		// Whatever went wrong, the answer is the same: not kept.
	}
	await takeOut(store, ref, { env, run, at });
	return null;
}

/** Gets a secret back. Throws a KeyStoreError when the key store doesn't give it. */
export async function openSecret(ref, { env: given = process.env, platform = process.platform, run = runTool, quiet = false, home, timeoutMs = LIMIT_MS } = {}) {
	const store = Object.values(STORES).find((one) => one.name === ref?.in);
	if (!store) throw new KeyStoreError(DAMAGED);
	if (store === windows ? !(typeof ref.sealed === "string" && isEncoded(ref.sealed)) : !isId(ref.id)) throw new KeyStoreError(DAMAGED);
	if (store !== STORES[platform]) throw new KeyStoreError(ELSEWHERE);
	const env = own(given, platform, home);
	const state = await stateOf(store, { env, run, quiet }).catch(() => ({ is: "unclear" }));
	if (state.is === "locked") throw new KeyStoreError(LOCKED);
	if (state.is === "none") throw new KeyStoreError(REFUSED);
	// Without `quiet` it is asked all the same: a Mac that doesn't run the script may hold a password from before there was one.
	if (state.is === "unclear" && quiet) throw new KeyStoreError(SILENT);
	return ask(store, ref, { env, run, at: state.at, timeoutMs });
}

async function ask(store, ref, { env, run, at, timeoutMs }) {
	let answer;
	try {
		const [file, args, options] = store.open(ref, env, at);
		answer = await run(file, args, { ...options, timeoutMs });
	} catch {
		throw new KeyStoreError(REFUSED);
	}
	if (answer.late) throw new KeyStoreError(SILENT);
	const text = cleaned(answer.out);
	if (answer.code !== 0 || !isEncoded(text)) throw new KeyStoreError(REFUSED);
	const secret = decode(store.read ? store.read(text) : text);
	// Decoding never fails by itself, it only gives something else.
	if (!secret || (!store.read && encode(secret) !== text)) throw new KeyStoreError(REFUSED);
	return secret;
}

/** Takes a secret out of the key store. False where it may still be there: the store is locked, silent or refuses. On Windows the note itself holds it, so there is nothing to take out. */
export async function forgetSecret(ref, { env: given = process.env, platform = process.platform, run = runTool, quiet = false, home } = {}) {
	try {
		const store = STORES[platform];
		if (store?.name !== ref?.in || !isId(ref.id)) return true;
		const env = own(given, platform, home);
		const state = await stateOf(store, { env, run, quiet });
		if (state.is === "open" || (state.is === "unclear" && !quiet)) return await takeOut(store, ref, { env, run, at: state.at });
	} catch {
		// As below.
	}
	return false;
}

async function takeOut(store, ref, { env, run, at }) {
	try {
		if (!store.forget) return true;
		const [file, args, options] = store.forget(ref, env, at);
		const answer = await run(file, args, { ...options, timeoutMs: CLEAN_UP_MS });
		if (answer.late || answer.missing) return false;
		return answer.code === 0 || await store.wasGone(ref, answer, { env, run });
	} catch {
		// The app is being removed or set up again; a leftover entry must not stop that.
		return false;
	}
}

/**
 * Puts the secret that an app's settings only point to into the settings in the
 * environment, so that the program reads them as if it had always been there.
 */
export async function openSettingsSecret(env = process.env) {
	let settings;
	try {
		settings = JSON.parse(Buffer.from(env[SETTINGS_VARIABLE] ?? "", "base64url").toString("utf8"));
	} catch {
		// The program's own check has the sentence for damaged settings.
		return;
	}
	if (settings?.secret === undefined || settings.secret === null) return;
	const { secret: ref, ...rest } = settings;
	const secret = await openSecret(ref, { env });
	env[SETTINGS_VARIABLE] = Buffer.from(JSON.stringify({ ...rest, [rest.kind === "link" ? "url" : "password"]: secret })).toString("base64url");
}
