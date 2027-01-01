// One connection to the mail server, shared by the tools: opened when a call
// needs it, tried again once when it turns out to be dead, closed when unused.
import { ImapFlow } from "imapflow";
import { explainFailure, failureSentence, PlainError } from "./mail-settings.mjs";
import { DAY } from "./mail-text.mjs";
import { endOfRehearsal, Rehearsed } from "./rehearsal.mjs";

/** No call may take longer than a minute; what is left over is for telling the model why. */
const CALL_MS = 55_000;
/** Mail servers allow an account few connections at a time, so an unused one goes back soon. */
const IDLE_MS = 120_000;
/** After this long a home router or a laptop's sleep may have dropped the connection without a word. */
const TRUST_MS = 10_000;

export class Cancelled extends PlainError {}
class TooSlow extends PlainError {}

const LOST = /^(NoConnection|EConnectionClosed|ETIMEOUT|ECONNRESET|EPIPE|ETIMEDOUT|ENOTCONN|StateLogout|PROBE)$/;
const isLost = (error, client) => LOST.test(error?.code ?? "") || !client.usable;

/** Runs `work` for at most `ms`; `stop` is called when it takes longer or is cancelled. */
export function within(work, ms, signal, stop = () => {}, slow = () => new TooSlow("The mail server took too long to answer. Asking for less, such as fewer days or one folder, may help.")) {
	return new Promise((resolve, reject) => {
		const finish = (settle, value) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", cancelled);
			settle(value);
		};
		const cancelled = () => {
			finish(reject, new Cancelled("This was stopped before it finished."));
			stop();
		};
		const timer = setTimeout(() => {
			finish(reject, slow());
			stop();
		}, Math.max(1, ms));
		if (signal?.aborted) return cancelled();
		signal?.addEventListener("abort", cancelled, { once: true });
		work.then((value) => finish(resolve, value), (error) => finish(reject, error));
	});
}

export function openClient(settings, { connectMs = 15_000 } = {}) {
	const { imap } = settings;
	const client = new ImapFlow({
		host: imap.host,
		port: imap.port,
		secure: imap.security === "tls",
		// Required, never "if the server offers it": the offer itself arrives in the clear and can be taken out on the way.
		doSTARTTLS: imap.security === "tls" ? undefined : imap.security === "starttls",
		auth: { user: settings.user, pass: settings.password },
		logger: false,
		disableAutoIdle: true,
		// The computer's name and system are nobody's business.
		clientInfo: { name: "Exxperts", version: false, vendor: false, os: false, "os-version": false, "support-url": false },
		connectionTimeout: connectMs,
		greetingTimeout: connectMs,
		socketTimeout: 5 * 60_000,
		maxLiteralSize: 40_000_000,
		maxResponseSize: 60_000_000,
	});
	// Without a listener a dropped connection would end the program.
	client.on("error", () => {});
	return client;
}

/** The numbers as a set the server understands, in pieces short enough for one command. */
export function packUids(uids, most = 400) {
	const sorted = [...new Set(uids)].sort((a, b) => a - b);
	const sets = [];
	let parts = [];
	let taken = 0;
	for (let index = 0; index < sorted.length; index += 1) {
		const first = sorted[index];
		while (sorted[index + 1] === sorted[index] + 1) index += 1;
		parts.push(first === sorted[index] ? `${first}` : `${first}:${sorted[index]}`);
		taken += 1;
		if (taken === most) {
			sets.push(parts.join(","));
			parts = [];
			taken = 0;
		}
	}
	if (parts.length) sets.push(parts.join(","));
	return sets;
}

const USES = { inbox: "\\Inbox", sent: "\\Sent", drafts: "\\Drafts", trash: "\\Trash", junk: "\\Junk", archive: "\\Archive", all: "\\All" };

/** What one call sees: the open connection and helpers that keep to what the settings allow. */
class Session {
	changing = false;
	constructor(client, mail, until, signal) {
		this.client = client;
		this.mail = mail;
		this.until = until;
		this.signal = signal;
	}

	get settings() { return this.mail.settings; }
	get isGmail() { return this.client.capabilities.has("X-GM-EXT-1"); }
	/** Called right before the first thing that changes something on the server. */
	beginChange() {
		endOfRehearsal(this.signal);
		this.changing = true;
	}
	/** Milliseconds left for this call. */
	get left() { return this.until - Date.now(); }
	/** Mail from before this moment is never shown; 0 when everything may be. */
	get reach() { return this.settings.reachDays ? Date.now() - this.settings.reachDays * DAY : 0; }

	async folders() {
		if (!this.mail.folderList) {
			const list = await this.client.list();
			this.mail.folderList = list.filter((folder) => !folder.flags.has("\\Noselect") && !folder.flags.has("\\NonExistent"));
		}
		return this.mail.folderList;
	}

	/** The folder used for something. What the server says comes first; a name only counts where it says nothing. */
	async folderFor(use) {
		const fitting = (await this.folders()).filter((folder) => folder.specialUse === USES[use]);
		return fitting.find((folder) => folder.specialUseSource === "extension") ?? fitting[0];
	}

	/** The same, made when the account has none. */
	async folderOrNew(use, name) {
		const present = await this.folderFor(use);
		if (present) return present;
		const byName = (await this.folders()).find((folder) => folder.name.toLowerCase() === name.toLowerCase());
		if (byName) return byName;
		return this.newFolder(name);
	}

	async newFolder(name) {
		const made = await this.client.mailboxCreate(name);
		await this.client.mailboxSubscribe(made.path).catch(() => {});
		this.mail.folderList = undefined;
		return (await this.folders()).find((folder) => folder.path === made.path) ?? { path: made.path, name };
	}

	/** The folder a person or a model means by a word: its path, its name, or what it is used for. */
	async folderNamed(given) {
		const word = given.trim();
		const folders = await this.folders();
		const lower = word.toLowerCase();
		const used = { "sent mail": "sent", "sent items": "sent", draft: "drafts", bin: "trash", deleted: "trash", spam: "junk", "all mail": "all" }[lower] ?? lower;
		const found = folders.find((folder) => folder.path === word)
			?? folders.find((folder) => folder.path.toLowerCase() === lower)
			?? (USES[used] ? await this.folderFor(used) : undefined);
		if (found) return found;
		const named = folders.filter((folder) => folder.name.toLowerCase() === lower);
		if (named.length === 1) return named[0];
		if (named.length > 1) throw new PlainError(`More than one folder is called that: ${named.map((folder) => folder.path).join(", ")}. Give the whole path.`);
		throw new PlainError(`There is no folder "${word.slice(0, 100)}". The folders are: ${folders.slice(0, 60).map((folder) => folder.path).join(", ")}.`);
	}

	/** Opens a folder, for reading only unless something is about to change in it. */
	async open(path, { change = false } = {}) {
		const open = this.client.mailbox;
		if (open && open.path === path && Boolean(open.readOnly) === !change && this.opened === path) return open;
		try {
			const mailbox = await this.client.mailboxOpen(path, { readOnly: !change });
			this.opened = path;
			return mailbox;
		} catch (error) {
			if (isLost(error, this.client)) throw error;
			throw new PlainError(`The folder "${path.slice(0, 200)}" can't be opened.`);
		}
	}

	/** Numbers of the messages that fit, in the open folder. Undefined when the server refuses the search. */
	async search(query) {
		// Mail marked as deleted is still there on some servers, but a person no longer sees it.
		const found = await this.client.search({ ...query, deleted: false }, { uid: true });
		return Array.isArray(found) ? found : undefined;
	}

	/** Moves messages of the open folder, which must be open for changes. `leftMarked`: the server can't move, so the old copies wait for the person's mail program to clear them. */
	async moveMessages(uids, target) {
		const { client } = this;
		const range = [...uids].sort((a, b) => a - b).join(",");
		if (client.capabilities.has("MOVE") || client.capabilities.has("UIDPLUS")) return { result: await client.messageMove(range, target, { uid: true }), leftMarked: false };
		// Without either, the only way to remove a message removes everything marked as deleted
		// in this folder. What somebody else marked there must not go for good through this.
		const marked = await client.search({ deleted: true }, { uid: true });
		const result = await client.messageCopy(range, target, { uid: true });
		if (!result) return { result, leftMarked: false };
		if (Array.isArray(marked) && !marked.length) return { result: await client.messageDelete(range, { uid: true }) && result, leftMarked: false };
		const leftMarked = await client.messageFlagsAdd(range, ["\\Deleted"], { uid: true });
		return { result: leftMarked && result, leftMarked };
	}

	async fetch(uids, query) {
		const found = [];
		for (const set of packUids(uids)) found.push(...await this.client.fetchAll(set, { uid: true, ...query }, { uid: true }));
		return found;
	}
}

/** The mail account as the tools use it. */
export class Mail {
	client;
	folderList;
	lastUsed = 0;
	#queue = Promise.resolve();
	#idle;
	#closed = false;

	constructor(settings) {
		this.settings = settings;
	}

	/**
	 * Runs `work` with a connection. Calls take turns, because the open folder belongs to the connection.
	 * `ms`: how long all of it may take. A connection that turns out to be dead is replaced once, unless `work` had begun to change something.
	 */
	async run(signal, work, ms = CALL_MS) {
		const until = Date.now() + ms;
		let release;
		const turn = this.#queue;
		this.#queue = new Promise((resolve) => { release = resolve; });
		try {
			await within(turn, ms, signal);
		} catch (error) {
			turn.then(release);
			throw error;
		}
		clearTimeout(this.#idle);
		try {
			for (let attempt = 0; ; attempt += 1) {
				const client = await this.#connected(until, signal);
				const session = new Session(client, this, until, signal);
				try {
					return await within(work(session), until - Date.now(), signal, () => this.#drop(client));
				} catch (error) {
					const unsure = new PlainError("The connection to the mail server ended while this was being done. It may be done, or done in part: look before trying again.");
					if ((error instanceof Cancelled || error instanceof TooSlow) && session.changing) throw unsure;
					if (error instanceof PlainError || error instanceof Rehearsed) throw error;
					const lost = isLost(error, client);
					if (lost) this.#drop(client);
					if (lost && session.changing) throw unsure;
					if (!lost || attempt > 0) throw new PlainError(failureSentence(error, this.settings));
				}
			}
		} finally {
			this.lastUsed = Date.now();
			this.#idle = setTimeout(() => this.#leave(), IDLE_MS);
			this.#idle.unref();
			release();
		}
	}

	async #connected(until, signal) {
		if (this.#closed) throw new PlainError("The mail app is closing.");
		const present = this.client;
		if (present?.usable) {
			if (Date.now() - this.lastUsed < TRUST_MS) return present;
			try {
				await within(present.noop(), 4000, signal, () => this.#drop(present), () => Object.assign(new Error("No answer"), { code: "PROBE" }));
				if (present.usable) return present;
			} catch (error) {
				if (error instanceof Cancelled) throw error;
			}
		}
		if (present) this.#drop(present);
		const client = openClient(this.settings);
		this.client = client;
		this.folderList = undefined;
		try {
			await within(client.connect(), until - Date.now(), signal, () => this.#drop(client));
			return client;
		} catch (error) {
			this.#drop(client);
			if (error instanceof PlainError) throw error;
			const { why } = explainFailure(error, this.settings);
			process.stderr.write(`mail: could not connect (${why})\n`);
			throw Object.assign(new PlainError(failureSentence(error, this.settings)), { why });
		}
	}

	#drop(client) {
		if (this.client === client) this.client = undefined;
		client.close();
	}

	#leave() {
		const client = this.client;
		this.client = undefined;
		client?.logout().catch(() => client.close());
	}

	/** Leaves the server; waits a moment for a call that is changing something. */
	async close(ms = 3000) {
		this.#closed = true;
		await Promise.race([this.#queue, new Promise((resolve) => { setTimeout(resolve, ms); })]);
		const client = this.client;
		this.client = undefined;
		if (!client) return;
		await Promise.race([client.logout().catch(() => {}), new Promise((resolve) => { setTimeout(resolve, 500); })]);
		client.close();
	}
}
