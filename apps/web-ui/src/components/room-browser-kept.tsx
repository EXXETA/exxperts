// What a room's browser keeps, behind the ⋯ of the Browser tab: a receipt for
// each step, the tasks the person taught, the pages it watches, and the sites
// it is signed in to or may send small things to.

import { useState } from "react";
import type { BrowserReceipt, HowTo, PageWatch } from "../../../web-server/src/room-browser/browser-store";
import { DECISION_WORDS, notSent } from "../../../web-server/src/room-browser/send-words";
import { formatAbsoluteTime, formatRelativeTime } from "../message-time";
import { browserWhy, pageTitle, sentLines } from "../browser-words";
import { lastOfPath } from "../browser-tab-names";
import { HELD_EARLY } from "../step-lines";
import { language, plural, said, t } from "../words";
import { GlobeIcon, TrashIcon } from "./icons";
import { CompanyAddresses } from "./room-browser-company";
import { SureLine } from "./sure-line";

export type ShownWatch = Omit<PageWatch, "seen" | "before" | "told" | "conversationId">;
export interface BrowserKept {
	howTos: HowTo[];
	watches: ShownWatch[];
	sendingSites: string[];
	/** The sites whose pages the room opens without a question: the list in the room's settings, which commands share. */
	openingSites: string[];
	/** It opens any public website without a question, so that list says nothing more here. */
	opensPublicSites?: true;
	signedInSites: string[];
	/** Pages in the person's own network that they allowed for this room. */
	companyAddresses: Array<{ host: string; port: number }>;
	receipts: BrowserReceipt[];
	/** This Linux system didn't let Chromium close pages off with its own sandbox. */
	unshielded?: true;
	/** It kept sign-ins, but the computer's key store doesn't give the key to them now. */
	signInsClosed?: true;
	/** The newest ones couldn't be written down yet, as on a full disk. */
	signInsUnwritten?: true;
}
export type ChangeKept = <K extends keyof BrowserKept>(method: string, path: string, body?: unknown) => Promise<boolean>;
export interface TaughtDraft { id?: string; name: string; steps: string }

/** Of the newest sign-ins, which live only as long as exxperts runs until they are written down. */
export const SIGN_INS_UNWRITTEN = "The newest sign-ins couldn't be saved. The disk may be full. exxperts keeps trying, so make room before you close it.";

export const siteOf = (address: string): string => {
	try {
		return new URL(address).hostname.replace(/^www\./, "");
	} catch {
		return address;
	}
};
/** Two watched pages of one site are told apart: "en.wikipedia.org · Spiez". */
export const pageOf = (address: string): string => [siteOf(address), lastOfPath(address)].filter(Boolean).join(" · ");
export const everyWords = (minutes: number): string => (minutes % 1440 === 0 ? (minutes === 1440 ? t("every day") : t("every {n} days", { n: minutes / 1440 })) : minutes % 60 === 0 ? (minutes === 60 ? t("every hour") : t("every {n} hours", { n: minutes / 60 })) : t("every {n} minutes", { n: minutes }));

export function Receipts({ base, receipts, mayUse, onClear }: { base: string; receipts: BrowserReceipt[]; mayUse: boolean; onClear: () => void }) {
	const [open, setOpen] = useState<string | null>(null);
	if (receipts.length === 0) return <p className="browser-note">Each step the room takes here is kept with a picture of the page, what was sent and who allowed it.</p>;
	return (
		<>
			<ul className="browser-list browser-receipts">{receipts.map((receipt) => {
				const stopped = receipt.sent?.some((each) => notSent(each.decision));
				return (
					<li key={receipt.id} data-open={open === receipt.id ? "" : undefined}>
						<button type="button" className="browser-receipt" aria-expanded={open === receipt.id} onClick={() => setOpen(open === receipt.id ? null : receipt.id)}>
							{receipt.picture ? <img src={`${base}/receipts/${receipt.id}.jpg`} alt="" loading="lazy" /> : <i aria-hidden="true"><GlobeIcon size={16} /></i>}
							<b>{said(receipt.did)}</b>
							<span title={formatAbsoluteTime(receipt.at)}>{(receipt.did.includes(siteOf(receipt.url)) && pageTitle(receipt.title)) || siteOf(receipt.url)} · {formatRelativeTime(receipt.at)}</span>
							{receipt.sent && <em data-stopped={stopped ? "" : undefined}>{stopped ? "Stopped" : "Sent"}</em>}
							{receipt.failed && !receipt.sent && <em data-stopped="">{HELD_EARLY.test(receipt.failed) ? "Held back" : "Didn't work"}</em>}
							{receipt.allowed && !receipt.sent && !receipt.failed && <em>Nothing sent</em>}
						</button>
						{open === receipt.id && (
							<div className="browser-receipt-body">
								{receipt.sent?.map((each, index) => <div key={index} className="browser-sent"><b>{said(DECISION_WORDS[each.decision])}</b><span>To {each.to}</span><pre>{sentLines(each.lines)}</pre></div>)}
								{receipt.allowed?.map((each, index) => <div key={index} className="browser-sent"><b>{each.decision === "auto" ? "Nothing sent" : said(DECISION_WORDS[each.decision])}</b><span>It was allowed, but nothing was seen leaving the page.</span><pre>{sentLines(each.lines)}</pre></div>)}
								{receipt.failed && <p>{language() === "en" ? receipt.failed : browserWhy(receipt.failed)}</p>}
								{receipt.picture && <img src={`${base}/receipts/${receipt.id}.jpg`} alt={`The page after: ${said(receipt.did)}`} loading="lazy" />}
							</div>
						)}
					</li>
				);
			})}</ul>
			{mayUse && <button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={onClear}>Delete all activity</button>}
		</>
	);
}

/** What the person taught, each ready to be asked for. */
export function Tasks({ howTos, mayUse, onDo, onEdit, change }: { howTos: HowTo[]; mayUse: boolean; onDo: (howTo: HowTo) => void; onEdit: (draft: TaughtDraft) => void; change: ChangeKept }) {
	const [sure, setSure] = useState<string | null>(null);
	if (howTos.length === 0) return <p className="browser-note">Do a task once while the room watches, and it can do it for you from then on. Good for things you repeat: a weekly report, a booking, an order.</p>;
	return (
		<ul className="browser-list">{howTos.map((howTo) => (
			<li key={howTo.id}>
				<div><b>{howTo.name}</b><span>{plural(howTo.steps.length, "{n} step|{n} steps")}</span></div>
				{mayUse && <><button type="button" className="rs-btn rs-btn-sm" onClick={() => onDo(howTo)}>Do it now</button>
				<button type="button" className="rs-btn rs-btn-sm rs-btn-quiet" onClick={() => onEdit({ id: howTo.id, name: howTo.name, steps: howTo.steps.join("\n") })}>Edit</button>
				<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={`Delete ${howTo.name}`} title="Delete" onClick={() => setSure(howTo.id)}><TrashIcon /></button></>}
				{sure === howTo.id && <SureLine question={`Delete “${howTo.name}”?`} onKeep={() => setSure(null)} onSure={() => change<"howTos">("DELETE", `how-tos/${howTo.id}`)} />}
			</li>
		))}</ul>
	);
}

/** The steps of a task as the room wrote them down, to be named and put right. */
export function TaughtForm({ draft, onDraft, onSave, onDrop }: { draft: TaughtDraft; onDraft: (draft: TaughtDraft) => void; onSave: () => void; onDrop: () => void }) {
	return (
		<form className="browser-card" onSubmit={(event) => { event.preventDefault(); onSave(); }}>
			<label>Name<input type="text" autoFocus value={draft.name} maxLength={80} placeholder="Book the usual meeting room" onChange={(event) => onDraft({ ...draft, name: event.target.value })} /></label>
			<label>Steps, one on each line<textarea rows={Math.min(16, Math.max(5, draft.steps.split("\n").length + 1))} value={draft.steps} onChange={(event) => onDraft({ ...draft, steps: event.target.value })} /></label>
			<div className="browser-card-actions">
				<button type="button" className="rs-btn rs-btn-sm" onClick={onDrop}>Discard</button>
				<button type="submit" className="rs-btn rs-btn-sm rs-btn-primary" disabled={!draft.name.trim() || !draft.steps.trim()}>Save</button>
			</div>
		</form>
	);
}

/** Which sites have something kept here, a sign-in or only a cookie nobody asked for, and where small things go out unasked. */
export function Sites({ kept, mayUse, onSignOut, onTurnOff, change }: { kept: BrowserKept; mayUse: boolean; onSignOut: () => void; /** At the computer only. */ onTurnOff?: () => void; change: ChangeKept }) {
	return (
		<>
			{kept.unshielded && <p className="browser-note">This Linux system doesn't let the browser close websites off in its sandbox, so open only sites you trust here.</p>}
			<h3 className="browser-heading">Sites with saved data</h3>
			{kept.signInsUnwritten && <p className="browser-note" role="alert">{SIGN_INS_UNWRITTEN}</p>}
			{kept.signedInSites.length > 0 ? (
				<>
					<p className="browser-note">Mostly cookies, and your sign-in where you signed in. Only this room's browser can use them. Your own browser is separate.</p>
					<ul className="browser-list">{kept.signedInSites.map((site) => <li key={site}><div><b>{site}</b></div></li>)}</ul>
					{mayUse && <button type="button" className="rs-btn rs-btn-sm" onClick={onSignOut}>Clear all site data</button>}
				</>
			) : kept.signInsClosed ? (
				<>
					<p className="browser-note">This computer's key store didn't open, so the room can't use the sign-ins it kept. They come back once it opens. Unlock it, or restart the computer.</p>
					{mayUse && <button type="button" className="rs-btn rs-btn-sm" onClick={onSignOut}>Clear all site data</button>}
				</>
			) : <p className="browser-note">Nothing yet. When you sign in to a site here, this room stays signed in until you sign out.</p>}
			<CompanyAddresses addresses={kept.companyAddresses} mayChange={onTurnOff !== undefined} change={change} />
			<h3 className="browser-heading">Opens without asking</h3>
			<p className="browser-note">{kept.opensPublicSites ? "Any public website. Change this in Room settings, under What it may do." : kept.openingSites.length > 0 ? "You allowed these for the room. Take one back in Room settings, under You also allowed." : "Only sites you name. It asks before it opens another."}</p>
			{!kept.opensPublicSites && kept.openingSites.length > 0 && <ul className="browser-list">{kept.openingSites.map((site) => <li key={site}><div><b>{site}</b></div></li>)}</ul>}
			<h3 className="browser-heading">Sends without asking</h3>
			<p className="browser-note">{kept.sendingSites.length > 0 ? "Small things go to these sites without a question. It still asks before it pays, deletes or publishes." : "None. The room asks before a page sends anything for you."}</p>
			<ul className="browser-list">{kept.sendingSites.map((site) => <li key={site}><div><b>{site}</b></div>{mayUse && <button type="button" className="rs-btn rs-btn-sm" onClick={() => void change<"sendingSites">("DELETE", `sites/${encodeURIComponent(site)}`)}>Ask again</button>}</li>)}</ul>
			{onTurnOff && (
				<>
					<h3 className="browser-heading">The browser itself</h3>
					<p className="browser-note">Turned off, the room can't use websites. Its sign-ins are kept.</p>
					<button type="button" className="rs-btn rs-btn-sm" onClick={onTurnOff}>Turn off in this room</button>
				</>
			)}
		</>
	);
}

const EVERY_CHOICES = [15, 60, 360, 1440] as const;

export function Watches({ watches, mayUse, here, change }: { watches: ShownWatch[]; mayUse: boolean; here: string; change: <K extends keyof BrowserKept>(method: string, path: string, body?: unknown) => Promise<boolean> }) {
	const [draft, setDraft] = useState<{ url: string; near: string; task: string; everyMinutes: number } | null>(null);
	const [sure, setSure] = useState<string | null>(null);
	return (
		<>
			{watches.length === 0 && !draft && <p className="browser-note">The room can keep an eye on a page, such as a price or a free date, and tell you when it changes. Looking costs nothing. Only a change asks the AI.</p>}
			<ul className="browser-list">{watches.map((watch) => (
				<li key={watch.id}>
					<div>
						<b>{watch.near ? t("{site}, near “{near}”", { site: pageOf(watch.url), near: watch.near }) : pageOf(watch.url)}</b>
						<span>{watch.task}</span>
						<span>{watch.paused ? "Paused" : everyWords(watch.everyMinutes)}{watch.checkedAt ? ` · ${t("looked {when}", { when: formatRelativeTime(watch.checkedAt) })}` : ""}{watch.changedAt ? ` · ${t("changed {when}", { when: formatRelativeTime(watch.changedAt) })}` : ""}{watch.failed ? ` · ${said(watch.failed)}` : ""}{watch.long ? ` · ${t("only the start of this long page is compared")}` : ""}</span>
					</div>
					{mayUse && <><button type="button" className="rs-btn rs-btn-sm" onClick={() => void change<"watches">("PATCH", `watches/${watch.id}`, { paused: !watch.paused })}>{watch.paused ? "Resume" : "Pause"}</button>
					<button type="button" className="rs-btn rs-btn-icon rs-btn-sm" aria-label={`Stop watching ${pageOf(watch.url)}`} title="Stop watching" onClick={() => setSure(watch.id)}><TrashIcon /></button></>}
					{sure === watch.id && <SureLine question={t("Stop watching {site}?", { site: pageOf(watch.url) })} does="Stop" onKeep={() => setSure(null)} onSure={() => change<"watches">("DELETE", `watches/${watch.id}`)} />}
				</li>
			))}</ul>
			{mayUse && !draft && <button type="button" className="rs-btn rs-btn-sm" onClick={() => setDraft({ url: here, near: "", task: "Tell me what changed.", everyMinutes: 60 })}>Watch a page</button>}
			{draft && (
				<form className="browser-card" onSubmit={(event) => { event.preventDefault(); void change<"watches">("POST", "watches", draft).then((done) => { if (done) setDraft(null); }); }}>
					<label>Page<input type="text" value={draft.url} spellCheck={false} placeholder="https://" onChange={(event) => setDraft({ ...draft, url: event.target.value })} /></label>
					<label>Words beside what matters, if only one part counts<input type="text" value={draft.near} placeholder="Price" onChange={(event) => setDraft({ ...draft, near: event.target.value })} /></label>
					<label>What the room does when it changes<input type="text" value={draft.task} onChange={(event) => setDraft({ ...draft, task: event.target.value })} /></label>
					<label>How often<select value={draft.everyMinutes} onChange={(event) => setDraft({ ...draft, everyMinutes: Number(event.target.value) })}>{EVERY_CHOICES.map((minutes) => <option key={minutes} value={minutes}>{everyWords(minutes)}</option>)}</select></label>
					<div className="browser-card-actions">
						<button type="button" className="rs-btn rs-btn-sm" onClick={() => setDraft(null)}>Cancel</button>
						<button type="submit" className="rs-btn rs-btn-sm rs-btn-primary" disabled={!draft.url.trim() || !draft.task.trim()}>Watch</button>
					</div>
				</form>
			)}
		</>
	);
}
