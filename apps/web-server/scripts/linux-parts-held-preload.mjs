// The parts of the rooms' Linux computer as a smoke's own words send them, never the network. The file named by
// EXXPERTS_SMOKE_PARTS says how: "slow" sends a little at a time and goes on for as long as the file says so; anything else refuses.
import fs from "node:fs";

const PLACES = /^https:\/\/(github\.com|[a-z]+\.ubuntu\.com)\//;
const says = () => fs.readFileSync(process.env.EXXPERTS_SMOKE_PARTS, "utf8").trim();
const { fetch } = globalThis;
globalThis.fetch = async (address, options) => {
	if (!PLACES.test(String(address))) return fetch(address, options);
	if (says() !== "slow") return new Response("no", { status: 403 });
	const stream = new ReadableStream({
		async pull(controller) {
			await new Promise((resolve) => setTimeout(resolve, 150));
			if (options?.signal?.aborted || says() !== "slow") controller.error(new Error("cut off"));
			else controller.enqueue(new Uint8Array(200_000));
		},
	});
	return new Response(stream, { status: 206 });
};
