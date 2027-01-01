// The local update feed every desktop test runs against, so no test asks
// GitHub for updates. It answers both update layers: "/" with the
// GitHub-API-shaped JSON of the update notice (update-check.ts), and
// latest-mac.yml / latest.yml with the channel file electron-updater's
// generic provider reads (updater.ts). No release is made for Linux; its
// latest-linux.yml is there so that the smoke runs whole on Linux too. Any
// other path is 404, so nothing is ever downloaded from it.
//
// A test steers the next requests by asking the feed itself, under /__test/:
//   POST /__test/next     a JSON list of plans, used one per request in order:
//                         { "status": 504 } answers that status,
//                         { "hold": true } keeps the answer until a release
//                         (with "status", the held answer is that status)
//   POST /__test/release  answers every held request and drops plans not used
//   GET  /__test/seen     { "requests": [<path>, ...] }, every request so far
// Steering requests are not counted.
import http from "node:http";

const channelFile = (version, file) => [
  `version: ${version}`,
  "files:",
  `  - url: ${file}`,
  "    sha512: aGVsbG8=",
  "    size: 1",
  `path: ${file}`,
  "sha512: aGVsbG8=",
  "releaseDate: '2026-01-01T00:00:00.000Z'",
  "",
].join("\n");

function answer(res, pathname, version, status) {
  if (status) {
    res.statusCode = status;
    res.end(`test feed: ${status}`);
    return status;
  }
  if (pathname === "/") {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ tag_name: `v${version}`, prerelease: false, draft: false }));
    return 200;
  }
  const system = /\/latest(-mac|-linux(?:-\w+)?)?\.yml$/.exec(pathname);
  if (system) {
    res.setHeader("content-type", "text/yaml");
    res.end(channelFile(version, system[1] === "-mac" ? `exxperts-desktop-${version}-mac-arm64.zip` : system[1] ? `exxperts-${version}.AppImage` : `exxperts-setup-${version}.exe`));
    return 200;
  }
  res.statusCode = 404;
  res.end("not found");
  return 404;
}

// Starts the feed on 127.0.0.1 (a free port unless one is given) and
// resolves to its address and a close(). onRequest gets each request as it
// comes in, for a test that looks at what the app sends along.
export async function startTestUpdateFeed({ version, port = 0, label = "test feed", onRequest }) {
  let plans = [];
  let held = [];
  const seen = [];
  const server = http.createServer((req, res) => {
    // electron-updater appends a ?noCache=... query; match the path only.
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname.startsWith("/__test/")) {
      let body = "";
      req.on("data", (chunk) => { body += chunk; });
      req.on("end", () => {
        res.setHeader("content-type", "application/json");
        if (pathname === "/__test/next" && req.method === "POST") {
          const more = JSON.parse(body || "[]");
          plans = plans.concat(Array.isArray(more) ? more : []);
          res.end(JSON.stringify({ planned: plans.length }));
        } else if (pathname === "/__test/release" && req.method === "POST") {
          const released = held.length;
          for (const release of held) release();
          held = [];
          plans = [];
          res.end(JSON.stringify({ released }));
        } else if (pathname === "/__test/seen") {
          res.end(JSON.stringify({ requests: seen }));
        } else {
          res.statusCode = 404;
          res.end("{}");
        }
      });
      return;
    }
    seen.push(pathname);
    onRequest?.(req);
    const plan = plans.shift() ?? {};
    const status = typeof plan.status === "number" ? plan.status : 0;
    if (plan.hold) {
      console.log(`[${label}] ${req.method} ${pathname} held`);
      held.push(() => console.log(`[${label}] ${req.method} ${pathname} released -> ${answer(res, pathname, version, status)}`));
      return;
    }
    console.log(`[${label}] ${req.method} ${pathname} -> ${answer(res, pathname, version, status)}`);
  });
  await new Promise((resolve) => server.listen(port, "127.0.0.1", resolve));
  const url = `http://127.0.0.1:${server.address().port}/`;
  console.log(`[${label}] ${url} answers v${version}`);
  return {
    url,
    close() {
      for (const release of held) release();
      server.closeAllConnections?.();
      server.close();
    },
  };
}
