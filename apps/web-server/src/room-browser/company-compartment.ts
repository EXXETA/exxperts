import type { Browser, BrowserContext, BrowserContextOptions, CDPSession, Page } from "playwright";

import { publicAddressOf, webPagesClosedTo } from "../../../../pi-package/extensions/fetch_url/index.js";
import { companyAddress, companyAddresses } from "./company-list.js";
import { mayBeCompanyName, plainName, whereItLeads } from "./company-place.js";
import { type GuardProxy, startGuardProxy } from "./guard-proxy.js";
import { KeptSignIns } from "./kept-sign-ins.js";
import { siteOf } from "./sign-ins.js";

/**
 * The half of a room's browser that opens the addresses in the person's own
 * network that they allowed (company-list.ts). It shares nothing with the half
 * for the web: it has cookies and storage of its own and a guard of its own,
 * and only this guard knows the list. A page of the web, open in the same room
 * at the same time, therefore reaches a company's page no more than before.
 *
 * Inside this half two things keep a page to its place. The guard dials an
 * allowed name only where it leads to the company's network now, judged for
 * each connection. The gate (`CompanyGate`) lets a request go to an allowed
 * name only where a page of the same site asks for it, or where the whole page
 * goes there.
 */

const portOf = (url: URL): number => Number(url.port) || (/^(?:https|wss):$/.test(url.protocol) ? 443 : 80);
const asUrl = (address: string): URL | null => (URL.canParse(address) ? new URL(address) : null);

/** Where the company half of this room may dial. */
const addressFor = (roomId: string) => async (host: string, port: number): Promise<{ address: string; family: number }> => {
	const yes = companyAddress(roomId, host, port);
	// Sign-in pages, and what a company's page loads from the web, by the rule every other page has.
	if (!yes) return publicAddressOf(host);
	const closed = webPagesClosedTo(host);
	if (closed) throw new Error(closed);
	const led = await whereItLeads(host);
	if (led.is !== "company" || !led.networks.every((network) => yes.networks.includes(network))) throw new Error(`"${host}" doesn't lead to where it led when it was allowed.`);
	return led;
};

/** What stands between a name the person wrote and its page. */
export type CompanyDoor =
	/** An ordinary website, or no address the app can tell anything about: the web half's guard judges it. */
	| { is: "web" }
	/** It may open in the company half. */
	| { is: "open" }
	/** It is in the person's own network, and only they can allow it. `moved`: they did, and it leads elsewhere now. */
	| { is: "ask"; host: string; port: number; networks: string[]; moved: boolean }
	/** Allowed, but not to be found from here. */
	| { is: "away"; host: string };

export async function companyDoor(roomId: string, address: string): Promise<CompanyDoor> {
	const url = asUrl(address);
	if (!url || !/^https?:$/.test(url.protocol) || webPagesClosedTo(url.hostname)) return { is: "web" };
	const host = plainName(url.hostname), port = portOf(url), yes = companyAddress(roomId, host, port);
	const led = await whereItLeads(host);
	if (led.is === "nowhere" && yes) return { is: "away", host };
	if (led.is !== "company") return { is: "web" };
	const known = yes !== undefined && led.networks.every((network) => yes.networks.includes(network));
	return known ? { is: "open" } : { is: "ask", host, port, networks: led.networks, moved: yes !== undefined };
}

/** An address in the person's own network that they didn't allow, as the room hears it. */
export const ONLY_THEY_OPEN = (host: string): string => `“${host}” is an address in the user's own network. You can't open it and can't ask for it: only they can, once, by writing it in the address line of the Browser tab on their computer. If the job needs it, tell them so.`;
/** The same for a name that the web reader's rule turns away by its ending alone. */
export function onlyTheyOpen(address: string): string | null {
	const url = asUrl(address);
	return url && mayBeCompanyName(url.hostname) && !webPagesClosedTo(url.hostname) ? ONLY_THEY_OPEN(plainName(url.hostname)) : null;
}

/** To the room and to the person alike: a watch looks while nobody is there. */
export const NO_WATCH_THERE = "A page in your own network can't be watched: it opens only while you are there.";

/** Whether the person allowed this address for the room, wherever it leads now. */
export function isCompanyAddress(roomId: string, address: string): boolean {
	const url = asUrl(address);
	return url !== null && companyAddress(roomId, url.hostname, portOf(url)) !== undefined;
}

export class CompanyCompartment {
	/** What keeps its sign-ins: a new one each time it opens. */
	kept: KeptSignIns;
	private made: Promise<{ context: BrowserContext; guard: GuardProxy; gate: CompanyGate }> | null = null;
	private context: BrowserContext | null = null;

	constructor(private readonly roomId: string) {
		this.kept = new KeptSignIns(roomId, "company");
	}

	/** Its context, opened behind its guard and its gate or not at all. */
	async open(engine: Promise<Browser>, always: BrowserContextOptions, more: (browser: Browser) => BrowserContextOptions, furnish: (context: BrowserContext) => Promise<void>): Promise<BrowserContext> {
		this.made ??= (async () => {
			const guard = await startGuardProxy(addressFor(this.roomId));
			try {
				const gate = await CompanyGate.of(await engine);
				this.kept = new KeptSignIns(this.roomId, "company");
				// `<-loopback>`: this computer's addresses would otherwise go past the guard, which refuses them.
				const context = await this.kept.open(engine, { ...always, proxy: { server: guard.address, bypass: "<-loopback>" } }, more);
				this.context = context;
				context.once("close", () => {
					gate.leave(this.roomId);
					guard.close();
					this.context = null;
					this.made = null;
					this.script = null;
				});
				// On the port of a guard that is gone another program could listen.
				void guard.ended.then(() => context.close().catch(() => {}));
				await gate.watch(this.roomId, context);
				await furnish(context);
				await this.fit(context);
				return { context, guard, gate };
			} catch (error) {
				await this.context?.close().catch(() => {});
				guard.close();
				throw error;
			}
		})().catch((error: unknown) => {
			this.made = null;
			throw error;
		});
		return (await this.made).context;
	}

	/** The list changed: what is open now goes by the new one. */
	async listChanged(): Promise<void> {
		const made = await this.made?.catch(() => null);
		if (!made) return;
		await made.gate.refresh();
		await this.fit(made.context);
	}

	private async fit(context: BrowserContext): Promise<void> {
		const before = this.script;
		this.script = await context.addInitScript(keepToTheirSites, companyAddresses(this.roomId).map(({ host }) => siteOf(host)));
		await before?.dispose().catch(() => {});
	}
	private script: { dispose(): Promise<void> } | null = null;

	owns(page: Page | null): boolean {
		return page !== null && this.context !== null && page.context() === this.context;
	}

	/** Closes its pages, in the way given, with the sign-ins written down first unless they are to go. */
	async close(keep = true, end = async (context: BrowserContext): Promise<void> => context.close()): Promise<void> {
		await this.made?.catch(() => {});
		if (keep && this.context) await this.kept.save(true);
		const written = this.kept.stop();
		if (this.context) await end(this.context).catch(() => {});
		await written;
	}
}

/**
 * Runs in each frame before its own scripts. Calls go by ways that no proxy
 * carries and no gate sees; Chromium's own rule against those ways stands
 * beneath this (engine.ts). A live line passes the gate too, and one that a
 * worker opens passes every hold there is: so only the pages of the allowed
 * sites have lines and workers here, a sign-in page or an advert has neither.
 */
function keepToTheirSites(sites: string[]): void {
	const page = globalThis as any;
	// An empty frame, or one a page wrote itself, has the origin of the page it stands in.
	const host = /^https?:\/\/([^/:]+)/.exec(page.origin)?.[1] ?? "";
	const theirs = sites.some((site) => host === site || host.endsWith(`.${site}`));
	// In one piece: a function with a name in here would call a helper of the build's that no page has.
	for (const name of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "RTCIceTransport", "WebSocketStream", ...(theirs ? [] : ["WebSocket", "Worker"])]) {
		if (name in page) Object.defineProperty(page, name, { value: undefined, writable: false, configurable: false });
	}
}

interface FrameKnown {
	url: string;
	parent: string | null;
	/** The request for a page of another site on its way into it. What the frame asks for until that is settled may be either page's. */
	leaving?: string;
}
/** A frame whose page is drawn by a process of its own, which tells nothing here. */
const ELSEWHERE = "elsewhere:";

/** How long a request waits for the browser to say which page it is from: it can come a moment before that. */
const KNOWN_WITHIN_MS = 1_500, LOOK_AGAIN_MS = 25;

/**
 * Stops requests to allowed names inside Chromium that no page of the same
 * site asks for: an advert in a company's page, a sign-in page that was passed
 * on to, one company's site after another's. It hangs on the browser itself, so
 * it sees every hop of a redirect, every frame and every worker, where the hold
 * in room-browser.ts sees the first address only. Whatever it can't place is
 * stopped.
 *
 * What it knows of the frames comes from what the browser tells of them, never
 * from a question to a page: a page that waits for its own request answers none.
 */
export class CompanyGate {
	private static readonly gates = new WeakMap<Browser, Promise<CompanyGate>>();
	static of(browser: Browser): Promise<CompanyGate> {
		let gate = CompanyGate.gates.get(browser);
		if (!gate) {
			gate = browser.newBrowserCDPSession().then((session) => new CompanyGate(session));
			gate.catch(() => CompanyGate.gates.delete(browser));
			CompanyGate.gates.set(browser, gate);
		}
		return gate;
	}

	/** The frames of each room's company half, by Chromium's own names for them. */
	private readonly rooms = new Map<string, Map<string, FrameKnown>>();
	private setting: Promise<unknown> = Promise.resolve();

	private constructor(private readonly session: CDPSession) {
		session.on("Fetch.requestPaused", (asked) => {
			void this.passes(asked).catch(() => false).then((passes) => (passes ? session.send("Fetch.continueRequest", { requestId: asked.requestId }) : session.send("Fetch.failRequest", { requestId: asked.requestId, errorReason: "BlockedByClient" }))).catch(() => {});
		});
	}

	/** Every request that could be to an allowed name is stopped and looked at. The pattern is wide on purpose: how a name can be written is for `passes` to know. */
	async refresh(): Promise<void> {
		const names = new Set([...this.rooms.keys()].flatMap((roomId) => companyAddresses(roomId).map(({ host }) => host)));
		// Pages as a whole are seen wherever they go: which page a frame shows is what the rest is judged by.
		this.setting = this.setting.catch(() => {}).then(() => (this.rooms.size > 0 ? this.session.send("Fetch.enable", { patterns: [{ urlPattern: "*", resourceType: "Document" as const }, ...[...names].map((name) => ({ urlPattern: `*${name}*` }))] }) : this.session.send("Fetch.disable")));
		await this.setting;
	}

	async watch(roomId: string, context: BrowserContext): Promise<void> {
		const frames = new Map<string, FrameKnown>();
		this.rooms.set(roomId, frames);
		context.on("page", (page) => void this.follow(page, frames).catch(() => {}));
		await this.refresh();
	}

	leave(roomId: string): void {
		this.rooms.delete(roomId);
		void this.refresh().catch(() => {});
	}

	private async follow(page: Page, frames: Map<string, FrameKnown>): Promise<void> {
		const session = await page.context().newCDPSession(page);
		const known = (frame: { id: string; parentId?: string; url: string }) => frames.set(frame.id, { url: frame.url, parent: frame.parentId ?? null });
		session.on("Page.frameNavigated", ({ frame }) => known(frame));
		session.on("Page.frameAttached", ({ frameId, parentFrameId }) => { if (!frames.has(frameId)) frames.set(frameId, { url: "about:blank", parent: parentFrameId }); });
		session.on("Page.frameDetached", ({ frameId, reason }) => {
			const frame = frames.get(frameId);
			if (frame && reason === "swap") frames.set(frameId, { url: ELSEWHERE, parent: frame.parent });
			else frames.delete(frameId);
		});
		// It came to nothing, or became a download: the page before it stays.
		session.on("Network.loadingFailed", ({ requestId }) => { for (const frame of frames.values()) if (frame.leaving === requestId) delete frame.leaving; });
		const mine = await session.send("Target.getTargetInfo").then(({ targetInfo }) => targetInfo.targetId);
		page.once("close", () => { for (const [id] of frames) if (id === mine || this.topOf(frames, id) === mine) frames.delete(id); });
		await Promise.all([session.send("Page.enable"), session.send("Network.enable")]);
		const add = (tree: { frame: { id: string; parentId?: string; url: string }; childFrames?: any[] }) => {
			if (!frames.has(tree.frame.id) || frames.get(tree.frame.id)!.url === "about:blank") known(tree.frame);
			tree.childFrames?.forEach(add);
		};
		add((await session.send("Page.getFrameTree")).frameTree);
	}

	private topOf(frames: Map<string, FrameKnown>, id: string): string | null {
		for (let at: string | null = id, steps = 0; at !== null && steps < 50; steps++) {
			const parent: string | null | undefined = frames.get(at)?.parent;
			if (parent === undefined) return null;
			if (parent === null) return at;
			at = parent;
		}
		return null;
	}

	/** The site whose words a frame speaks with: an empty one, or one a page wrote itself, has its parent's. Null where that can't be told. */
	private siteOfFrame(frames: Map<string, FrameKnown>, id: string): string | null {
		for (let at: string | null = id, steps = 0; at !== null && steps < 50; steps++) {
			const frame: FrameKnown | undefined = frames.get(at);
			if (!frame || frame.leaving) return null;
			if (/^about:(?:blank|srcdoc)/.test(frame.url)) { at = frame.parent; continue; }
			const url = asUrl(frame.url.replace(/^blob:/, ""));
			return url && /^https?:$/.test(url.protocol) ? siteOf(plainName(url.hostname)) : null;
		}
		return null;
	}

	private async passes({ request, resourceType, frameId, networkId }: { request: { url: string }; resourceType: string; frameId: string; networkId?: string }): Promise<boolean> {
		const url = asUrl(request.url);
		if (!url) return resourceType === "Document";
		if (resourceType === "Document") for (const frames of this.rooms.values()) {
			const frame = frames.get(frameId);
			if (frame && this.siteOfFrame(frames, frameId) !== siteOf(plainName(url.hostname))) frame.leaving = networkId ?? "unnamed";
		}
		const rooms = [...this.rooms].filter(([roomId]) => companyAddresses(roomId).some(({ host }) => host === plainName(url.hostname)));
		// Its name only stands somewhere in the address.
		if (rooms.length === 0) return true;
		// Asks whether it may ask, and changes nothing. The request itself comes after it.
		if (resourceType === "Preflight") return true;
		if (resourceType === "Document") {
			const { targetInfos } = await this.session.send("Target.getTargets");
			// A page as a whole, new windows too: a sign-in comes back this way. In the web half the guard refuses it.
			if (targetInfos.some(({ targetId, type, subtype }) => targetId === frameId && type === "page" && !subtype)) return true;
		}
		const site = siteOf(plainName(url.hostname));
		for (const until = Date.now() + KNOWN_WITHIN_MS; ; await new Promise((resolve) => setTimeout(resolve, LOOK_AGAIN_MS))) {
			for (const [, frames] of rooms) {
				const asks = resourceType === "Document" ? frames.get(frameId)?.parent : frameId;
				if (asks && this.siteOfFrame(frames, asks) === site) return true;
			}
			if (Date.now() > until) return false;
		}
	}
}
