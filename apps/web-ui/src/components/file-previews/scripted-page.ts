// What a web page gets in front of its own words in its sealed frame (page-frame.html): a storage of its own, since a
// page that keeps its settings in the browser's would stop at its first line, gone when the file is closed; the place
// it was scrolled to, so it comes back there when the file changes; and no WebRTC, which the frame's policy can't close
// (PAGE_FRAME_SECURITY_HEADERS). A page built for it can take WebRTC back from a frame it makes.
const NO_WEBRTC = `<script>delete window.RTCPeerConnection;delete window.webkitRTCPeerConnection</script>`;
const STORAGE = `<script>for(const n of["localStorage","sessionStorage"]){const m=new Map();Object.defineProperty(window,n,{value:{getItem:k=>m.has(String(k))?m.get(String(k)):null,setItem:(k,v)=>void m.set(String(k),String(v)),removeItem:k=>void m.delete(String(k)),clear:()=>m.clear(),key:i=>[...m.keys()][i]??null,get length(){return m.size}}})}</script>`;
const PLACE = (y: number) => `<script>addEventListener("load",()=>{scrollTo(0,${Math.round(y)})});let t;addEventListener("scroll",()=>{clearTimeout(t);t=setTimeout(()=>parent.postMessage({pageAt:scrollY},"*"),120)},{passive:true})</script>`;

export const scriptedPage = (html: string, at: number): string => `<!doctype html>${NO_WEBRTC}${STORAGE}${PLACE(at)}${html.replace(/^\s*<!doctype[^>]*>/i, "")}`;
