import crypto from "node:crypto";
import fs from "node:fs";
import { writeFileAtomic } from "@exxeta/exxperts-runtime";
import { ensureProductAppStateRoot, productAppStatePath } from "../../../pi-package/product-state-paths.js";

// Per-device credentials for remote mode. The master client auth token is
// never a credential on the tunnel listener; instead every enrolled phone
// holds its own server-minted 256-bit key, stored HASHED here, individually
// revocable, with a server-side expiry that is authoritative over any cookie
// lifetime hint. Enrollment is the only mint path: a single-use, short-lived
// code (never the master token) that the phone exchanges, gated on an
// explicit approval on the computer.

const DEVICES_FILE = () => productAppStatePath("remote-devices.json");

/**
 * Server-side device lifetime, sliding: every successful auth pushes the
 * expiry out to a full TTL from now, so a device in regular use stays paired
 * and only an idle device expires. The phone's cookie follows: it is sent
 * again while the key is used (cookieDue).
 */
export const REMOTE_DEVICE_TTL_MS = 30 * 24 * 60 * 60 * 1000;
/** How often a key in use is handed to its phone again: the browser counts its cookie from the day it got it, not from its last use. */
export const COOKIE_AGAIN_MS = 24 * 60 * 60 * 1000;
const REMOVED_KEYS_KEPT = 50;
/** Enrollment codes and their pending approvals die after this. */
export const ENROLL_CODE_TTL_MS = 10 * 60 * 1000;
/** An install pass dies after this, used or not. */
export const INSTALL_PASS_TTL_MS = 10 * 60 * 1000;
/** Passes one device may have open, and apps it may have on its home screen: the oldest gives way to a new one. */
const INSTALLS_PER_DEVICE = 4;

export type RemoteDeviceCapability = "full" | "read-only";

export interface RemoteDeviceRecord {
	id: string;
	name: string;
	capability: RemoteDeviceCapability;
	/** sha256 hex of the device key; the key itself only ever lives in the phone's cookie. */
	keyHash: string;
	/**
	 * Its apps on the home screen, each with a key of its own, hashed the same way: an iPhone keeps an app's cookies apart
	 * from Safari's. Such a key opens this same record, with its capability, expiry and removal. Absent on a device that
	 * never added one.
	 */
	homeScreenApps?: Array<{ keyHash: string; addedAt: string }>;
	createdAt: string;
	lastSeenAt: string;
	expiresAt: string;
}

export interface RemoteDevicePublic {
	id: string;
	name: string;
	capability: RemoteDeviceCapability;
	createdAt: string;
	lastSeenAt: string;
	expiresAt: string;
	/** When each app on its home screen was added. Adding one takes no press at the computer, so the computer lists them. */
	homeScreenApps: string[];
	/** Removed, though the disk didn't take that: it reaches nothing until a restart, and can be removed once more. */
	removed?: true;
	/** It may only look, though the disk didn't take that: after a restart it could write again. The same choice once more saves it. */
	unsaved?: true;
}

export interface PendingEnrollment {
	requestId: string;
	deviceName: string;
	requestedAt: string;
	state: "pending" | "approved" | "denied";
	/** Set on approval; the status poll hands it to the phone exactly once. */
	mintedKey?: string;
	/** The paired device that asks to pair again. */
	pairedAs?: string;
	deviceId?: string;
}

function sha256Hex(value: string): string {
	return crypto.createHash("sha256").update(value, "utf8").digest("hex");
}

function hashesEqual(a: string, b: string): boolean {
	const bufferA = Buffer.from(a, "hex");
	const bufferB = Buffer.from(b, "hex");
	if (bufferA.length !== bufferB.length || bufferA.length === 0) return false;
	return crypto.timingSafeEqual(bufferA, bufferB);
}

function cleanedDeviceName(name: unknown): string {
	return String(name ?? "").replace(/[\p{C}]/gu, "").trim().slice(0, 60).trim();
}

function sanitizeDeviceName(name: unknown): string {
	return cleanedDeviceName(name) || "Unnamed device";
}

interface RemoteDevicesLogger {
	info: (msg: string) => void;
	warn: (obj: unknown, msg?: string) => void;
}

export interface RemoteDeviceStore {
	/** Timing-safe key check incl. server-side expiry. Null = not a device. */
	authenticate(key: string): RemoteDeviceRecord | null;
	/** Whether this key was a device's until somebody removed it, since this start: its phone is told so rather than that it was never paired. */
	wasRemoved(key: string): boolean;
	/** Called on each successful device auth: refreshes lastSeen and slides the expiry (throttled persist). */
	touchLastSeen(id: string): void;
	/**
	 * Whether the cookie with this key is due to be sent again: once a day for each key, a phone's own and each of its
	 * home screen apps'. Never for a key that no longer opens anything. A yes counts as sent.
	 */
	cookieDue(key: string): boolean;
	/** The devices that may reach the app. */
	list(): RemoteDevicePublic[];
	/** The same for the person's own list: with those whose removal isn't saved yet, and what else isn't. */
	listAtComputer(): RemoteDevicePublic[];
	/** It is out at once in any case. "unsaved": the disk didn't take it, so a restart would bring it back. Null: no such device. */
	revoke(id: string): "saved" | "unsaved" | null;
	/** Throws where it couldn't be saved. Less access holds until a restart all the same, more doesn't. */
	setCapability(id: string, capability: RemoteDeviceCapability): boolean;
	/** The person's own name for it. False when there is no such device, or nothing is left of the name. */
	rename(id: string, name: unknown): boolean;
	/** Mint a fresh enrollment code; replaces any outstanding one. */
	mintEnrollCode(): { code: string; expiresAt: string };
	/** Kill the outstanding code, every pending approval and every install pass (remote disable does this). */
	invalidateEnrollment(): void;
	/**
	 * The phone's exchange: consumes the code (single-use, even when the
	 * approval is later denied) and parks a pending approval for the computer.
	 * `heldKey`: the key the phone still has. A paired phone that pairs again
	 * stays the one device it is, with a new key, instead of being listed twice.
	 */
	beginExchange(code: string, deviceName: unknown, heldKey?: string): { ok: true; requestId: string } | { ok: false; reason: "invalid_code" };
	pendingApprovals(): Array<{ requestId: string; deviceName: string; requestedAt: string }>;
	/** Returns the new device's id, or null when the request is unknown/expired. */
	approve(requestId: string, capability?: RemoteDeviceCapability): string | null;
	deny(requestId: string): boolean;
	/**
	 * The phone's poll. On approved, returns the minted key EXACTLY ONCE and
	 * scrubs it from memory; later polls see plain approved.
	 */
	exchangeStatus(requestId: string): { state: "pending" | "denied" | "approved" | "unknown"; key?: string };
	/**
	 * A single-use pass with which the app a paired device puts on its home screen signs in as that same device. Null for a
	 * device that is not (or no longer) paired.
	 */
	mintInstallPass(deviceId: string): { code: string; expiresAt: string } | null;
	/** The app's first opening: spends the pass and mints one more key for the device that asked for it. Null for a pass that is unknown, used or expired, or whose device was removed. */
	openWithInstallPass(code: string): { deviceId: string; key: string } | null;
}

export function createRemoteDeviceStore(log: RemoteDevicesLogger): RemoteDeviceStore {
	let devices: RemoteDeviceRecord[] = loadDevices();
	// Enrollment state is in-memory only: a server restart voids outstanding
	// codes and pending approvals (re-scan to retry), which fails safe.
	let enrollCodeHash: string | null = null;
	let enrollCodeExpiresAt = 0;
	const pending = new Map<string, PendingEnrollment & { expiresAt: number }>();
	// In memory only, like the codes above. By the pass's hash: whose it is, and until when.
	const installPasses = new Map<string, { deviceId: string; expiresAt: number }>();
	let lastSeenWriteAt = 0;
	const removedKeys: string[] = [];
	/** Removed, and still in the file, because the disk took no write; and those a later write did take out. */
	let unsaved: RemoteDeviceRecord[] = [];
	const savedLater = new Set<string>();
	/** Those that may only look, and still have full access in the file. */
	const lessUnsaved = new Set<string>();
	// By the key's hash. In memory only: after a restart each phone gets its cookie once more, which costs nothing.
	const cookieSentAt = new Map<string, number>();

	function loadDevices(): RemoteDeviceRecord[] {
		try {
			const parsed = JSON.parse(fs.readFileSync(DEVICES_FILE(), "utf8")) as { devices?: RemoteDeviceRecord[] };
			if (!Array.isArray(parsed?.devices)) return [];
			return parsed.devices
				.filter((d) => d && typeof d.id === "string" && typeof d.keyHash === "string")
				// Capability fails closed: a hand-edited, corrupt, or
				// future-version value that is not exactly "full" loads as
				// read-only, mirroring how a corrupt file loads as no devices.
				.map(({ homeScreenApps, ...d }) => ({
					...d,
					capability: d.capability === "full" ? "full" as const : "read-only" as const,
					...(Array.isArray(homeScreenApps) ? { homeScreenApps: homeScreenApps.filter((app) => typeof app?.keyHash === "string" && typeof app.addedAt === "string") } : {}),
				}));
		} catch (error) {
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
				// A corrupt device file must not take the server down, and it
				// must fail CLOSED: no readable records means no remote access
				// until devices re-enroll.
				log.warn(`remote devices file unreadable (${(error as Error).message}); treating as empty, devices must re-enroll`);
			}
			return [];
		}
	}

	function saveDevices(): void {
		ensureProductAppStateRoot();
		// Whole or not at all: a full disk would otherwise leave an empty list, and every phone would have to pair again.
		writeFileAtomic(DEVICES_FILE(), `${JSON.stringify({ devices }, null, "\t")}\n`, { mode: 0o600 });
		for (const { id } of unsaved) savedLater.add(id);
		unsaved = [];
		lessUnsaved.clear();
	}

	const shown = ({ keyHash: _keyHash, homeScreenApps, ...device }: RemoteDeviceRecord): RemoteDevicePublic => ({ ...device, homeScreenApps: (homeScreenApps ?? []).map((app) => app.addedAt) });

	/** A browser names every phone of a kind alike: a second one gets a number, so the person can tell which one to remove. */
	function freeName(name: string): string {
		const taken = new Set(devices.map((device) => device.name));
		let free = name;
		for (let count = 2; taken.has(free); count++) free = `${name} ${count}`;
		return free;
	}

	function pruneExpired(now: number): void {
		const before = devices.length;
		devices = devices.filter((d) => Date.parse(d.expiresAt) > now);
		if (devices.length !== before) saveDevices();
		for (const [id, entry] of pending) {
			if (entry.expiresAt <= now) pending.delete(id);
		}
		for (const [hash, pass] of installPasses) {
			if (pass.expiresAt <= now) installPasses.delete(hash);
		}
	}

	return {
		authenticate(key: string): RemoteDeviceRecord | null {
			if (!key) return null;
			const now = Date.now();
			pruneExpired(now);
			const candidateHash = sha256Hex(key);
			for (const device of devices) {
				if ([device.keyHash, ...(device.homeScreenApps ?? []).map((app) => app.keyHash)].some((hash) => hashesEqual(candidateHash, hash))) return device;
			}
			return null;
		},

		wasRemoved(key: string): boolean {
			const candidateHash = sha256Hex(key);
			return !!key && removedKeys.some((hash) => hashesEqual(candidateHash, hash));
		},

		touchLastSeen(id: string): void {
			const device = devices.find((d) => d.id === id);
			if (!device) return;
			const now = Date.now();
			device.lastSeenAt = new Date(now).toISOString();
			// Sliding expiry: the deadline moves to a full TTL from this
			// successful auth, so only 30 days of NO use expire a device. The
			// slide always lands in memory (the authenticate() prune reads
			// from there); the disk write below is throttled, and losing at
			// most a throttle window of slide on a crash is harmless.
			device.expiresAt = new Date(now + REMOTE_DEVICE_TTL_MS).toISOString();
			// Throttled: not worth a disk write per request.
			if (now - lastSeenWriteAt > 60_000) {
				lastSeenWriteAt = now;
				try { saveDevices(); } catch (error) {
					log.warn(`remote devices: could not persist last-seen: ${(error as Error).message}`);
				}
			}
		},

		cookieDue(key: string): boolean {
			// Asked as the answer leaves: the device may have been removed, or paired again with a new key, since the request came.
			if (!this.authenticate(key)) return false;
			const now = Date.now();
			for (const [hash, at] of cookieSentAt) if (now - at >= COOKIE_AGAIN_MS) cookieSentAt.delete(hash);
			const keyHash = sha256Hex(key);
			if (cookieSentAt.has(keyHash)) return false;
			cookieSentAt.set(keyHash, now);
			return true;
		},

		list(): RemoteDevicePublic[] {
			pruneExpired(Date.now());
			return devices.map(shown);
		},

		listAtComputer(): RemoteDevicePublic[] {
			return [...this.list().map((device) => (lessUnsaved.has(device.id) ? { ...device, unsaved: true as const } : device)), ...unsaved.map((device) => ({ ...shown(device), removed: true as const }))];
		},

		revoke(id: string): "saved" | "unsaved" | null {
			const gone = devices.find((d) => d.id === id);
			if (gone) {
				devices = devices.filter((d) => d !== gone);
				unsaved.push(gone);
				removedKeys.push(gone.keyHash, ...(gone.homeScreenApps ?? []).map((app) => app.keyHash));
				removedKeys.splice(0, removedKeys.length - REMOVED_KEYS_KEPT);
				for (const [hash, pass] of installPasses) if (pass.deviceId === id) installPasses.delete(hash);
			} else if (!unsaved.some((d) => d.id === id)) return savedLater.has(id) ? "saved" : null;
			try {
				saveDevices();
			} catch (error) {
				log.warn(`remote device ${id} is out, but that could not be saved: ${(error as Error).message}`);
				return "unsaved";
			}
			log.info(`remote device ${id} revoked`);
			return "saved";
		},

		setCapability(id: string, capability: RemoteDeviceCapability): boolean {
			const device = devices.find((d) => d.id === id);
			if (!device) return false;
			const before = device.capability;
			device.capability = capability;
			try {
				saveDevices();
			} catch (error) {
				if (capability === "full") device.capability = before;
				else if (before === "full") lessUnsaved.add(id);
				throw error;
			}
			return true;
		},

		rename(id: string, name: unknown): boolean {
			const device = devices.find((d) => d.id === id);
			const cleaned = cleanedDeviceName(name);
			if (!device || !cleaned) return false;
			device.name = cleaned;
			saveDevices();
			return true;
		},

		mintEnrollCode(): { code: string; expiresAt: string } {
			const code = crypto.randomBytes(32).toString("hex");
			enrollCodeHash = sha256Hex(code);
			enrollCodeExpiresAt = Date.now() + ENROLL_CODE_TTL_MS;
			return { code, expiresAt: new Date(enrollCodeExpiresAt).toISOString() };
		},

		invalidateEnrollment(): void {
			enrollCodeHash = null;
			enrollCodeExpiresAt = 0;
			pending.clear();
			installPasses.clear();
		},

		beginExchange(code: string, deviceName: unknown, heldKey = ""): { ok: true; requestId: string } | { ok: false; reason: "invalid_code" } {
			const now = Date.now();
			pruneExpired(now);
			if (!enrollCodeHash || now > enrollCodeExpiresAt || !code) return { ok: false, reason: "invalid_code" };
			if (!hashesEqual(sha256Hex(code), enrollCodeHash)) return { ok: false, reason: "invalid_code" };
			// Single use: the code dies on its first successful exchange, even
			// if the approval is later denied. A denial means re-mint.
			enrollCodeHash = null;
			enrollCodeExpiresAt = 0;
			const requestId = crypto.randomBytes(16).toString("hex");
			const pairedAs = this.authenticate(heldKey);
			pending.set(requestId, {
				requestId,
				deviceName: pairedAs?.name ?? sanitizeDeviceName(deviceName),
				...(pairedAs ? { pairedAs: pairedAs.id } : {}),
				requestedAt: new Date(now).toISOString(),
				state: "pending",
				expiresAt: now + ENROLL_CODE_TTL_MS,
			});
			return { ok: true, requestId };
		},

		pendingApprovals(): Array<{ requestId: string; deviceName: string; requestedAt: string }> {
			pruneExpired(Date.now());
			return [...pending.values()].filter((p) => p.state === "pending").map(({ requestId, deviceName, requestedAt }) => ({ requestId, deviceName, requestedAt }));
		},

		approve(requestId: string, capability: RemoteDeviceCapability = "full"): string | null {
			const entry = pending.get(requestId);
			if (!entry || entry.state !== "pending") return null;
			const key = crypto.randomBytes(32).toString("hex");
			const now = Date.now();
			// Its own list entry, name and home screen apps; the key it had stops counting.
			const known = devices.find((d) => d.id === entry.pairedAs), before = known && { ...known };
			const device: RemoteDeviceRecord = known ? Object.assign(known, { capability, keyHash: sha256Hex(key), lastSeenAt: new Date(now).toISOString(), expiresAt: new Date(now + REMOTE_DEVICE_TTL_MS).toISOString() }) : {
				id: crypto.randomBytes(8).toString("hex"),
				name: freeName(entry.deviceName),
				capability,
				keyHash: sha256Hex(key),
				createdAt: new Date(now).toISOString(),
				lastSeenAt: new Date(now).toISOString(),
				expiresAt: new Date(now + REMOTE_DEVICE_TTL_MS).toISOString(),
			};
			if (!known) devices.push(device);
			try {
				saveDevices();
			} catch (error) {
				// Nothing was approved, and the request still waits: a new phone isn't one yet, and a paired one is as it was, with the rights it had.
				if (before) Object.assign(device, before);
				else devices = devices.filter((d) => d !== device);
				throw error;
			}
			entry.state = "approved";
			entry.mintedKey = key;
			entry.deviceId = device.id;
			// By its id alone: the name is the person's own words, or what the phone says of itself.
			log.info(`remote device ${device.id} approved`);
			return device.id;
		},

		deny(requestId: string): boolean {
			const entry = pending.get(requestId);
			if (!entry || entry.state !== "pending") return false;
			entry.state = "denied";
			return true;
		},

		exchangeStatus(requestId: string): { state: "pending" | "denied" | "approved" | "unknown"; key?: string } {
			pruneExpired(Date.now());
			const entry = pending.get(requestId);
			if (!entry) return { state: "unknown" };
			if (entry.state !== "approved") return { state: entry.state };
			// Hand the key over exactly once, then scrub it from memory: a
			// later poll (or anything that snapshots the pending map) never
			// sees it again.
			const key = entry.mintedKey;
			entry.mintedKey = undefined;
			if (!key) return { state: "approved" };
			return { state: "approved", key };
		},

		mintInstallPass(deviceId: string): { code: string; expiresAt: string } | null {
			const now = Date.now();
			pruneExpired(now);
			if (!devices.some((d) => d.id === deviceId)) return null;
			const mine = [...installPasses].filter(([, pass]) => pass.deviceId === deviceId);
			for (const [hash] of mine.slice(0, Math.max(0, mine.length - INSTALLS_PER_DEVICE + 1))) installPasses.delete(hash);
			const code = crypto.randomBytes(32).toString("hex");
			const expiresAt = now + INSTALL_PASS_TTL_MS;
			installPasses.set(sha256Hex(code), { deviceId, expiresAt });
			return { code, expiresAt: new Date(expiresAt).toISOString() };
		},

		openWithInstallPass(code: string): { deviceId: string; key: string } | null {
			pruneExpired(Date.now());
			const candidateHash = sha256Hex(code);
			const found = [...installPasses].find(([hash]) => hashesEqual(candidateHash, hash));
			if (!found) return null;
			installPasses.delete(found[0]);
			const device = devices.find((d) => d.id === found[1].deviceId);
			if (!device) return null;
			const key = crypto.randomBytes(32).toString("hex");
			device.homeScreenApps = [...(device.homeScreenApps ?? []), { keyHash: sha256Hex(key), addedAt: new Date(Date.now()).toISOString() }].slice(-INSTALLS_PER_DEVICE);
			saveDevices();
			log.info(`remote device ${device.id} opened its home screen app`);
			return { deviceId: device.id, key };
		},
	};
}
