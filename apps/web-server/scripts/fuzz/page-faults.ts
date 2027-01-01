// What a person would call broken in the page as it stands: words cut off or squeezed to a letter a line, a button that
// lies under something or outside the window with no way to scroll there, a part of the screen that is empty, or two of
// the same. Runs in the page, so it uses nothing from outside itself.
export function pageFaults(): string[] {
	const out = new Set<string>(), wide = innerWidth, high = innerHeight;
	const named = (each: Element) => `${each.tagName.toLowerCase()}.${each.getAttribute("class")?.split(/\s+/).slice(0, 2).join(".") ?? ""} "${(each.getAttribute("aria-label") || (each as HTMLElement).innerText || "").trim().replace(/\s+/g, " ").slice(0, 40)}"`;
	// On a phone what is done to a message waits, a dot wide, until the message is tapped.
	const shown = (each: Element) => { const box = each.getBoundingClientRect(); return each.closest(".message-actions")?.clientWidth !== 1 && box.width > 0 && box.height > 0 && each.checkVisibility({ opacityProperty: true, visibilityProperty: true }); };
	/** The nearest part around it that scrolls that way. */
	const scrolls = (each: Element, way: "x" | "y"): Element | null => {
		for (let around = each.parentElement; around; around = around.parentElement) {
			const { overflowX, overflowY } = getComputedStyle(around);
			if (/auto|scroll/.test(way === "x" ? overflowX : overflowY) && (way === "x" ? around.scrollWidth > around.clientWidth + 1 : around.scrollHeight > around.clientHeight + 1)) return around;
		}
		return null;
	};
	if (document.documentElement.scrollWidth > wide + 1) out.add(`the page is wider than the window, ${document.documentElement.scrollWidth} of ${wide}`);

	const words = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), read = new Set<Element>();
	for (let text = words.nextNode(); text; text = words.nextNode()) {
		const holder = text.parentElement, said = text.nodeValue!.trim();
		if (!said || !holder || read.has(holder) || /^(SCRIPT|STYLE|OPTION|NOSCRIPT|TITLE)$/.test(holder.tagName) || holder.closest(".sr-only,.visually-hidden,[aria-hidden=true],[inert]") || !shown(holder)) continue;
		read.add(holder);
		const style = getComputedStyle(holder);
		if ((style.clip !== "auto" && style.position === "absolute") || /inset\(5|circle\(0/.test(style.clipPath)) continue;
		const range = document.createRange();
		range.selectNodeContents(text);
		const lines = [...range.getClientRects()].filter((box) => box.width > 1 && box.height > 1);
		if (lines.length === 0) continue;
		if (said.length >= 8 && lines.length >= 5 && said.length / lines.length < 4.5) out.add(`squeezed to ${lines.length} lines: ${named(holder)}`);
		if (style.textOverflow === "ellipsis" && holder.scrollWidth > holder.clientWidth + 1 && holder.clientWidth < 36) out.add(`only ${holder.clientWidth} wide: ${named(holder)}`);
		const left = Math.min(...lines.map((box) => box.left)), right = Math.max(...lines.map((box) => box.right));
		for (let around: Element | null = holder; around; around = around.parentElement) {
			const { overflowX, textOverflow, webkitLineClamp, position } = getComputedStyle(around), box = around.getBoundingClientRect();
			if ((/auto|scroll/.test(overflowX) && around.scrollWidth > around.clientWidth + 1) || around.matches(".is-folded")) break;
			if (overflowX !== "visible") {
				if (textOverflow === "ellipsis" || (webkitLineClamp && webkitLineClamp !== "none")) break;
				if (box.width > 0 && (right > box.right + 3 || left < box.left - 3)) { out.add(`cut off by ${Math.round(Math.max(right - box.right, box.left - left))} at ${named(around).split(" ")[0]}: ${named(holder)}`); break; }
			}
			if (position === "fixed" || around === document.body) { if (right > wide + 3 || left < -3) out.add(`past the window's edge: ${named(holder)}`); break; }
		}
	}

	const top = [...document.querySelectorAll("[role=dialog],dialog[open],[role=menu]")].filter(shown).at(-1);
	for (const press of document.querySelectorAll("button,a[href],input:not([type=hidden]):not([type=file]),textarea,select,[role=button],[role=tab],[role=menuitem],[role=switch]")) {
		if (!shown(press) || press.closest("[inert],[aria-hidden=true]") || getComputedStyle(press).pointerEvents === "none") continue;
		const box = press.getBoundingClientRect(), x = box.x + box.width / 2, y = box.y + box.height / 2;
		if (box.width < 4 || box.height < 4) continue;
		if ((x < 0 || x > wide) && !scrolls(press, "x")) { out.add(`out of reach beside the window: ${named(press)}`); continue; }
		if ((y < 0 || y > high) && !scrolls(press, "y") && !press.matches(".rooms-sidebar-row")) { out.add(`out of reach above or below the window: ${named(press)}`); continue; }
		if (x < 0 || x > wide || y < 0 || y > high || (top && !top.contains(press))) continue;
		// What can be scrolled can be scrolled out from under a bar.
		if (scrolls(press, "y") || scrolls(press, "x")) continue;
		const there = document.elementFromPoint(x, y);
		// A day of the calendar lies over its tasks on purpose, and the folded list of rooms scrolls although it doesn't say so.
		if (press.matches(".cal-chip,.rooms-sidebar-row")) continue;
		// So do a word that goes again by itself, a drawer over the chat, and in one column the head of what is open.
		if (there?.closest(".room-toast,.att-backdrop,.att-backdrop ~ *") || (wide <= 760 && there?.closest(".artifact-viewer-head") && !press.closest(".artifact-viewer,.side-chat"))) continue;
		if (there && there !== press && !press.contains(there) && !there.contains(press) && !there.closest("label")) out.add(`${named(press)} lies under ${named(there)}`);
	}

	for (const part of [".workbench > .main", ".attachments-panel", "aside.artifact-viewer", ".side-chat", "[role=dialog]", ".landing", ".settings-dialog-pane"]) {
		const all = [...document.querySelectorAll(part)].filter(shown);
		if (all.length > 1 && !["[role=dialog]", ".settings-dialog-pane", ".landing"].includes(part)) out.add(`${all.length} times ${part}`);
		for (const each of all) {
			const box = each.getBoundingClientRect();
			if (box.width < 200 || box.height < 60) out.add(`${part} is only ${Math.round(box.width)} by ${Math.round(box.height)}`);
			else if (!(each as HTMLElement).innerText.trim() && !each.querySelector("iframe,img,canvas,svg,textarea,video")) out.add(`${part} is empty, ${Math.round(box.width)} by ${Math.round(box.height)}`);
			if (box.right > wide + 2 || box.left < -2) out.add(`${part} goes past the window, ${Math.round(box.left)} to ${Math.round(box.right)} of ${wide}`);
		}
	}
	const bench = document.querySelector(".workbench");
	if (bench && shown(bench)) {
		const ends = [...bench.children].filter((each) => shown(each) && !/absolute|fixed/.test(getComputedStyle(each).position)).map((each) => each.getBoundingClientRect().right);
		const left = bench.getBoundingClientRect().right - Math.max(...ends);
		if (ends.length > 0 && left > 40) out.add(`${Math.round(left)} of the room's window are empty at the right`);
	}
	// Only the first: a wide page further down may stand out.
	for (const page of document.querySelectorAll(".file-pdf-scroll .page:first-child")) {
		const box = page.getBoundingClientRect(), room = page.closest(".file-pdf-scroll")!;
		if (box.width > room.clientWidth + 20) { out.add(`a PDF's page is wider than its panel, ${Math.round(box.width)} of ${room.clientWidth}`); break; }
	}
	return [...out];
}

/**
 * What can be seen to press but lies on a strip that moves the desktop app's window, which takes the press before the page
 * hears of it. The strips are laid in the page's order, not as they are painted: of all that drag or don't at one point, the
 * last counts. Only the shell's own look has them. Runs in the page too.
 */
export function onTheStrip(): string[] {
	const strips = [...document.querySelectorAll("*")].flatMap((each) => {
		const does = getComputedStyle(each).getPropertyValue("-webkit-app-region");
		return (does === "drag" || does === "no-drag") && each.checkVisibility() ? [{ does, box: each.getBoundingClientRect() }] : [];
	});
	if (strips.length === 0) return [];
	return [...document.querySelectorAll("button,a[href],summary,input:not([type=hidden]),textarea,select,[role=button],[role=tab],[role=menuitem],[role=switch],[role=slider]")].filter((press) => {
		const { x, y, width, height } = press.getBoundingClientRect();
		// What scrolls is on its way out under the bar.
		for (let around = press.parentElement; around; around = around.parentElement) if (/auto|scroll/.test(getComputedStyle(around).overflowY) && around.scrollHeight > around.clientHeight + 1) return false;
		// Its middle, and a little inside its four corners.
		return width > 3 && height > 3 && [[0.5, 0.5], [0.2, 0.2], [0.8, 0.2], [0.2, 0.8], [0.8, 0.8]].some(([across, down]) => {
			const at = [x + width * across, y + height * down] as const;
			return press.contains(document.elementFromPoint(...at)) && strips.filter(({ box }) => at[0] >= box.left && at[0] < box.right && at[1] >= box.top && at[1] < box.bottom).at(-1)?.does === "drag";
		});
	}).map((press) => `"${(press.getAttribute("aria-label") || press.textContent || "").trim().replace(/\s+/g, " ").slice(0, 40)}" lies on the strip that moves the window, where a press doesn't reach it`);
}
