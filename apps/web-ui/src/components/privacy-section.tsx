import { MemoryImportRow, useImportHere } from "./memory-import";
import { GroupHeader, PageRow, PaneFoot, PaneHeader } from "./pane-header";
import { ROOMS_MAY_DO } from "./rooms-may-do";
import type { SettingsSection } from "./settings-overlay";

function Row({ label, sub }: { label: string; sub: string }) {
	return (
		<div className="settings-row">
			<div className="settings-row-main">
				<span className="settings-row-label">{label}</span>
				<span className="settings-row-sub">{sub}</span>
			</div>
		</div>
	);
}

const MAKERS = "Nothing you write reaches the makers of exxperts: no account, no tracking.";

/**
 * Settings, Privacy and data: the pages about the data itself, then what stays on the person's computer and what leaves it,
 * each with the page that changes it. It reads and saves nothing: every line
 * holds whatever is switched on, so what is new and sends something out gets
 * a line here and in the README's "Where your words go". Not on a shared
 * server, where the rooms are on somebody else's computer.
 */
export function PrivacySection({ onOpen, atComputer, importRoom }: { onOpen: (section: SettingsSection) => void; atComputer: boolean; /** Where memory from another assistant would go first; null without a room. */ importRoom: { id: string; name: string } | null }) {
	const importHere = useImportHere();
	const place = (opens: SettingsSection, value: string, label: string, sub: string) => <PageRow opens={opens} value={value} label={label} sub={sub} onOpen={() => onOpen(opens)} />;
	return (
		<div className="landing ai-setup-page settings-privacy">
			<PaneHeader title="Privacy and data" />
			{(atComputer || (importHere && importRoom)) && (
				<div className="settings-group">
					<div className="settings-rows">
						{atComputer && <PageRow opens="copy" label="Copy and move" sub="Export or bring in all your rooms as one file" onOpen={() => onOpen("copy")} />}
						{importHere && importRoom && <MemoryImportRow room={importRoom} />}
						{atComputer && <PageRow opens="profile" label="Profiles" sub="Work and private apart, and the data folder" onOpen={() => onOpen("profile")} />}
					</div>
				</div>
			)}
			<div className="settings-group">
				<GroupHeader kicker="Stays on your computer" />
				<div className="settings-rows">
					<Row label="Rooms, chats and what rooms remember" sub={`Plain files you can read and change. ${atComputer ? "Profiles shows their folder. " : ""}You delete a room in its settings.`} />
					<Row label="Your voice" sub="Turned into text here. The recording isn't kept." />
				</div>
			</div>
			<div className="settings-group">
				<GroupHeader kicker="Leaves your computer" />
				<div className="settings-rows">
					{place("ai-setup", "AI models", "Your chats", "Go to your AI with the notes and files the room uses, and to the one that takes notes.")}
					{place("web-search", "Web search", "Web searches", "Go to your AI, DuckDuckGo or your own search.")}
					{place("connectors", "Connectors", "Connected apps", "Only those you connect, only in the rooms you choose.")}
					{place("rooms-may-do", ROOMS_MAY_DO, "Websites and commands", "Rooms can send what they read to sites they reach. Each room asks you first or works by itself.")}
					{atComputer ? place("remote", "Phone access", "Phone notifications", "Wake your phone through its maker, without names or words.") : <Row label="Phone notifications" sub="Wake your phone through its maker, without names or words." />}
					<Row label="Updates" sub="The desktop app asks GitHub for new versions. A skill asks the site it came from." />
				</div>
				<PaneFoot>{MAKERS}</PaneFoot>
			</div>
		</div>
	);
}
