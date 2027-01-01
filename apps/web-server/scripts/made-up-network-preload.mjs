// A network that isn't there, for company-pages-smoke and company-pages-ui-smoke: names lead to made-up addresses, and a
// connection to one of those goes to a practice server on this computer. The guard to the home network stays on and judges
// the made-up addresses as real ones. Loaded in the app and, by NODE_OPTIONS, in the browser's guard process, which gets
// no settings of the smoke's: so the map's place stands in the address of this file, `?map=`. It is read anew each time.
//
// { names: { host: [address] }, places: { "address:port": port here }, dialled: a file that notes every connection }
import dns from "node:dns/promises";
import fs from "node:fs";
import { syncBuiltinESMExports } from "node:module";
import net from "node:net";

const mapFile = new URL(import.meta.url).searchParams.get("map");
const map = () => JSON.parse(fs.readFileSync(mapFile, "utf8"));

const lookup = dns.lookup;
dns.lookup = async (name, options) => {
	if (net.isIP(name) || name === "localhost") return lookup(name, options);
	const found = (map().names[name] ?? []).map((address) => ({ address, family: net.isIP(address) }));
	if (found.length === 0) throw Object.assign(new Error(`getaddrinfo ENOTFOUND ${name}`), { code: "ENOTFOUND" });
	return options?.all ? found : found[0];
};

const connect = net.connect;
net.connect = (...given) => {
	const [options] = given;
	if (typeof options !== "object") return connect(...given);
	// The guard hands over the addresses it may dial as a look-up of its own, which answers at once. The first is dialled here.
	let host = options.host ?? "";
	if (options.lookup && !net.isIP(host)) options.lookup(host, { all: true }, (_error, found) => { host = found?.[0]?.address ?? ""; });
	if (!net.isIP(host)) return connect(...given);
	const { places, dialled } = map(), place = `${host}:${options.port}`;
	fs.appendFileSync(dialled, `${place}\n`);
	if (host.startsWith("127.")) return connect(...given);
	// Port 9 of this computer: nobody listens there.
	return connect({ ...options, host: "127.0.0.1", family: 4, port: places[place] ?? 9 }, ...given.slice(1));
};
syncBuiltinESMExports();
