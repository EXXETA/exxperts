/** The report as a page of its own, for the browser: its words as they are drawn here, with nothing that runs or loads. */
export function reportPage(title: string, drawn: Element): string {
	const copy = drawn.cloneNode(true) as Element;
	for (const extra of copy.querySelectorAll("button, script, iframe, style, svg.wk-ic")) extra.remove();
	const page = document.implementation.createHTMLDocument(title);
	const policy = page.createElement("meta");
	policy.httpEquiv = "Content-Security-Policy";
	policy.content = "default-src 'none'; style-src 'unsafe-inline'; img-src data:"; // not shown
	const [charset, width, style] = [page.createElement("meta"), page.createElement("meta"), page.createElement("style")];
	charset.setAttribute("charset", "utf-8");
	width.name = "viewport";
	width.content = "width=device-width, initial-scale=1"; // not shown
	/* not shown */ style.textContent = ":root{color-scheme:light dark}body{max-width:720px;margin:48px auto;padding:0 20px;font:16px/1.6 system-ui,sans-serif}h1,h2,h3,h4{line-height:1.3;margin:1.6em 0 .5em}table{border-collapse:collapse;width:100%;margin:1em 0}th,td{padding:8px 12px 8px 0;border-bottom:1px solid color-mix(in srgb,currentColor 18%,transparent);text-align:left;vertical-align:top}blockquote{margin:1em 0;padding-left:16px;border-left:3px solid color-mix(in srgb,currentColor 25%,transparent)}pre{overflow-x:auto}"; // not shown
	page.head.prepend(charset, policy, width, style);
	const heading = page.createElement("h1");
	heading.textContent = title;
	page.body.append(...(copy.querySelector("h1") ? [] : [heading]), page.importNode(copy, true));
	const address = URL.createObjectURL(new Blob([`<!doctype html>${page.documentElement.outerHTML}`], { type: "text/html" }));
	// The new tab has read it long before this.
	setTimeout(() => URL.revokeObjectURL(address), 60_000);
	return address;
}
