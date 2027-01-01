// Every name that ends in .test is this computer, so a smoke's server opens made-up websites without the network.
import { createRequire, syncBuiltinESMExports } from "node:module";

const dns = createRequire(import.meta.url)("node:dns/promises");
const { lookup } = dns;
dns.lookup = async (hostname, options) => {
	if (!hostname.endsWith(".test")) return lookup(hostname, options);
	return options?.all ? [{ address: "127.0.0.1", family: 4 }] : { address: "127.0.0.1", family: 4 };
};
syncBuiltinESMExports();
