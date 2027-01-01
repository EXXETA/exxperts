// Behind a company's network: calls go through its proxy, those to machines nearby don't, and its certificate is trusted.
import assert from "node:assert/strict";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { goThrough, isNear, proxyFromEnv, proxyFromRegistry, proxyFromScutil } from "../src/company-network.js";

const row = (words: string) => console.log(`✓ ${words}`);

assert.equal(proxyFromEnv({}), null);
assert.deepEqual(proxyFromEnv({ HTTPS_PROXY: "proxy.firm.example:8080", NO_PROXY: "a.example, .b.example" }), { https: "http://proxy.firm.example:8080", except: ["a.example", ".b.example"] });
assert.equal(proxyFromEnv({ ALL_PROXY: "socks5://127.0.0.1:1080" }), null, "a kind it can't use is left alone");
row("a proxy set by hand is read as command-line tools read it");

const mac = `<dictionary> {
  ExceptionsList : <array> {
    0 : *.local
    1 : 169.254/16
  }
  HTTPEnable : 0
  HTTPSEnable : 1
  HTTPSPort : 3128
  HTTPSProxy : proxy.firm.example
}
`;
assert.deepEqual(proxyFromScutil(mac), { https: "http://proxy.firm.example:3128", except: ["*.local", "169.254/16"] });
assert.equal(proxyFromScutil(mac.replace("HTTPSEnable : 1", "HTTPSEnable : 0")), null);
const windows = (enable: string, server: string) => `\r\nHKEY_CURRENT_USER\\Software\r\n    ProxyEnable    REG_DWORD    ${enable}\r\n    ProxyServer    REG_SZ    ${server}\r\n    ProxyOverride    REG_SZ    *.firm.example;<local>\r\n`;
assert.deepEqual(proxyFromRegistry(windows("0x1", "proxy:8080")), { http: "http://proxy:8080", https: "http://proxy:8080", except: ["*.firm.example"] });
assert.deepEqual(proxyFromRegistry(windows("0x1", "http=one:80;https=two:81")), { http: "http://one:80", https: "http://two:81", except: ["*.firm.example"] });
assert.equal(proxyFromRegistry(windows("0x0", "proxy:8080")), null, "one that is switched off");
row("a Mac's and Windows' own proxy settings are read");

for (const host of ["localhost", "127.0.0.1", "192.168.1.20", "10.0.0.4", "172.20.1.1", "nas", "studio.local", "[::1]", "[fd12::4]"]) assert(isNear(host), host);
for (const host of ["api.example.com", "172.32.0.1", "8.8.8.8", "local.example.com", "[2606:4700::1]"]) assert(!isNear(host), host);

const seen: string[] = [];
const listen = async (server: http.Server): Promise<number> => {
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
	return (server.address() as AddressInfo).port;
};
const proxy = http.createServer((req, res) => { seen.push(req.url ?? ""); res.end("by the proxy"); });
proxy.on("connect", (req, socket) => { seen.push(req.url ?? ""); socket.end("HTTP/1.1 502 no\r\n\r\n"); });
const near = http.createServer((_req, res) => res.end("straight"));
const [proxyPort, nearPort] = [await listen(proxy), await listen(near)];
goThrough(proxyFromEnv({ HTTP_PROXY: `127.0.0.1:${proxyPort}`, HTTPS_PROXY: `127.0.0.1:${proxyPort}`, NO_PROXY: "*.firm.example" })!);
assert.equal(await (await fetch(`http://127.0.0.1:${nearPort}/v1/models`)).text(), "straight");
assert.equal(seen.length, 0);
await fetch("https://api.ai.example/v1").catch(() => undefined);
await fetch("http://gateway.ai.example/v1").catch(() => undefined);
assert.equal(seen.filter((each) => each.includes("ai.example")).length, 2, seen.join(" "));
await fetch("http://x.firm.example/").catch(() => undefined);
assert.equal(seen.length, 2, "what the settings leave out goes straight");
row("an AI on the internet is reached through the proxy, one nearby straight");
proxy.close();
near.close();
process.exit(0);
