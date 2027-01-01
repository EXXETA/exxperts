import { t } from "../../words";

// What a web page gets in front of its own words in its sealed frame (page-frame.html): a storage of its own, since a
// page that keeps its settings in the browser's would stop at its first line, gone when the file is closed; the place
// it was scrolled to, so it comes back there when the file changes; the finder's key, which would stay in the frame once
// the page is pressed into; and no WebRTC, so that a page built for it finds none at first look. A page can take it back
// from a frame it makes: what holds it is the frame's list of addresses, or the person's press (PAGE_FRAME_SECURITY_HEADERS).
// On Windows its bars look like the app's (01-base.css), unless it draws its own.
// Nothing here may leave a name behind: a page that says "let t" itself would stop at that line.
const NO_WEBRTC = `<script>delete window.RTCPeerConnection;delete window.webkitRTCPeerConnection</script>`;
const STORAGE = `<script>for(const n of["localStorage","sessionStorage"]){const m=new Map();Object.defineProperty(window,n,{value:{getItem:k=>m.has(String(k))?m.get(String(k)):null,setItem:(k,v)=>void m.set(String(k),String(v)),removeItem:k=>void m.delete(String(k)),clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}</script>`;
const PLACE = (y: number) => `<script>addEventListener("load",()=>{scrollTo(0,${Math.round(y)});parent.postMessage({pageAt:scrollY},"*")});{let t;addEventListener("scroll",()=>{clearTimeout(t);t=setTimeout(()=>parent.postMessage({pageAt:scrollY},"*"),120)},{passive:true})}</script>`;
const FINDER_KEY = `<script>addEventListener("keydown",e=>{if((navigator.userAgent.includes("Macintosh")?e.metaKey&&!e.ctrlKey:e.ctrlKey&&!e.metaKey)&&!e.altKey&&!e.shiftKey&&!e.isComposing&&e.key.toLowerCase()==="k"){e.preventDefault();if(!e.repeat)parent.postMessage({pageKey:"find"},"*")}},true)</script>`;
const BARS = `<script>if(navigator.userAgent.includes("Windows")){const s=new CSSStyleSheet;s.replaceSync("@layer{::-webkit-scrollbar{width:10px;height:10px}::-webkit-scrollbar-track,::-webkit-scrollbar-corner{background:transparent}::-webkit-scrollbar-thumb{border:2px solid transparent;border-radius:5px;background:#8888 padding-box}}");document.adoptedStyleSheets=[s]}</script>`;

/**
 * The browser's own alert and confirm are shut in a sealed frame: a game never said who won, and a button that asks first
 * did nothing. Here the page says it in a line of its own, and what it asks is agreed to by the same press once more.
 * A form the page answers itself works. One it would send away can't be: the frame's terms refuse that, and in place of
 * the empty page a browser puts there then, the page stays and says so.
 */
function talk(again: string, stays: string): void {
	let asked = "", at = 0, line: HTMLElement | undefined, fades = 0;
	const say = (words: string): void => {
		if (!line) {
			line = document.createElement("div");
			line.setAttribute("role", "status");
			line.style.cssText = "all:initial;position:fixed;left:50%;bottom:16px;transform:translateX(-50%);z-index:2147483647;box-sizing:border-box;width:max-content;max-width:min(90%,440px);max-height:50%;overflow:auto;padding:10px 16px;border-radius:10px;background:#1c1c1e;color:#fff;font:14px/20px system-ui,sans-serif;white-space:pre-line;box-shadow:0 4px 20px #0005";
		}
		line.textContent = words;
		document.documentElement.append(line);
		clearTimeout(fades);
		fades = window.setTimeout(() => line!.remove(), 8000);
	};
	window.alert = (words?: unknown) => say(String(words ?? ""));
	window.confirm = (words?: string) => {
		const question = String(words ?? "");
		if (asked === question && performance.now() - at < 8000) { asked = ""; at = 0; line?.remove(); return true; }
		asked = question;
		at = performance.now();
		say(`${question}\n${again}`);
		return false;
	};
	addEventListener("submit", (event) => {
		const how = event.submitter?.getAttribute("formmethod") ?? (event.target as Element).getAttribute("method");
		if (event.defaultPrevented || how?.trim().toLowerCase() === "dialog") return;
		event.preventDefault();
		say(stays);
	});
	HTMLFormElement.prototype.submit = () => say(stays);
}
const TALK = (): string => `<script>(${talk})(${[t("Press again to go on."), t("This page can't send anything from here.")].map((words) => JSON.stringify(words).replace(/</g, "\\u003c")).join()})</script>`;

export const scriptedPage = (html: string, at: number): string => `<!doctype html>${NO_WEBRTC}${STORAGE}${PLACE(at)}${FINDER_KEY}${BARS}${TALK()}${html.replace(/^\s*<!doctype[^>]*>/i, "")}`;
