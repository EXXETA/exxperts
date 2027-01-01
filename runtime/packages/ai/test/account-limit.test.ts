import http from "node:http";
import type { AddressInfo } from "node:net";
import { describe, expect, it } from "vitest";
import { accountLimitReached, failedCallWords, providerErrorFields } from "../src/utils/provider-error-fields.js";
import { fetchWithBoundedRetryDelay } from "../src/utils/request-stop.js";

describe("an account at its own limit", () => {
	it.each([
		["This request would exceed your account's rate limit. Please try again later.", true],
		["429 This request would exceed your plan’s usage limit.", true],
		["This request would exceed your organization's rate limit of 30,000 input tokens per minute.", false],
		["This request would exceed your account's rate limit of 50,000 input tokens per minute.", false],
		["Too many requests.", false],
		["Overloaded", false],
	])("%s: %s", (words, reached) => {
		expect(accountLimitReached(words)).toBe(reached);
	});
});

describe("the wait a refusal asks for", () => {
	const refusal = (headers: Record<string, string>, message = "Too many requests") => Object.assign(new Error(message), { status: 429, headers: new Headers(headers) });

	it("is kept beside the status", () => {
		expect(providerErrorFields(refusal({ "retry-after": "12" }))).toMatchObject({ errorStatus: 429, errorRetryAfterMs: 12_000 });
		expect(providerErrorFields(refusal({}))).not.toHaveProperty("errorRetryAfterMs");
	});

	it("is said where it is long, and only once", () => {
		expect(failedCallWords(refusal({ "retry-after": "5700" }))).toBe("Too many requests. Try again in ~95 min.");
		expect(failedCallWords(refusal({ "retry-after": "12" }))).toBe("Too many requests");
		expect(failedCallWords(refusal({ "retry-after": "5700" }, "Try again in 95 minutes."))).toBe("Try again in 95 minutes.");
	});
});

describe("a status whose retries are left to the caller", () => {
	it("is marked as not to be asked again, any other refusal is as it was", async () => {
		const server = http.createServer((req, res) => void res.writeHead(Number(req.url!.slice(1)), { "retry-after": "1" }).end("{}"));
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
		try {
			const ask = fetchWithBoundedRetryDelay(undefined, [429]);
			expect((await ask(`${url}/429`)).headers.get("x-should-retry")).toBe("false");
			expect((await ask(`${url}/503`)).headers.get("x-should-retry")).toBeNull();
			expect((await fetchWithBoundedRetryDelay()(`${url}/429`)).headers.get("x-should-retry")).toBeNull();
		} finally {
			server.close();
		}
	});
});
