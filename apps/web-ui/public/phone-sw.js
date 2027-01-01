// The phone app's part that works while the app is closed: it shows notifications, and a page of its own when the
// computer can't be reached. Registered on a paired phone only (src/phone/notifications.tsx).
//
// A push says nothing but "wake". What to show is read here from the person's computer, over the private tunnel.
"use strict";

const KEPT = "exxperts-phone";
const ANSWER_WITHIN_MS = 8000;
const OPEN_WITHIN_MS = 8000;

self.addEventListener("install", () => self.skipWaiting());
self.addEventListener("activate", (event) => event.waitUntil(self.clients.claim()));

// How far this phone has been told, kept across the browser's own restarts of this worker.
async function readLast() {
	const kept = await (await caches.open(KEPT)).match("/last-told");
	return kept ? Number(await kept.text()) || 0 : 0;
}
async function keepLast(last) {
	await (await caches.open(KEPT)).put("/last-told", new Response(String(last)));
}

const PICTURE = { icon: "/brand/icon-192.png", badge: "/brand/icon-192.png" };

async function showNews() {
	let news = null;
	try {
		const answer = await fetch(`/api/phone/notices?after=${await readLast()}`, { credentials: "same-origin", cache: "no-store", signal: AbortSignal.timeout(ANSWER_WITHIN_MS) });
		if (answer.ok) news = await answer.json();
	} catch {
		// Not reachable: said below.
	}
	if (!news) {
		return self.registration.showNotification("exxperts has something for you", { ...PICTURE, body: "Open it with Tailscale switched on.", tag: "unread", data: { url: "/" } });
	}
	await keepLast(news.last);
	if (self.navigator.setAppBadge) await (news.waiting ? self.navigator.setAppBadge(news.waiting) : self.navigator.clearAppBadge()).catch(() => {});
	// Every wake has to show something, or the phone takes the permission back: news that is already over says so.
	const notices = news.notices.length ? news.notices : [{ key: "unread", title: "Nothing waits for you", body: "What came in has been dealt with.", url: "/", quiet: true }];
	for (const notice of notices.reverse()) {
		await self.registration.showNotification(notice.title, { ...PICTURE, body: notice.body, tag: notice.key, silent: notice.quiet === true, data: { url: notice.url } });
	}
}
self.addEventListener("push", (event) => event.waitUntil(showNews()));

self.addEventListener("notificationclick", (event) => {
	event.notification.close();
	const url = new URL(event.notification.data?.url ?? "/", self.location.origin).href;
	event.waitUntil((async () => {
		for (const page of await self.clients.matchAll({ type: "window", includeUncontrolled: true })) {
			page.postMessage({ type: "exxperts-open", url });
			return page.focus();
		}
		return self.clients.openWindow(url);
	})());
});

// The computer asleep or the tunnel off: without this the app on the home screen opens on a blank page.
const UNREACHED_PAGE = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover"><title>exxperts</title><style>
:root{color-scheme:light dark}
@font-face{font-family:Sen;font-weight:400;src:url(/fonts/Sen-Regular.ttf)}@font-face{font-family:Sen;font-weight:600 800;src:url(/fonts/Sen-Bold.ttf)}
body{margin:0;min-height:100dvh;display:flex;align-items:center;justify-content:center;font-family:Sen,system-ui,sans-serif;background:#fafafa;color:#171717}
main{max-width:20rem;padding:24px}h1{font-size:26px;line-height:32px;margin:0 0 12px}ul{margin:0 0 24px;padding-left:20px;font-size:16px;line-height:26px}
button{width:100%;min-height:48px;border:0;border-radius:12px;background:#111111;color:#fff;font:600 16px Sen,system-ui,sans-serif}p{font-size:14px;line-height:20px;color:#636363;margin:16px 0 0;text-align:center}
@media (prefers-color-scheme:dark){body{background:#161616;color:#f0f0f0}button{background:#f1f1f1;color:#0f0f0f}p{color:#a4a4a4}}
</style></head><body><main><h1>Your computer can't be reached</h1><ul><li>Switch Tailscale on, on this phone</li><li>Check that your computer is awake and exxperts is open</li></ul><button onclick="location.reload()">Try again</button><p>It opens by itself once it's back.</p></main><script>
setInterval(async()=>{try{if((await fetch("/healthz",{cache:"no-store",signal:AbortSignal.timeout(2500)})).ok)location.reload()}catch{}},3000)
</script></body></html>`;

self.addEventListener("fetch", (event) => {
	if (event.request.mode !== "navigate" || new URL(event.request.url).pathname !== "/") return;
	const unreached = () => new Response(UNREACHED_PAGE, { status: 503, headers: { "content-type": "text/html; charset=utf-8" } });
	event.respondWith(Promise.race([
		fetch(event.request).catch(unreached),
		new Promise((resolve) => setTimeout(() => resolve(unreached()), OPEN_WITHIN_MS)),
	]));
});
