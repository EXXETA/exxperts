import { useId, type ReactNode } from "react";
import { ConnectorAvatar, markOf } from "../components/connector-page";
import { ChevronDownIcon, FileIcon, GlobeIcon, LaptopIcon, PlusIcon } from "../components/icons";
import { CONNECTOR_DIRECTORY } from "../connector-catalog";
import { CONNECTOR_ICONS } from "../connector-icons";
import { CONNECTOR_WORDS } from "../connector-rows";
import type { McpConnectorStatus } from "../mcp-api";
import { type EverydayApp, everydayAppOf, openConnectWindow } from "./connect-store";
import { canBeConnected } from "./microsoft-offered";
import { APPS } from "./words";

/** The apps most people ask a room about, first to last. */
const EVERYDAY: readonly EverydayApp[] = (["mail", "calendar", "google", "microsoft", "slack", "notion"] as const).filter(canBeConnected);
/** Every one with a connect window of its own. Linear is for teams that build software, so it stands among the other apps. */
const WITH_WINDOW: readonly EverydayApp[] = [...EVERYDAY, "linear"];
/** Whether the directory leaves an app out because it stands above, among the everyday ones. */
export const standsOnTop = (url: string): boolean => {
	const app = everydayAppOf({ target: url });
	return app !== null && EVERYDAY.includes(app);
};
const markOfApp = (app: EverydayApp) => (app === "drive" ? "google-drive" : app);

/** Whether an everyday app is in the list, also as a connector of that name the person added by hand. A name of their own, such as "mail", says nothing. */
const isAdded = (app: EverydayApp, servers: readonly McpConnectorStatus[]) => servers.some((server) => everydayAppOf(server) === app || (Object.hasOwn(CONNECTOR_ICONS, markOfApp(app)) && markOf(server) === markOfApp(app)));

export const everydayLeft = (servers: readonly McpConnectorStatus[]) => EVERYDAY.filter((app) => !isAdded(app, servers));
/** Those a person may want a second account of. */
export const everydayAdded = (servers: readonly McpConnectorStatus[]) => WITH_WINDOW.filter((app) => isAdded(app, servers));
/** What people also call it in a search. */
const ALSO_CALLED: Readonly<Partial<Record<EverydayApp, string>>> = { microsoft: "hotmail exchange office 365 microsoft teams" };
export const everydayFound = (query: string) => EVERYDAY.filter((app) => `${APPS[app].name} ${APPS[app].line} ${ALSO_CALLED[app] ?? ""}`.toLowerCase().includes(query));

/** An everyday app nobody added yet, one press from its connect window: a row like any other app's to add. */
export function EverydayRow({ app, elsewhere }: { app: EverydayApp; /** Seen where none can be added: the row only names it. */ elsewhere?: boolean }) {
	const { name, line } = APPS[app];
	return (
		<div className="settings-row connector-dir-row" data-app={app}>
			<ConnectorAvatar id={markOfApp(app)} name={name} size={28} />
			<div className="settings-row-main">
				<span className="settings-row-label">{name}</span>
				<span className="settings-row-sub settings-row-clamp">{line}</span>
			</div>
			{!elsewhere && <button type="button" className="rs-btn rs-btn-sm" aria-label={`Connect ${name}`} onClick={() => openConnectWindow(app)}>Connect</button>}
		</div>
	);
}

/** Three apps that aren't on the page yet, or the ways to add what no list has. With nothing connected the everyday ones stand right above, so it names others. */
export function moreAppsLine(servers: readonly McpConnectorStatus[] | null): string {
	const left = !servers ? [] : servers.length === 0 ? CONNECTOR_DIRECTORY.filter((entry) => !standsOnTop(entry.url)).map((entry) => entry.name) : everydayLeft(servers).map((app) => APPS[app].name);
	return left.length > 0 ? `${left.slice(0, 3).join(", ")} and others` : CONNECTOR_WORDS.moreLine;
}

/** The way to the apps that aren't on this list: they open under it, or on a page of their own. */
export function MoreAppsRow({ className, line, onOpen, opens }: { className: string; line: string; onOpen: () => void; opens: "below" | "page" }) {
	const lineId = useId();
	return (
		<button type="button" className={`settings-row settings-page-row connector-more-row ${className}`} aria-label={CONNECTOR_WORDS.moreApps} aria-describedby={lineId} onClick={onOpen}>
			<span className="connector-avatar" aria-hidden="true"><PlusIcon size={16} /></span>
			<span className="settings-row-main">
				<span className="settings-row-label">{CONNECTOR_WORDS.moreApps}</span>
				<span id={lineId} className="settings-row-sub settings-row-clamp">{line}</span>
			</span>
			<span className="settings-page-row-end">{opens === "below" ? <ChevronDownIcon size={16} /> : <span className="disclosure-chevron" aria-hidden="true" />}</span>
		</button>
	);
}

/** With nothing connected yet, the page is the everyday apps. The last row leads to every other one. On a phone they stand there to be read, for they are connected on the computer. */
export function EverydayApps({ more, elsewhere, foot }: { more?: ReactNode; elsewhere?: boolean; /** For whom an app added here counts. */ foot?: ReactNode }) {
	return (
		<section className="connector-directory everyday-apps" aria-label="Everyday apps">
			<h3 className="settings-group-kicker">{elsewhere ? CONNECTOR_WORDS.appsToAddElsewhere : CONNECTOR_WORDS.appsToAdd}</h3>
			<div className="settings-rows">{EVERYDAY.map((app) => <EverydayRow key={app} app={app} elsewhere={elsewhere} />)}{more}</div>
			{foot && <p className="connector-foot-line">{foot}</p>}
		</section>
	);
}

/** What no list has: a second account of an app that is there, a web address, a program. Each is one press from its form. */
export function OtherWays({ servers, onForm }: { servers: readonly McpConnectorStatus[]; onForm: (at: "web" | "program" | "setup") => void }) {
	const row = (key: string, mark: ReactNode, name: string, open: () => void) => (
		<button key={key} type="button" className="settings-row settings-page-row connector-other-row" data-add={key} onClick={open}>
			{mark}
			<span className="settings-row-main"><span className="settings-row-label">{name}</span></span>
			<span className="settings-page-row-end"><span className="disclosure-chevron" aria-hidden="true" /></span>
		</button>
	);
	const tile = (icon: ReactNode) => <span className="connector-avatar" aria-hidden="true">{icon}</span>;
	return (
		<section className="connector-directory connector-other-ways" aria-label={CONNECTOR_WORDS.other}>
			<h3 className="settings-group-kicker">{CONNECTOR_WORDS.other}</h3>
			<div className="settings-rows">
				{everydayAdded(servers).map((app) => row(app, <ConnectorAvatar id={markOfApp(app)} name={APPS[app].name} size={28} />, APPS[app].another, () => openConnectWindow(app)))}
				{row("web", tile(<GlobeIcon size={16} />), CONNECTOR_WORDS.addWays.web, () => onForm("web"))}
				{row("program", tile(<LaptopIcon size={16} />), CONNECTOR_WORDS.addWays.program, () => onForm("program"))}
				{row("setup", tile(<FileIcon size={16} />), CONNECTOR_WORDS.addWays.setup, () => onForm("setup"))}
			</div>
		</section>
	);
}
