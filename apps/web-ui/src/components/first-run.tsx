import { type FormEvent, type KeyboardEvent, useEffect, useRef, useState } from "react";
import type { LoginProviderCatalogEntry, PersistentAgentCreateRequest, PersistentAgentCreateResponse } from "../types";
import { fetchJson } from "../api";
import { apiKeyOwner } from "../api-key-owner";
import { providerGlyph } from "../provider-icons";
import { isNearby, looksLikeAddress } from "../../../web-server/src/typed-address";
import { isBecomingAddress, readConnectionNote, readKeyInNote } from "../typed-connection";
import { allowSuggestedModel, CHATGPT_PROVIDER_ID, ClaudePageHelp, EarlierChatGPTSignIn, useProviderLogin } from "./add-provider-panel";
import { connectAddress } from "./provider-windows";
import { submitsOnEnter, useCreateRoom, useGrowingBox } from "./create-room-panel";
import { ClaudeCodeSetupCard, FETCHING_WORDS } from "./claude-code-setup";
import { FirstRunDoors } from "./first-run-doors";
import { MemoryAlong } from "./memory-import";
import { ArrowUpIcon, ChevronDownIcon, SpinnerIcon } from "./icons";
import { usePageMark } from "../page-marks";
import { said } from "../words";

/**
 * The first run, on the page itself: which AI, then the first job. The room is
 * made from the job and opens already working on it, so nobody meets Settings,
 * a model list or an empty room on the way. Everything chosen for the person
 * here (the model, the room's name) can be changed later where it lives.
 */

/**
 * The plans people most often have, in the words on their bills, and a way in
 * for someone who pays for none. The first one leads: ChatGPT, which needs
 * nothing but its own page, or Claude where its program is already here.
 * OpenRouter's own router picks among its free models, whose list changes week
 * by week, so no model is named here.
 */
const PLANS: ReadonlyArray<{ id: string; name: string; title: string; line: string; /** What it costs in place of money: said before the person agrees to it. */ price?: string; free?: true; model?: string }> = [
	{ id: "openai-codex", name: "ChatGPT", title: "Continue with ChatGPT", line: "Your Plus or Pro plan" },
	{ id: "anthropic", name: "Claude", title: "Continue with Claude", line: "Your Pro or Max plan" },
	{ id: "openrouter", name: "OpenRouter", title: "No plan? Start free", line: "Free AI models through OpenRouter, for a first try", price: "The AI companies may train on what you write", free: true, model: "openrouter/free" },
];

/** The free way in, which AI models offers too while nothing is connected. */
export const FREE_PLAN = PLANS.find((plan) => plan.free)!;

/** What to do on the page that opened, said before the person is lost on it. OpenAI lets apps use a plan with Plus and Pro only. */
export const AT_THEIR_PAGE: Readonly<Record<string, string>> = {
	"openai-codex": "Sign in there and allow it. OpenAI offers this with Plus and Pro, not with a free account.",
	openrouter: "OpenRouter has the free models. Make a free account there, or sign in, then allow exxperts. There is a limit for each day.",
};

function PlanMark({ id }: { id: string }) {
	return <svg className="first-run-mark" viewBox="0 0 24 24" width={22} height={22} aria-hidden="true"><path d={providerGlyph(id) ?? ""} fill="currentColor" /></svg>;
}

/** Each works in a room with nothing set up, and says enough for an answer: a first job that is met with questions shows nothing. */
const IDEAS = ["Plan a weekend in Vienna", "Compare three popular city e-bikes", "Write a polite no to an invitation"];

function ConnectStep({ onConnected, onKeySaved, onMoreWays, onBringRooms }: { onConnected: () => Promise<void>; /** What the server says of a key it couldn't check, or nothing. */ onKeySaved: (notice: string | undefined) => void; onMoreWays: () => void; onBringRooms: (() => void) | null }) {
	const [providers, setProviders] = useState<LoginProviderCatalogEntry[] | null>(null);
	// The list says which row leads, so the rows show with it, or without it when it can't be read.
	const [asked, setAsked] = useState(false);
	const [more, setMore] = useState(false);
	const [apiKey, setApiKey] = useState("");
	const [pickedOwner, setPickedOwner] = useState("");
	// Somebody else's AI, by its address: what stands in the first field then, null while it takes a company's key.
	const [address, setAddress] = useState<string | null>(null);
	const firstField = useRef<HTMLInputElement>(null), keyField = useRef<HTMLInputElement>(null);
	const byAddress = address !== null;
	const saidAddress = useRef(false);
	const connectButton = useRef<HTMLButtonElement>(null);
	useEffect(() => { if (more) firstField.current?.focus(); }, [more]);
	// Who is being connected once the person's own part is done, named while the page moves on.
	const [finishing, setFinishing] = useState<string | null>(null);
	const [error, setError] = useState<string | null>(null);
	// The free way says what it costs in place of money before anything is opened or sent.
	const [freeAsked, setFreeAsked] = useState(false);
	const stoppedRef = useRef(false);
	useEffect(() => {
		stoppedRef.current = false;
		let again = 0;
		const read = () => void fetchJson<{ providers: LoginProviderCatalogEntry[] }>("/api/auth/providers").then(
			(answer) => { if (!stoppedRef.current) { setProviders(answer.providers); setAsked(true); } },
			// Without the list a key has no company to go to, so it is asked for until it comes.
			() => { if (!stoppedRef.current) { setAsked(true); again = window.setTimeout(read, 2000); } },
		);
		read();
		// A sign-in left for another page, or by a reload, goes on here, with its Cancel.
		void takeUpRef.current((id) => !stoppedRef.current && PLANS.some((plan) => plan.id === id));
		return () => { stoppedRef.current = true; window.clearTimeout(again); };
	}, []);

	/** The provider holds a sign-in or a key now: its suggested model is allowed where no list exists yet, and the page moves on. */
	async function finish(providerId: string, name: string, model?: string) {
		setFinishing(name);
		setError(null);
		try {
			// Read again: the list from before the sign-in may be missing, or older than another window's change.
			const { providers: now } = await fetchJson<{ providers: LoginProviderCatalogEntry[] }>("/api/auth/providers");
			if (!stoppedRef.current) setProviders(now);
			if (!now.find((provider) => provider.id === providerId)?.profileId) await allowSuggestedModel(providerId, name, model);
			await onConnected();
		} catch (e) {
			if (!stoppedRef.current) setError((e as Error).message);
		} finally {
			if (!stoppedRef.current) setFinishing(null);
		}
	}

	const login = useProviderLogin((providerId, ok) => {
		const plan = PLANS.find((one) => one.id === providerId);
		if (ok) void finish(providerId, plan?.name ?? providerId, plan?.model);
	});
	const takeUpRef = useRef(login.takeUp);
	const busy = freeAsked || login.signingInProvider !== null || login.setup !== null || finishing !== null;

	// The pressed row turns into its sign-in and back: the keyboard stays on it, unless the person moved on.
	const ways = useRef<HTMLDivElement>(null), shownSignIn = useRef<string | null>(null);
	const open = login.setup ? "setup" : freeAsked ? "free" : login.signingInProvider, openPlan = login.setup ? "anthropic" : freeAsked ? FREE_PLAN.id : login.signingInProvider;
	const lastPlan = useRef(openPlan);
	useEffect(() => {
		const before = shownSignIn.current;
		const plan = lastPlan.current;
		shownSignIn.current = open;
		lastPlan.current = openPlan;
		if (before === open || (document.activeElement && document.activeElement !== document.body)) return;
		ways.current?.querySelector<HTMLElement>(open ? ".claude-code-setup .rs-btn-primary, .first-run-way.is-open button" : `[data-plan="${plan}"]`)?.focus({ preventScroll: true });
	}, [open, openPlan]);

	const keyProviders = (providers ?? []).filter((provider) => provider.authTypes.includes("api_key") && !provider.removeOnly);
	const known = (key: string) => keyProviders.find((provider) => provider.id === apiKeyOwner(key))?.id;
	const owner = pickedOwner || (known(apiKey) ?? "");

	async function saveKey(key: string, provider: string) {
		const name = keyProviders.find((entry) => entry.id === provider)?.name ?? provider;
		login.setError(null);
		setError(null);
		setFinishing(name);
		try {
			const saved = await fetchJson<{ notice?: string }>("/api/auth/api-key", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ provider, key: key.trim() }) });
			onKeySaved(saved.notice);
		} catch (e) {
			if (stoppedRef.current) return;
			setFinishing(null);
			setError((e as Error).message);
			return;
		}
		await finish(provider, name);
	}

	async function saveAddress(at: string, key: string) {
		login.setError(null);
		setError(null);
		setFinishing(at);
		try {
			await connectAddress(at, key.trim());
			await onConnected();
		} catch (e) {
			if (!stoppedRef.current) { setError((e as Error).message); if (!key.trim()) window.setTimeout(() => keyField.current?.focus()); }
		} finally {
			if (!stoppedRef.current) setFinishing(null);
		}
	}

	/** What the first field holds, a key or an address. The same field all along, so nothing moves under the person's typing. */
	function type(text: string, isAddress = isBecomingAddress(text)) {
		setError(null);
		// Once it has its key, or the person said it is one, it stays an address while it is changed.
		if (isAddress || (byAddress && (saidAddress.current || apiKey.trim() !== "") && !known(text))) {
			if (!byAddress) setApiKey("");
			setAddress(text);
			return;
		}
		saidAddress.current = false;
		setAddress(null);
		setApiKey(text);
		setPickedOwner("");
	}

	/** A paste that fills the empty field is whole: one company's key goes at once, an address asks for its key, a note is taken apart. */
	function paste(text: string) {
		const note = readConnectionNote(text);
		const isAddress = note !== null || looksLikeAddress(text);
		type(note?.address ?? text, isAddress);
		if (note) setApiKey(note.key);
		if (note?.key) window.setTimeout(() => connectButton.current?.focus());
		else if (isAddress) window.setTimeout(() => keyField.current?.focus());
		// Pasting a key that can only be one company's is the whole step.
		else if (known(text)) void saveKey(text, known(text)!);
	}

	function pick(plan: (typeof PLANS)[number]) {
		setError(null);
		// Signed in before, but left before a model was allowed: nothing to sign in to again.
		if (providers?.some((provider) => provider.id === plan.id && provider.configured && !provider.profileId)) void finish(plan.id, plan.name, plan.model);
		else if (plan.free && !freeAsked) { login.setError(null); setFreeAsked(true); }
		else { setFreeAsked(false); void login.signIn(plan.id); }
	}

	const line = error ?? login.error;
	// Connect, and what went wrong, come below what the person types: in a low window, or over a phone's keyboard, the page follows.
	const doing = useRef<HTMLDivElement>(null), hasKey = byAddress || apiKey.trim() !== "";
	useEffect(() => { if (more && (hasKey || line)) doing.current?.querySelector(line ? ".first-run-error" : ".first-run-key-end")?.scrollIntoView({ block: "nearest" }); }, [more, hasKey, byAddress, line]);
	const offered = PLANS.filter((plan) => !providers || providers.some((provider) => provider.id === plan.id && (plan.free || provider.authTypes.includes("oauth"))));
	const lead = offered.find((plan) => providers?.some((provider) => provider.id === plan.id && provider.programHere)) ?? offered[0];
	const plans = lead ? [lead, ...offered.filter((plan) => plan !== lead)] : offered;
	return (
		<>
			<p className="first-run-line">A room for each topic. It works on your computer, remembers what matters, and asks before anything risky.</p>
			<div ref={doing} className="first-run-do">
			<div ref={ways} className={`first-run-ways${asked ? "" : " is-asking"}`}>
				{plans.map((plan) => {
					const here = login.signingInProvider === plan.id;
					if (plan.id === "anthropic" && login.setup) return <ClaudeCodeSetupCard key={plan.id} className="is-open" setup={login.setup} busy={login.lookingAgain} onAgain={(choice) => void login.setupAgain(plan.id, choice)} onClose={login.closeSetup} />;
					// Claude Code opens its page itself, so there is no address to show, and a signed-in one is done before a page would open.
					if (here && plan.id === "anthropic") return (
						<div key={plan.id} className="first-run-way is-open" role="status">
							<PlanMark id={plan.id} />
							<span className="first-run-way-words"><b>{login.fetching ? FETCHING_WORDS[login.fetching] : login.instructions ? "Finish in your browser" : "Looking for Claude Code…"}</b>
								{login.instructions && <small><ClaudePageHelp login={login} /></small>}
							</span>
							<button type="button" className="rs-btn rs-btn-sm" onClick={() => void login.cancel()}>Cancel</button>
						</div>
					);
					if (here) return (
						<div key={plan.id} className="first-run-way is-open" role="status">
							<PlanMark id={plan.id} />
							<span className="first-run-way-words"><b>{login.otherWay ? "Finish in the new tab" : "Finish in the tab that opened"}</b>
								{!login.otherWay && AT_THEIR_PAGE[plan.id] && <small>{AT_THEIR_PAGE[plan.id]}</small>}{login.pageUrl ? <small>{login.otherWay && <>{`This is ${plan.name}'s other sign-in page.`} </>}{"No tab?"} <a href={login.pageUrl} target="_blank" rel="noopener noreferrer">Open {plan.name}</a>{plan.id === CHATGPT_PROVIDER_ID && !login.otherWay && <>. {"Doesn't work?"} <EarlierChatGPTSignIn login={login} /></>}</small> : <small>Opening {plan.name}…</small>}
							</span>
							<button type="button" className="rs-btn rs-btn-sm" onClick={() => void login.cancel()}>Cancel</button>
						</div>
					);
					if (plan.free && freeAsked) return (
						<div key={plan.id} className="first-run-way is-open" role="group" aria-label={plan.title}>
							<PlanMark id={plan.id} />
							<span className="first-run-way-words"><b>Start free with {plan.name}</b>
								<small>It passes your messages on to free AI models. They are weaker than a paid plan's, and there is a limit each day.</small>
								<small className="is-price">{plan.price}, so keep private things out.</small>
								<span className="first-run-way-go">
									<button type="button" className="rs-btn rs-btn-primary rs-btn-sm" onClick={() => pick(plan)}>Continue</button>
									<button type="button" className="rs-btn rs-btn-quiet rs-btn-sm" onClick={() => setFreeAsked(false)}>Not now</button>
								</span>
							</span>
						</div>
					);
					return (
						<button key={plan.id} type="button" data-plan={plan.id} className={`first-run-way${plan === lead ? " is-lead" : ""}`} disabled={busy} onClick={() => pick(plan)}>
							<PlanMark id={plan.id} />
							<span className="first-run-way-words"><b>{plan.title}</b><small>{plan.line}</small></span>
							{finishing === plan.name ? <SpinnerIcon size={16} /> : <ChevronDownIcon size={16} />}
						</button>
					);
				})}
				{more && <form className="first-run-key" onSubmit={(event: FormEvent) => {
					event.preventDefault();
					if (busy) return;
					if (address?.trim()) void saveAddress(address, apiKey);
					else if (!byAddress && apiKey.trim() && owner) void saveKey(apiKey, owner);
				}}>
					<input
						ref={firstField}
						// A key is hidden. An address is not: a slip in it has to be seen.
						type={byAddress ? "text" : "password"}
						spellCheck={false}
						autoCapitalize="off"
						autoComplete="off"
						placeholder={byAddress ? "The address you were given" : "Paste an API key or an address"}
						aria-label={byAddress ? "Address" : "API key or address"}
						value={address ?? apiKey}
						readOnly={busy}
						onPaste={(event) => {
							const text = event.clipboardData.getData("text").trim();
							// A note is taken apart wherever it lands; one word goes into what stands there.
							if (!text || busy || ((address ?? apiKey) && !readConnectionNote(text))) return;
							event.preventDefault();
							paste(text);
						}}
						onChange={(event) => type(event.target.value)}
						// A form whose button waits takes no Enter: from the address it goes on to the key.
						onKeyDown={(event) => { if (event.key === "Enter" && byAddress && !apiKey.trim()) { event.preventDefault(); keyField.current?.focus(); } }}
					/>
					{byAddress && <input ref={keyField} type="password" autoComplete="off" placeholder={isNearby(address ?? "") ? "Its key, if it has one" : "The key that came with it"} aria-label="API key" value={apiKey} readOnly={busy} onChange={(event) => { setApiKey(event.target.value); setError(null); }} onPaste={(event) => {
						const text = event.clipboardData.getData("text");
						const found = readKeyInNote(text);
						if (busy || (!found && !readConnectionNote(text))) return;
						event.preventDefault();
						if (readConnectionNote(text)) paste(text);
						else if (found) setApiKey(found);
					}} />}
					{byAddress ? (
						<div className="first-run-key-end">
							<button type="button" className="rs-btn" disabled={busy} onClick={() => { saidAddress.current = false; setAddress(null); setApiKey(""); setError(null); }}>Back</button>
							<button ref={connectButton} type="submit" className="rs-btn rs-btn-primary" disabled={busy || !address.trim()}>{finishing ? "Checking…" : "Connect"}</button>
						</div>
					) : apiKey.trim() && (
						<div className="first-run-key-end">
							<select aria-label="Whose key is it?" value={owner} disabled={busy} onChange={(event) => { if (event.target.value === "address") { saidAddress.current = true; setAddress(""); firstField.current?.focus(); } else setPickedOwner(event.target.value); setError(null); }}>
								<option value="" disabled>Whose key is it?</option>
								{keyProviders.map((provider) => <option key={provider.id} value={provider.id}>{said(provider.name)}</option>)}
								<option value="address">Somebody else's: I have an address</option>
							</select>
							<button type="submit" className="rs-btn rs-btn-primary" disabled={busy || !owner}>{finishing ? "Checking…" : "Connect"}</button>
						</div>
					)}
				</form>}
			</div>
			{line && <p className="first-run-error" role="alert">{line}</p>}
			<p className="first-run-foot">{more
				? <>Or connect GitHub Copilot and others <button type="button" onClick={onMoreWays}>in Settings</button></>
				: <><button type="button" onClick={() => setMore(true)}>More ways to connect</button><RoomsFromElsewhere onBringRooms={onBringRooms} /></>}</p>
			{more && onBringRooms && <p className="first-run-foot"><RoomsFromElsewhere onBringRooms={onBringRooms} /></p>}
			<p className="first-run-foot">Sign-ins and keys are saved only on this computer.</p>
			</div>
		</>
	);
}

/** Before the first room there is no sidebar, so this is the way to a copy brought from another computer. */
const RoomsFromElsewhere = ({ onBringRooms }: { onBringRooms: (() => void) | null }) => onBringRooms && <button type="button" onClick={onBringRooms}>Bring rooms from another computer</button>;

function FirstJobStep({ keyNotice, covered, startJob, onWords, onLater, onBringRooms, onCreate, onCreated }: { keyNotice: string | undefined; covered: boolean; startJob: string; onWords: (words: string) => void; onLater: () => void; onBringRooms: (() => void) | null; onCreate: (request: PersistentAgentCreateRequest) => Promise<PersistentAgentCreateResponse>; onCreated: (created: PersistentAgentCreateResponse | null, firstJob: string) => void }) {
	const room = useCreateRoom({ startJob, onCreate, onCreated });
	const { values, submitting, missing } = room;
	useEffect(() => onWords(values.firstJob), [values.firstJob]);
	const box = useRef<HTMLTextAreaElement>(null), name = useRef<HTMLInputElement>(null);
	useGrowingBox(box, values.firstJob, 200);
	// Under Settings, where the AI may have been connected, the box waits: typing there must not land here.
	useEffect(() => { if (!covered) box.current?.focus(); }, [covered]);
	// Once asked it stays asked while the name is typed.
	const [asksName, setAsksName] = useState(false);
	useEffect(() => {
		if (missing === "userName") setAsksName(true);
		if (missing) (missing === "userName" ? name : box).current?.focus();
	}, [missing]);
	const start = () => { if (values.firstJob.trim()) void room.submit(); else box.current?.focus(); };
	const onEnter = (event: KeyboardEvent<HTMLElement>) => { if (submitsOnEnter(event)) { event.preventDefault(); start(); } };
	return (
		<>
		<p className="first-run-line">It gets a room of its own, which remembers what you tell it. Other rooms see none of it, unless you ask them together.</p>
		<div className="first-run-do">
			{keyNotice && <p className="first-run-unchecked" role="status">{keyNotice}</p>}
			<div className="composer memory-ask-box first-run-box">
				<div className="composer-box">
					<textarea ref={box} rows={1} value={values.firstJob} readOnly={submitting} placeholder="For example: find a hotel in Lisbon" aria-label="First job" onChange={(event) => room.change("firstJob", event.target.value)} onKeyDown={onEnter} />
					<button type="button" className="send-btn" aria-label="Start" disabled={!values.firstJob.trim() || submitting} onClick={start}>{submitting ? <SpinnerIcon size={14} /> : <ArrowUpIcon />}</button>
				</div>
			</div>
			<div className="memory-ask-ideas first-run-ideas">
				{IDEAS.map((idea) => <button key={idea} type="button" disabled={submitting} onClick={() => { room.change("firstJob", idea); box.current?.focus(); }}>{idea}</button>)}
			</div>
			{/* Asked once there is a job to put a name to: before that it competes with the box. A name nobody knows is the
			    next question after the job, not a mistake in it. */}
			{(values.firstJob.trim() !== "" || asksName) && <div className={`first-run-name${asksName ? " is-asked" : ""}`}>
				<label>
					<span>{asksName ? "What should it call you?" : "Your name"}</span>
					<input ref={name} type="text" autoComplete="name" value={values.userName} readOnly={submitting} onChange={(event) => room.change("userName", event.target.value)} onKeyDown={onEnter} />
				</label>
				{asksName && <button type="button" className="rs-btn rs-btn-primary" disabled={!values.userName.trim() || submitting} onClick={start}>Start</button>}
			</div>}
			{room.error && missing !== "userName" && <p className="first-run-error" role="alert">{room.error}</p>}
			<MemoryAlong disabled={submitting} />
			<p className="first-run-foot"><button type="button" disabled={submitting} onClick={onLater}>Skip this and look around</button><RoomsFromElsewhere onBringRooms={onBringRooms} /></p>
		</div>
		</>
	);
}

export function FirstRun({ step, ...steps }: {
	step: "connect" | "job";
	/** A window such as Settings lies over the page. */
	covered: boolean;
	/** An AI is connected: resolves once the page has read it, which brings the next step. */
	onConnected: () => Promise<void>;
	/** Every other way to connect an AI, in Settings. */
	onMoreWays: () => void;
	/** What was typed as the first job before, and what is typed now. */
	startJob: string;
	onWords: (words: string) => void;
	/** Past the first job, to the app itself (first-run-later.tsx). */
	onLater: () => void;
	/** Brings in rooms saved on another computer, in Settings; null where that isn't offered. */
	onBringRooms: (() => void) | null;
	onCreate: (request: PersistentAgentCreateRequest) => Promise<PersistentAgentCreateResponse>;
	onCreated: (created: PersistentAgentCreateResponse | null, firstJob: string) => void;
}) {
	const markRef = usePageMark("first-run");
	const [keyNotice, setKeyNotice] = useState<string>();
	return (
		<div ref={markRef} className="first-run" data-step={step}>
			<FirstRunDoors open={step === "job"} />
			{step === "connect" ? <ConnectStep onConnected={steps.onConnected} onKeySaved={setKeyNotice} onMoreWays={steps.onMoreWays} onBringRooms={steps.onBringRooms} /> : <FirstJobStep keyNotice={keyNotice} covered={steps.covered} startJob={steps.startJob} onWords={steps.onWords} onLater={steps.onLater} onBringRooms={steps.onBringRooms} onCreate={steps.onCreate} onCreated={steps.onCreated} />}
		</div>
	);
}
