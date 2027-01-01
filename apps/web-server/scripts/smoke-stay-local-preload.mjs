// Keeps a smoke, and every Node process it starts, off the internet: a
// connection to an address outside this computer and its local network fails
// as an offline computer's does. A smoke works with made-up keys and accounts,
// and a real company asked about one answers for real, so the same smoke passed
// or failed by the machine's network and sent strangers its keys.
//
// The runner (scripts/run-smokes.mjs) names this file in NODE_OPTIONS for every
// smoke, and smoke-server-process.ts for one started by hand, so a smoke that
// starts a server is covered either way. The app never loads it.
//
// One run is meant to ask real AIs: the memory eval on the sign-ins of an app the
// person names. It names those AIs' own
// addresses, host by host, in EXXPERTS_SMOKE_MAY_REACH once it has started; every
// other address stays refused. No smoke starts with that name set: it is taken
// out of the environment along with the proxies.
//
// It covers Node's own connections. A browser a smoke opens, or another
// program such as git, reaches what it asks for.
import dns from "node:dns";
import net from "node:net";
import os from "node:os";

const local = new net.BlockList();
for (const [address, bits] of [
	["0.0.0.0", 8], ["127.0.0.0", 8], ["10.0.0.0", 8], ["172.16.0.0", 12], ["192.168.0.0", 16], ["169.254.0.0", 16], ["100.64.0.0", 10],
	// Kept for examples: nobody is there.
	["192.0.2.0", 24], ["198.51.100.0", 24], ["203.0.113.0", 24],
]) local.addSubnet(address, bits, "ipv4");
for (const [address, bits] of [["::", 127], ["fc00::", 7], ["fe80::", 10], ["2001:db8::", 32]]) local.addSubnet(address, bits, "ipv6");

function staysLocal(address) {
	const plain = address.replace(/%.*$/, "");
	const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(plain)?.[1];
	if (local.check(mapped ?? plain, net.isIPv4(mapped ?? plain) ? "ipv4" : "ipv6")) return true;
	// A computer may have a public address of its own.
	return Object.values(os.networkInterfaces()).some((addresses) => addresses?.some((own) => own.address === plain));
}

const MAY_REACH = "EXXPERTS_SMOKE_MAY_REACH";
const named = (host) => (process.env[MAY_REACH] ?? "").split(",").includes(String(host).toLowerCase());

const outside = (host) => Object.assign(new Error(`a smoke stays off the internet: ${host} was not asked (smoke-stay-local-preload.mjs)`), { code: "ENETUNREACH", syscall: "connect" });

/** A lookup that finds the name as `lookup` does, and fails where any address it gives is outside. */
const localLookup = (lookup) => (host, options, done) => lookup(host, options, (error, address, family) => {
	const found = Array.isArray(address) ? address.map((entry) => entry.address) : [address];
	if (!error && !found.every(staysLocal)) return done(outside(host));
	done(error, address, family);
});

const MARK = Symbol.for("exxperts.smoke-stay-local");
if (!globalThis[MARK]) {
	globalThis[MARK] = true;
	const connect = net.Socket.prototype.connect;
	net.Socket.prototype.connect = function (...args) {
		// net.connect and tls.connect hand over their arguments as one list, already sorted.
		const sorted = Array.isArray(args[0]);
		const first = sorted ? args[0][0] : args[0];
		const options = first !== null && typeof first === "object" ? { ...first } : typeof args[1] === "string" ? { port: first, host: args.splice(1, 1)[0] } : null;
		if (!options || options.path || !options.host || named(options.host)) return connect.apply(this, args);
		if (net.isIP(options.host)) {
			if (!staysLocal(options.host)) {
				process.nextTick(() => this.destroy(outside(options.host)));
				return this;
			}
		} else options.lookup = localLookup(options.lookup ?? dns.lookup);
		if (sorted) args[0][0] = options;
		else args[0] = options;
		return connect.apply(this, args);
	};
}

/** `env` for a smoke: this file loaded in every Node process, no address named as allowed, and no proxy, which would carry a request out from this computer's own address. */
export function stayLocalEnv(env) {
	const kept = Object.fromEntries(Object.entries(env).filter(([name]) => name !== MAY_REACH && !/^(?:npm_config_)?(?:https?_|all_)?proxy$/i.test(name)));
	if (!kept.NODE_OPTIONS?.includes("smoke-stay-local-preload.mjs")) kept.NODE_OPTIONS = [kept.NODE_OPTIONS, `--import=${import.meta.url}`].filter(Boolean).join(" ");
	return kept;
}
