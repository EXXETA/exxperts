import type { FastifyRequest } from "fastify";
import { app } from "../server-app.js";
import { addPhone, phoneNoticesAfter, phoneNoticesOffered, phoneNoticesView, removePhone, switchPhoneNotices } from "./phone-notices.js";
import { readPushAddress } from "./web-push.js";

/** The paired phone a request comes from; none at the computer itself. */
const phoneOf = (req: FastifyRequest): string | undefined => (req as { exxRemoteDevice?: { id?: string } }).exxRemoteDevice?.id;
const NOT_A_PHONE = { error: "Only a paired phone can ask for notifications." };

app.get("/api/phone/notifications", async (req) => phoneNoticesView(phoneOf(req)));

// The computer's switch (remote-route-policy.ts keeps every phone off it): from here on this computer calls a push service.
app.put("/api/phone/notifications", async (req, reply) => {
	const on = (req.body as { on?: unknown } | undefined)?.on;
	if (typeof on !== "boolean") return reply.code(400).send({ error: "on must be true or false" });
	if (!phoneNoticesOffered()) return reply.code(404).send({ error: "Not found" });
	switchPhoneNotices(on);
	return phoneNoticesView();
});

app.put("/api/phone/notifications/address", async (req, reply) => {
	const phone = phoneOf(req);
	if (!phone) return reply.code(404).send(NOT_A_PHONE);
	const address = readPushAddress(req.body);
	if (!address) return reply.code(400).send({ error: "This browser's notifications aren't supported." });
	const outcome = await addPhone(phone, address);
	if (outcome === "off") return reply.code(409).send({ error: "Notifications are switched off at the computer." });
	if (outcome === "not reached") return reply.code(502).send({ error: "Your computer couldn't reach this phone's notification service. Check its internet connection, then try again." });
	return phoneNoticesView(phone);
});

app.delete("/api/phone/notifications/address", async (req, reply) => {
	const phone = phoneOf(req);
	if (!phone) return reply.code(404).send(NOT_A_PHONE);
	removePhone(phone);
	return phoneNoticesView(phone);
});

/** What the phone was woken for: read by its service worker (phone-sw.js), over the tunnel. */
app.get("/api/phone/notices", async (req, reply) => {
	const phone = phoneOf(req);
	if (!phone) return reply.code(404).send(NOT_A_PHONE);
	return phoneNoticesAfter(phone, Math.max(0, Number((req.query as { after?: unknown }).after) || 0));
});
