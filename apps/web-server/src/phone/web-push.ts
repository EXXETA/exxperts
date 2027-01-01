import crypto from "node:crypto";

/**
 * Wakes a phone through the push service of its browser's maker (Web Push: RFC 8030, 8291 and 8292). What goes through
 * that service is one fixed word, encrypted for the phone: no room, no name, no question. The phone reads those from
 * this computer itself (phone-notices.ts).
 */

export interface PushAddress {
	endpoint: string;
	p256dh: string;
	auth: string;
}

export interface PushKeys {
	/** The public key as a browser takes it: 65 raw bytes, base64url. */
	publicKey: string;
	privateKey: crypto.JsonWebKey;
}

/** All that is ever sent: the phone's page looks for nothing in it. */
const WAKE = Buffer.from('{"wake":1}');
/** Whom a push service may write to about these messages; it asks for an address, and a person's own is not given. */
const CONTACT = "https://github.com/EXXETA/exxperts";
const SEND_WITHIN_MS = 15_000;
const KEPT_FOR_S = 12 * 60 * 60;

/**
 * The push services of the browsers people have on a phone. The address comes from the phone, so a list keeps it from
 * making this computer call anything else.
 */
const PUSH_SERVICES: readonly RegExp[] = [/^fcm\.googleapis\.com$/, /^(?:[a-z0-9-]+\.)*push\.apple\.com$/, /^(?:[a-z0-9-]+\.)*push\.services\.mozilla\.com$/, /^(?:[a-z0-9-]+\.)+notify\.windows\.com$/];
/** Smokes only: one more place that counts as a push service. */
const TEST_SERVICE = String(process.env.EXXPERTS_PHONE_TEST_PUSH ?? "").trim();

const raw = (value: string): Buffer => Buffer.from(value, "base64url");

/** The address a phone gave, once it is one: a known push service over https, with keys of the right size. */
export function readPushAddress(value: unknown): PushAddress | null {
	const { endpoint, keys } = (value ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
	if (typeof endpoint !== "string" || endpoint.length > 2_000 || typeof keys?.p256dh !== "string" || typeof keys.auth !== "string") return null;
	let url: URL;
	try { url = new URL(endpoint); } catch { return null; }
	const known = TEST_SERVICE ? url.origin === TEST_SERVICE : url.protocol === "https:" && url.port === "" && PUSH_SERVICES.some((service) => service.test(url.hostname));
	if (!known || url.username || url.password) return null;
	const point = raw(keys.p256dh);
	if (point.length !== 65 || point[0] !== 4 || raw(keys.auth).length !== 16) return null;
	return { endpoint: url.href, p256dh: keys.p256dh, auth: keys.auth };
}

export function newPushKeys(): PushKeys {
	const { privateKey } = crypto.generateKeyPairSync("ec", { namedCurve: "P-256" });
	const jwk = privateKey.export({ format: "jwk" });
	return { publicKey: Buffer.concat([Buffer.from([4]), raw(String(jwk.x)), raw(String(jwk.y))]).toString("base64url"), privateKey: jwk };
}

const hkdf = (secret: Buffer, salt: Buffer, info: Buffer, length: number): Buffer => Buffer.from(crypto.hkdfSync("sha256", secret, salt, info, length));

/** `words` encrypted for the phone alone, as one aes128gcm record. `fixed` is for the standard's own example in the smoke. */
export function sealForPhone(words: Buffer, to: Pick<PushAddress, "p256dh" | "auth">, fixed?: { privateKey: Buffer; salt: Buffer }): Buffer {
	const mine = crypto.createECDH("prime256v1");
	if (fixed) mine.setPrivateKey(fixed.privateKey);
	else mine.generateKeys();
	const theirs = raw(to.p256dh);
	const salt = fixed?.salt ?? crypto.randomBytes(16);
	const secret = hkdf(mine.computeSecret(theirs), raw(to.auth), Buffer.concat([Buffer.from("WebPush: info\0"), theirs, mine.getPublicKey()]), 32);
	const cipher = crypto.createCipheriv("aes-128-gcm", hkdf(secret, salt, Buffer.from("Content-Encoding: aes128gcm\0"), 16), hkdf(secret, salt, Buffer.from("Content-Encoding: nonce\0"), 12));
	const size = Buffer.alloc(4);
	size.writeUInt32BE(4096);
	// 2 ends the last record; there is only one.
	return Buffer.concat([salt, size, Buffer.from([65]), mine.getPublicKey(), cipher.update(Buffer.concat([words, Buffer.from([2])])), cipher.final(), cipher.getAuthTag()]);
}

/** Says who sends: a token for that push service alone, signed with this computer's key. */
export function pushToken(endpoint: string, keys: PushKeys, now = Date.now()): string {
	const part = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const claims = `${part({ typ: "JWT", alg: "ES256" })}.${part({ aud: new URL(endpoint).origin, exp: Math.floor(now / 1000) + KEPT_FOR_S, sub: CONTACT })}`;
	const signature = crypto.sign("sha256", Buffer.from(claims), { key: crypto.createPrivateKey({ key: keys.privateKey, format: "jwk" }), dsaEncoding: "ieee-p1363" });
	return `vapid t=${claims}.${signature.toString("base64url")}, k=${keys.publicKey}`;
}

/**
 * "gone": the phone took its permission back or removed the app, so the address is of no more use. "not now": it surely
 * wasn't taken, and may be a little later. Where it may have been, as when the answer got lost, it is "failed": sent once
 * more, the phone could be woken twice for one thing.
 */
export type WakeOutcome = "sent" | "gone" | "not now" | "failed";
/** The push service was never reached: the computer is offline, or nobody answers there. */
const NEVER_REACHED = new Set(["EAI_AGAIN", "ECONNREFUSED", "EHOSTUNREACH", "ENETDOWN", "ENETUNREACH", "ENOTFOUND", "UND_ERR_CONNECT_TIMEOUT"]);

export async function wakePhone(to: PushAddress, keys: PushKeys): Promise<{ outcome: WakeOutcome; status?: number }> {
	try {
		const answer = await fetch(to.endpoint, {
			method: "POST",
			headers: { authorization: pushToken(to.endpoint, keys), "content-encoding": "aes128gcm", "content-type": "application/octet-stream", ttl: String(KEPT_FOR_S), urgency: "high" },
			body: new Uint8Array(sealForPhone(WAKE, to)),
			redirect: "error",
			signal: AbortSignal.timeout(SEND_WITHIN_MS),
		});
		await answer.body?.cancel();
		const { ok, status } = answer;
		return { outcome: ok ? "sent" : status === 404 || status === 410 ? "gone" : status === 429 || status >= 500 ? "not now" : "failed", status };
	} catch (error) {
		return { outcome: NEVER_REACHED.has((error as { cause?: { code?: string } }).cause?.code ?? "") ? "not now" : "failed" };
	}
}
