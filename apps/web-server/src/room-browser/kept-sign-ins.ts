import type { Browser, BrowserContext, BrowserContextOptions } from "playwright";

import { type Compartment, type Databases, databasesIn, keepSignIns, readSignIns, type SignIns, siteOf, withDatabases } from "./sign-ins.js";

/**
 * Writes down the sign-ins of one of a room's browser contexts while it is
 * open, and opens it with what was kept. When it writes hangs on the hand:
 * reading what sites keep in databases of their own stands a page still, so
 * that waits until a press is past and the hand rests.
 */

/** Sign-ins are written down so soon after somebody used the browser. */
const SAVED_AFTER_MS = 4_000;
/** So long without a hand or a step, and a page may stand still for a moment. */
const HAND_RESTS_MS = 1_500;
/** The sites' databases are read again after so many times as long as reading them took: a page stands still for them a hundredth of the time at most. */
const DATABASES_REST = 100;
/** Writing that takes longer than this is seen as a jerk in the picture. */
const HELD_UP_MS = 30;
const WRITTEN_AT_LEAST_MS = 30_000;
/** A sign-in is done so soon after a press: until then the sites' databases are worth reading again. */
const SIGNED_IN_BY_MS = 5 * 60_000;

export class KeptSignIns {
	/** The last press or key in a page, the person's or the room's. */
	pressedAt = 0;
	private usedAt = 0;
	private context: BrowserContext | null = null;
	private stopped = false;
	/** What it kept couldn't be opened when it opened, so it knows only what was added since: the sites it opened. */
	private openedMeanwhile: Set<string> | undefined;
	private saving: Promise<void> = Promise.resolve();
	private timer: ReturnType<typeof setTimeout> | undefined;
	private due = 0;
	/** What the sites keep in their own databases, as last read: some keep their sign-in there. */
	private databases: Databases = new Map();
	/** All that the sites keep outside their cookies, as last written down. */
	private sites: SignIns["origins"] = [];
	/** Reading those stands the page still, on a site that keeps much for half a second: not again before this. */
	private databasesAfter = 0;
	private databasesReadAt = 0;
	/** The last time all was written down, and how long that held up the pictures. */
	private written = { at: 0, took: 0 };

	constructor(private readonly roomId: string, private readonly compartment: Compartment) {}

	/** Opens a context with the sign-ins that were kept. `always` is what it has also where those can't be used. */
	async open(browser: Promise<Browser>, always: BrowserContextOptions, more: (browser: Browser) => BrowserContextOptions): Promise<BrowserContext> {
		const [program, kept] = await Promise.all([browser, readSignIns(this.roomId, this.compartment)]);
		this.openedMeanwhile = kept === "closed" ? new Set() : undefined;
		const context = await program.newContext({ ...always, ...more(program), storageState: kept === "closed" ? undefined : kept as never }).then((context) => {
			this.databases = databasesIn(kept === "closed" ? undefined : kept);
			this.sites = (kept !== "closed" && kept?.origins) || [];
			return context;
		}).catch((error: unknown) => {
			// A sign-ins file that can't be used costs a new sign-in, never the browser.
			console.warn(`[room browser] ${this.roomId}: the kept sign-ins could not be read (${(error as Error).message.split("\n")[0]})`);
			return program.newContext(always);
		});
		// Every page a tab goes to, the ones it is only passed on through too: signing out may lie on one of those.
		if (this.openedMeanwhile) context.on("request", (request) => {
			if (!request.isNavigationRequest() || request.frame().parentFrame() || !URL.canParse(request.url())) return;
			const { hostname } = new URL(request.url());
			if (hostname) this.openedMeanwhile?.add(siteOf(hostname));
		});
		this.context = context;
		return context;
	}

	/** Somebody used it. */
	used(): void {
		this.usedAt = Date.now();
		this.later(SAVED_AFTER_MS);
	}

	/** `whole`: with the sites' databases, however long that takes. */
	save(whole = false): Promise<void> {
		return this.saving = this.saving.then(() => this.saveNow(whole));
	}

	/** Nothing is written from now on. Settles once what was under way is. */
	stop(): Promise<void> {
		this.stopped = true;
		clearTimeout(this.timer);
		return this.saving;
	}

	private async saveNow(whole: boolean): Promise<void> {
		clearTimeout(this.timer);
		this.timer = undefined;
		if (!this.context || this.stopped) return;
		const began = Date.now();
		const inUse = this.usedAt + HAND_RESTS_MS - began;
		// Much to write waits for a pause too, but not for long: until then a sudden end would lose a new sign-in.
		if (!whole && inUse > 0 && began - this.written.at < (this.written.took > HELD_UP_MS ? WRITTEN_AT_LEAST_MS : SAVED_AFTER_MS)) return this.later(inUse);
		const wait = Math.max(inUse, this.databasesAfter - began);
		// Nobody signs in by opening a page or scrolling it, and a page just opened has enough to do.
		const mayHold = this.pressedAt > Math.max(0, this.databasesReadAt - SIGNED_IN_BY_MS);
		const reads = whole || (wait <= 0 && mayHold);
		try {
			// For the rest a page out of sight is opened, which goes to every site this one holds, one after the other: not beside a hand that scrolls.
			const cookiesOnly = !whole && inUse > 0;
			const state: SignIns = cookiesOnly ? { cookies: await this.context.cookies(), origins: this.sites } : await this.context.storageState({ indexedDB: reads });
			if (reads) {
				this.databasesReadAt = began;
				this.databases = databasesIn(state);
				this.databasesAfter = Date.now() + (Date.now() - began) * DATABASES_REST;
			}
			const at = Date.now();
			const all = reads || cookiesOnly ? state : withDatabases(state, this.databases);
			this.sites = all.origins;
			await keepSignIns(this.roomId, all, this.openedMeanwhile, this.compartment);
			this.written = { at, took: Date.now() - at };
			if (!reads && mayHold) this.later(Math.max(wait, HAND_RESTS_MS));
			else if (cookiesOnly) this.later(HAND_RESTS_MS);
		} catch (error) {
			console.warn(`[room browser] ${this.roomId}: sign-ins could not be kept (${(error as Error).message.split("\n")[0]})`);
		}
	}

	/** The sooner of this and what was planned. */
	private later(ms: number): void {
		const due = Date.now() + ms;
		if (this.stopped || (this.timer && this.due <= due)) return;
		clearTimeout(this.timer);
		this.due = due;
		this.timer = setTimeout(() => void this.save(), ms);
		this.timer.unref?.();
	}
}
