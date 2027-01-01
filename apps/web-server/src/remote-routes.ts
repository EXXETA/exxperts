import type { FastifyReply, FastifyRequest } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { computerClock } from "./computer-clock.js";
import { dataMark } from "./data-mark.js";
import { isValidPersistentAgentId, listPersistentAgents, PERSISTENT_AGENTS_ROOT, validatePersistentAgentId } from "./persistent-agents.js";
import { readPersistentRoomDefaultCapabilityPolicy, persistentRoomCapabilityPolicyView } from "./persistent-room-workspace-policy.js";
import { listTaskLedgerRecords } from "./persistent-room-task-ledger.js";
import { isRemoteTestModeEnabled } from "./remote-mode.js";
import { classifyRemoteRoute } from "./remote-route-policy.js";
import { qrMatrixFor } from "./remote-qr.js";
import { HOME_SCREEN_SCRIPT, homeScreenManifest, homeScreenPage, pairingPage, PAIRING_SCRIPT } from "./phone/pairing-pages.js";
import { removePhone } from "./phone/phone-notices.js";
import { holdPhoneWordsAway } from "./room-live-sessions.js";
import { serverHooks, isSharedServer } from "./server-hooks.js";
import { app, PORT } from "./server-app.js";
import { stateProfileRealHome, stateProfiles } from "./server-install-root.js";
import { ARTIFACT_SECURITY_HEADERS, cookieValue, enrollBeginLimiter, enrollStatusLimiter, refuseRemoteAdminFromTunnel, registeredRouteInventory, REMOTE_DEVICE_COOKIE_MAX_AGE_S, REMOTE_DEVICE_COOKIE_NAME, remoteAudit, remoteDeviceOf, remoteDevices, remoteMode, remoteRoomExposure, staticSecurityHeadersFor } from "./request-checks.js";

app.get("/api/remote/status", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	return { ...remoteMode.status(), ...(remoteRoomExposure.listLost() ? { roomListLost: true } : {}) };
});

app.post("/api/remote/enable", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const result = await remoteMode.enable();
	if (!result.ok) return reply.code(result.code === "no_tunnel_address" ? 412 : result.code === "switched_off" ? 409 : 500).send({ error: result.error, code: result.code });
	remoteAudit("remote_enabled");
	return { ok: true, address: result.address, status: remoteMode.status() };
});

app.post("/api/remote/disable", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	// Disable also kills any outstanding pairing code and pending approvals:
	// "off" means nothing about remote stays actionable.
	remoteDevices.invalidateEnrollment();
	await remoteMode.disable();
	remoteAudit("remote_disabled");
	return { ok: true, status: remoteMode.status() };
});

// Keep-awake preference (loopback only, like all remote admin): whether
// this computer holds a system-sleep assertion while remote access is on.
// The audit line is written only when the stored value actually changed.
app.post("/api/remote/keep-awake", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const value = (req.body as Record<string, unknown> | undefined)?.keepAwake;
	if (typeof value !== "boolean") {
		return reply.code(400).send({ error: "keepAwake must be true or false", code: "remote_bad_keep_awake" });
	}
	if (remoteMode.setKeepAwake(value)) remoteAudit(value ? "keepawake_enabled" : "keepawake_disabled");
	return { ok: true, status: remoteMode.status() };
});

// Test hook (smokes only, gated on the same env var that fakes the tailnet
// address): runs the shared failure path as if the address vanished, so the
// resilience smoke can assert that remote degrades to off while loopback
// keeps serving.
app.post("/api/remote/test/drop-listener", async (req, reply) => {
	if (!isRemoteTestModeEnabled()) return reply.code(404).send({ error: "not found" });
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	remoteMode.simulateAddressLoss();
	return { ok: true, status: remoteMode.status() };
});

// Test hook (smokes only): force one watcher tick so the address-returns
// rebind can be asserted without waiting out the 30s interval.
app.post("/api/remote/test/recheck", async (req, reply) => {
	if (!isRemoteTestModeEnabled()) return reply.code(404).send({ error: "not found" });
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	remoteMode.simulateRecheck();
	return { ok: true, status: remoteMode.status() };
});

// Device administration (loopback only, like all remote admin): the list the
// Settings mirror renders, per-device revocation that force-closes the
// device's live sockets, and capability changes that do the same so a
// downgrade takes effect immediately instead of at the next reconnect.
app.get("/api/remote/devices", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	return { devices: remoteDevices.listAtComputer() };
});

app.post("/api/remote/devices/revoke", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const id = String((req.body as Record<string, unknown> | undefined)?.id ?? "");
	const gone = remoteDevices.revoke(id);
	if (!gone) return reply.code(404).send({ error: "No such device.", code: "remote_device_not_found" });
	// Whatever the disk does, its connections end now.
	holdPhoneWordsAway();
	remoteMode.closeDeviceSockets(id);
	remoteAudit("device_revoked", { deviceId: id });
	// 507 and not 500: a full disk's own answer (full-disk-answers.ts) would say that nothing was done.
	if (gone === "unsaved") return reply.code(507).send({ error: "This phone is signed out, but that couldn't be saved, so it could come back after a restart. Make some room on the disk and remove it once more.", code: "remote_removal_unsaved" });
	removePhone(id);
	return { ok: true, devices: remoteDevices.listAtComputer() };
});

app.post("/api/remote/devices/capability", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const body = (req.body ?? {}) as Record<string, unknown>;
	const id = String(body.id ?? "");
	const capability = String(body.capability ?? "");
	if (capability !== "full" && capability !== "read-only") {
		return reply.code(400).send({ error: "capability must be full or read-only", code: "remote_bad_capability" });
	}
	let saved = true;
	try {
		if (!remoteDevices.setCapability(id, capability)) return reply.code(404).send({ error: "No such device.", code: "remote_device_not_found" });
	} catch (error) {
		if (capability === "full") throw error;
		saved = false;
	}
	holdPhoneWordsAway();
	remoteMode.closeDeviceSockets(id);
	remoteAudit("device_capability_changed", { deviceId: id, capability });
	if (!saved) return reply.code(507).send({ error: "This phone may only look now, but that couldn't be saved, so it could write again after a restart. Make some room on the disk and set it once more.", code: "remote_access_unsaved" });
	return { ok: true, devices: remoteDevices.listAtComputer() };
});

// The person's own name for a device, for the lists at the computer: it changes no right and ends no session.
app.post("/api/remote/devices/rename", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const body = (req.body ?? {}) as Record<string, unknown>;
	const id = String(body.id ?? "");
	if (!remoteDevices.list().some((device) => device.id === id)) return reply.code(404).send({ error: "This phone isn't paired any more.", code: "remote_device_not_found" });
	if (!remoteDevices.rename(id, body.name)) return reply.code(400).send({ error: "Give the phone a name.", code: "remote_bad_name" });
	return { ok: true, devices: remoteDevices.listAtComputer() };
});

// Enrollment, computer side (loopback only): mint the single-use code the QR
// carries, list pending approvals, approve or deny. The code is random and
// unrelated to the master token; minting a new one replaces any outstanding
// one.
app.post("/api/remote/enroll-code", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const status = remoteMode.status();
	if (!status.enabled || !status.address) {
		return reply.code(412).send({ error: "Remote mode is not serving; enable it first.", code: "remote_not_serving" });
	}
	const minted = remoteDevices.mintEnrollCode();
	remoteAudit("enroll_code_minted");
	// Under https the QR flips from address-primary to name-primary: the
	// certificate carries a DNS SAN only (no public CA validates CGNAT
	// space), so the MagicDNS name is the address that gets the padlock.
	const host = status.scheme === "https" && status.dnsName ? status.dnsName : status.address.includes(":") ? `[${status.address}]` : status.address;
	const url = `${status.scheme ?? "http"}://${host}:${PORT}/remote/enroll?code=${minted.code}`;
	// The matrix rides along for the Settings page, which renders it as an
	// SVG; the CLI keeps drawing its own terminal QR from the same url. A
	// null matrix (encoder unavailable) is simply omitted: the page falls
	// back to showing the URL, which is the mechanism anyway.
	const matrix = qrMatrixFor(url);
	return { ok: true, url, ...(matrix ? { matrix } : {}), expiresAt: minted.expiresAt };
});

app.get("/api/remote/enroll-pending", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	return { pending: remoteDevices.pendingApprovals() };
});

app.post("/api/remote/enroll-approve", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const body = (req.body ?? {}) as Record<string, unknown>;
	const capability = body.capability === "read-only" ? "read-only" : "full";
	const approvedDeviceId = remoteDevices.approve(String(body.requestId ?? ""), capability);
	if (!approvedDeviceId) {
		return reply.code(404).send({ error: "No such pending pairing request.", code: "remote_enroll_not_found" });
	}
	// A phone that paired again is the device it was, with this press's rights: what it had open ends with its old key.
	remoteMode.closeDeviceSockets(approvedDeviceId);
	remoteAudit("enroll_approved", { deviceId: approvedDeviceId, capability });
	return { ok: true, devices: remoteDevices.listAtComputer() };
});

app.post("/api/remote/enroll-deny", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	if (!remoteDevices.deny(String((req.body as Record<string, unknown> | undefined)?.requestId ?? ""))) {
		return reply.code(404).send({ error: "No such pending pairing request.", code: "remote_enroll_not_found" });
	}
	remoteAudit("enroll_denied");
	return { ok: true };
});

// Enrollment, phone side (tunnel only; on the loopback listener these routes
// answer with Fastify's own not-found so the loopback surface is unchanged).
// The guard's tunnel branch lets exactly these paths through pre-auth; they
// rate-limit and validate here. After a refusal each handler gives the reply
// back: an async handler that returns nothing after callNotFound makes Fastify
// answer a second time, and its warning prints the raw address, a pairing
// code or request id included.
function refuseEnrollOutsideTunnel(req: any, reply: any): boolean {
	if (!remoteMode.isRemoteSocket(req.raw?.socket)) {
		reply.callNotFound();
		return true;
	}
	return false;
}

// A device's key as an HttpOnly cookie. Max-Age is a hint; the record's
// server-side expiry decides. Secure rides along whenever the transport is TLS
// (read off the actual socket, not configuration), so on the https listener
// the key can never be replayed over a plain-http downgrade.
function setDeviceCookie(req: FastifyRequest, reply: FastifyReply, key: string): void {
	const secure = (req.raw.socket as { encrypted?: boolean }).encrypted === true ? "; Secure" : "";
	reply.header("set-cookie", `${REMOTE_DEVICE_COOKIE_NAME}=${key}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${REMOTE_DEVICE_COOKIE_MAX_AGE_S}${secure}`);
}

const queryCode = (req: FastifyRequest): string => String((req.query as Record<string, unknown> | undefined)?.code ?? "");

app.get("/remote/enroll", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	if (!enrollBeginLimiter()) {
		remoteAudit("rate_limited", { path: "/remote/enroll" });
		return reply.code(429).send({ error: "Too many pairing attempts. Wait a minute and scan again.", code: "remote_rate_limited" });
	}
	return reply.headers(staticSecurityHeadersFor(req)).type("text/html; charset=utf-8").send(pairingPage({ paired: remoteDeviceOf(req) !== null }));
});

app.get("/remote/enroll.js", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	return reply.headers(staticSecurityHeadersFor(req)).type("application/javascript; charset=utf-8").send(PAIRING_SCRIPT);
});

app.post("/remote/enroll/exchange", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	if (!enrollBeginLimiter()) {
		app.log.warn({ listener: "tunnel" }, "enroll exchange rate limited");
		remoteAudit("rate_limited", { path: "/remote/enroll/exchange" });
		return reply.code(429).send({ error: "Too many pairing attempts. Wait a minute and scan again.", code: "remote_rate_limited" });
	}
	const body = (req.body ?? {}) as Record<string, unknown>;
	const result = remoteDevices.beginExchange(String(body.code ?? ""), body.name, cookieValue(req.headers.cookie, REMOTE_DEVICE_COOKIE_NAME));
	if (!result.ok) {
		// Redacted on purpose: never log code material, only the outcome.
		app.log.warn({ listener: "tunnel" }, "enroll exchange with invalid or expired code");
		remoteAudit("enroll_exchange_invalid");
		return reply.code(403).send({ error: "This pairing code is not valid.", code: "remote_enroll_invalid_code" });
	}
	// The device name is user-controlled input; it is sanitized by the store
	// and shown in the approval list, not echoed into logs or the audit file.
	app.log.info("remote pairing requested; approve or deny on the computer");
	remoteAudit("enroll_requested");
	return { ok: true, requestId: result.requestId };
});

app.get("/remote/enroll/status", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	if (!enrollStatusLimiter()) {
		remoteAudit("rate_limited", { path: "/remote/enroll/status" });
		return reply.code(429).send({ error: "Too many attempts. Wait a minute.", code: "remote_rate_limited" });
	}
	const requestId = String((req.query as Record<string, unknown> | undefined)?.requestId ?? "");
	const status = remoteDevices.exchangeStatus(requestId);
	if (status.state === "approved" && status.key) {
		// The one moment the device key crosses the wire: on the poll
		// response, over the encrypted tunnel, exactly once.
		setDeviceCookie(req, reply, status.key);
	}
	return { state: status.state };
});

// The app on a phone's home screen. An iPhone gives it cookies apart from
// Safari's, so a phone paired in Safari would open it unpaired. The paired
// device therefore asks for a pass (its own key is the only way to get one),
// puts the page that carries it on the home screen, and the app's first
// opening trades the pass for one more key of the same device: no new device,
// no new right, and gone with it. Any capability may ask, since it widens
// nothing.
app.post("/api/remote/install-pass", async (req, reply) => {
	const device = (req as any).exxRemoteDevice as { id: string } | undefined;
	const pass = device ? remoteDevices.mintInstallPass(device.id) : null;
	if (!device || !pass) return reply.code(404).send({ error: "not found" });
	remoteAudit("install_pass_minted", { deviceId: device.id });
	return { url: `/remote/open?code=${pass.code}`, expiresAt: pass.expiresAt };
});

app.get("/remote/open", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	const paired = remoteDeviceOf(req) !== null;
	// Every later start of the app comes here too: it goes straight on.
	if (paired && (req.query as Record<string, unknown> | undefined)?.app === "1") return reply.header("cache-control", "no-store").redirect("/", 302);
	return reply.headers(staticSecurityHeadersFor(req)).header("cache-control", "no-store").type("text/html; charset=utf-8").send(homeScreenPage({ code: queryCode(req), paired }));
});

app.get("/remote/open.js", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	return reply.headers(staticSecurityHeadersFor(req)).type("application/javascript; charset=utf-8").send(HOME_SCREEN_SCRIPT);
});

// Says nothing about the pass it is given: it only puts it where the phone looks for the app's start.
app.get("/remote/open/app.webmanifest", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	return reply.headers(staticSecurityHeadersFor(req)).header("cache-control", "no-store").type("application/manifest+json; charset=utf-8").send(homeScreenManifest(queryCode(req)));
});

app.post("/remote/open/exchange", async (req, reply) => {
	if (refuseEnrollOutsideTunnel(req, reply)) return reply;
	// A browser that already is a paired device stays that one, and the pass is not used up.
	if (remoteDeviceOf(req)) return { ok: true };
	if (!enrollBeginLimiter()) {
		remoteAudit("rate_limited", { path: "/remote/open/exchange" });
		return reply.code(429).send({ error: "Too many attempts. Wait a minute.", code: "remote_rate_limited" });
	}
	const opened = remoteDevices.openWithInstallPass(String(((req.body ?? {}) as Record<string, unknown>).code ?? ""));
	if (!opened) {
		app.log.warn({ listener: "tunnel" }, "home screen app opened with an invalid or expired pass");
		remoteAudit("install_pass_invalid");
		return reply.code(403).send({ error: "This link no longer works.", code: "remote_install_invalid_pass" });
	}
	setDeviceCookie(req, reply, opened.key);
	remoteAudit("install_opened", { deviceId: opened.deviceId });
	return { ok: true };
});

app.addHook("onClose", async () => {
	await remoteMode.stop();
});

// A shared-server entry's client-context (server-hooks.ts; none on the desktop): it may add to the local answer.
const clientContext = serverHooks().clientContext ?? ((_req, _reply, base) => base);

// Read as the server starts, so the first page has it.
app.addHook("onReady", async () => { computerClock(); });

// What kind of client is this connection? The web-ui asks once at boot and
// hides host-local affordances (native folder picker, save-to-disk) for
// remote devices. Purely cosmetic: the server enforces regardless.
app.get("/api/remote/client-context", async (req, reply) => {
	const device = (req as any).exxRemoteDevice as { capability?: string; name?: string } | undefined;
	const sharedServer = isSharedServer();
	// What the browser keeps for this data alone, and whether there is other data here it could be of (data-mark.ts).
	const mark = sharedServer ? null : dataMark();
	const data = mark ? { data: mark, ...(stateProfiles.listProfiles(stateProfileRealHome()).length === 0 ? { onlyData: true } : {}) } : {};
	if (!device) {
		const clock = sharedServer ? null : computerClock();
		return clientContext(req, reply, { remote: false, capability: "full", sharedServer, ...(clock ? { clock } : {}), ...data });
	}
	// Its own name, as the computer lists it: the person sees which row there is this phone.
	return { remote: true, capability: device.capability === "full" ? "full" : "read-only", sharedServer, ...(device.name ? { deviceName: device.name } : {}), ...data };
});

// Per-room exposure admin (loopback only). Every room is remotely reachable
// by default; the user can hide any room from remote devices. The write path
// living here, behind refuseRemoteAdminFromTunnel, is what makes "a phone
// can never widen its own access" structural.
app.get("/api/remote/rooms", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	return {
		rooms: listPersistentAgents("every room").map((agent) => {
			const defaultPolicy = readPersistentRoomDefaultCapabilityPolicy(agent.id);
			const policyView = defaultPolicy ? persistentRoomCapabilityPolicyView(defaultPolicy) : null;
			return {
				id: agent.id,
				displayName: agent.displayName || agent.id,
				exposed: !remoteRoomExposure.isHidden(agent.id),
				// The Settings page flags rooms that can reach the computer: such a
				// room is still exposable by default (the user's own devices, full
				// capability by design), but the flags keep the reach visible.
				bashEnabled: policyView?.bashEnabled === true,
				writeEnabled: policyView?.writeEnabled === true,
			};
		}),
		hidden: [...remoteRoomExposure.hiddenRooms()].sort(),
	};
});

app.post("/api/remote/rooms/exposure", async (req, reply) => {
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	const body = (req.body ?? {}) as Record<string, unknown>;
	const id = String(body.id ?? "").trim();
	if (!id) return reply.code(400).send({ error: "id is required", code: "remote_bad_room" });
	try {
		remoteRoomExposure.setExposed(id, body.exposed === true);
	} finally {
		// A device already in the room keeps no way into it: a waiting read or an open connection is cut, and the door
		// refuses the hidden room when the device dials again. A change waiting for the save lock checks again itself.
		// Also when the disk refused the hide: it holds until the next start all the same.
		if (body.exposed !== true) {
			holdPhoneWordsAway();
			remoteMode.closeAllDeviceSockets();
		}
	}
	return { ok: true, hidden: [...remoteRoomExposure.hiddenRooms()].sort() };
});

// Test hook (smokes only): the live route table with each route's remote
// classification, so the coverage smoke can assert the policy is total.
app.get("/api/remote/test/routes", async (req, reply) => {
	if (!isRemoteTestModeEnabled()) return reply.code(404).send({ error: "not found" });
	if (refuseRemoteAdminFromTunnel(req, reply)) return;
	return {
		routes: registeredRouteInventory.map((route) => ({ ...route, class: classifyRemoteRoute(route.method, route.url) })),
	};
});

// Remote-device enforcement, after routing so the matched route pattern is
// known. Three layers, all fail-closed:
// 1. Route class: unclassified refuses; "local" is the computer's own
//    surface; "write" needs a full-capability device. Capability is read
//    from the device record on every request, and anything that is not
//    exactly "full" is treated as read-only.
// 2. Per-room exposure on room-keyed routes: a hidden room and a nonexistent
//    one get the same answer here, status, body and headers, before any
//    handler runs, so remote devices cannot distinguish hidden from absent,
//    whatever a handler checks before it looks for the room. A route whose own
//    answer to a missing room is not the usual one names it in its config
//    (missingRoom), so a device is answered as the route would answer it.
//    Only a room id already in the one form the routes read passes: the
//    routes trim it (validatePersistentAgentId), so any other spelling of a
//    hidden room would reach it past this check.
// 3. Task artifacts: an artifact belonging to a hidden room's task is not
//    found, closing the taskId side channel.
// A room's words never sit in an HTTP cache (the desktop's, a phone's): a Forget leaves no copy behind.
app.addHook("onSend", async (req, reply, payload) => {
	if (req.url.startsWith("/api/") && !reply.hasHeader("cache-control")) reply.header("cache-control", "no-store");
	return payload;
});

// A phone in use stays paired: the browser drops its cookie a month after it got it, however often it is used, while the
// key itself lasts a month from its last use. So a device the checks let in gets the same key again once a day, and only
// on an answer nothing may keep, since it carries the key.
app.addHook("onSend", async (req, reply, payload) => {
	if (!(req as any).exxRemoteDevice || !req.url.startsWith("/api/") || reply.getHeader("cache-control") !== "no-store" || reply.hasHeader("set-cookie")) return payload;
	const key = cookieValue(req.headers.cookie, REMOTE_DEVICE_COOKIE_NAME);
	if (remoteDevices.cookieDue(key)) setDeviceCookie(req, reply, key);
	return payload;
});

/** Whether a room id is valid and already spelled as the routes read it, so the exposure check and the route see one room. */
function isCanonicalRoomId(id: string): boolean {
	return isValidPersistentAgentId(id) && validatePersistentAgentId(id) === id;
}

app.addHook("preHandler", async (req, reply) => {
	const device = (req as any).exxRemoteDevice as { capability?: string } | undefined;
	if (!device) return;
	const routeUrl = String((req as any).routeOptions?.url ?? (req as any).routerPath ?? "");
	const routeClass = classifyRemoteRoute(req.method, routeUrl);
	if (routeClass === null) {
		app.log.warn({ route: `${req.method} ${routeUrl}` }, "remote device reached an unclassified route; refusing");
		return reply.code(403).send({ error: "This action is not available remotely.", code: "remote_unclassified_route" });
	}
	if (routeClass === "local") {
		return reply.code(403).send({ error: "This action is only available on the computer running exxperts.", code: "remote_local_only" });
	}
	if (routeClass === "write" && device.capability !== "full") {
		return reply.code(403).send({ error: "This device is set to viewing only. Change it on the computer to interact remotely.", code: "remote_read_only" });
	}
	const params = (req.params ?? {}) as Record<string, string>;
	const roomParam = routeUrl.startsWith("/api/persistent-agents/:id") ? "id" : routeUrl.startsWith("/api/persistent-agents/:targetId") ? "targetId" : null;
	if (roomParam) {
		const id = String(params[roomParam] ?? "");
		// A room that isn't there is refused here too, so a handler that reads
		// its input before it looks for the room never answers a missing room
		// differently from a hidden one.
		if (!isCanonicalRoomId(id) || remoteRoomExposure.isHidden(id) || !fs.existsSync(path.join(PERSISTENT_AGENTS_ROOT, id))) {
			// The answer a nonexistent room gets on this route: the route's own
			// when its config names one, else the usual not-found, naming the room
			// as the route reads it, so every spelling of one room answers alike.
			return req.routeOptions.config.missingRoom?.(reply) ?? reply.code(404).send({ error: `persistent agent not found: ${id.trim()}` });
		}
	} else if (routeUrl.startsWith("/api/artifacts/:taskId") && remoteRoomExposure.hiddenRooms().size > 0) {
		const taskId = String(params.taskId ?? "");
		for (const roomId of remoteRoomExposure.hiddenRooms()) {
			let owned = false;
			try {
				owned = listTaskLedgerRecords(roomId).some((record) => record.taskId === taskId);
			} catch {
				// An unreadable hidden-room ledger must not grant access.
				owned = true;
			}
			if (owned) return reply.headers(ARTIFACT_SECURITY_HEADERS).code(404).send({ error: "Artifact not found." });
		}
	}
});
