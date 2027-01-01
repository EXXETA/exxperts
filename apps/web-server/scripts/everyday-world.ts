// A whole small world for the everyday apps' smokes, and for trying them by
// hand: a mail and a calendar service with a sample day, a gateway that plays
// the model by a few fixed rules, and exxperts itself with a home of its own.
// Nothing leaves this computer.
//
//   npx tsx scripts/everyday-world.ts [port]     (from apps/web-server)
//
// prints the address to open and what to type in the connect window.
//
// The model's rules: asked what to answer, or what is on today, it uses the
// room's mail or calendar connector, and writes what the tool gave it; without
// one it writes the link its instructions give it. "Tell Tom ..." sends a mail
// to him ("Tell Tom that ..." with those words), "Write to Mia that ..." looks for her address first, "What does the offer cost?" opens the file that came with his mail, "Send Tom the plan" sends two files, one with "without the offer", "throw away ..." moves the shop's mail to the trash, "Tell the team in Slack" writes there, "Write a packing list in Notion", "Note the paint in Notion", "Answer Tom with Google", "Invite Miriam to yoga with Google", "Share the plan with Tom in Google", "Answer Tom with Microsoft", "Tell Jon with Microsoft", "Add the wood in Linear" and "Make the paint urgent in Linear" do that. It reads the
// tools' results, so an answer is only as right as they are.
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { sampleCalendars, startCalendarStandIn, type CalendarStandIn } from "./everyday-calendar-stand-in.mjs";
import { sampleDay, startMailStandIn, type MailStandIn } from "./everyday-mail-stand-in.mjs";
import { markWhatsNewSeen } from "./smoke-open-app.js";
import { freePort, SMOKE_AUTH_TOKEN, SMOKE_SERVER_AUTH_ENV, smokeHomeEnv, stopSmokeServer, waitForServer } from "./smoke-server-process.js";
import { startSmokeServer } from "./smoke-server-start.js";

const webServerDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
export const WORLD_MODEL = { provider: "openai-compatible", model: "room-model" };
export const MAIL_PASSWORD = "sample-app-password";

type Call = { name: string; arguments: Record<string, unknown> };
type Turn = { calls: Call[] } | { text: string };

const textOf = (content: unknown): string => (typeof content === "string" ? content : Array.isArray(content) ? content.map((part) => String((part as { text?: unknown } | null)?.text ?? "")).join("\n") : "");

/** "Thu 24 Dec 2026, 11:30 to 12:30" as the tools take a start. */
function startOf(when: string): string {
	const [, date = "", time = ""] = /^\w+ (\d+ \w+ \d+), (\d\d:\d\d)/.exec(when) ?? [];
	const day = new Date(`${date} 12:00 UTC`);
	return Number.isNaN(day.getTime()) ? when : `${day.toISOString().slice(0, 10)}T${time}`;
}

/** What the model does next, from the conversation and the tools it is given. */
function nextTurn(body: any): Turn {
	const messages: any[] = Array.isArray(body.messages) ? body.messages : [];
	// The room adds notes of its own after the person's words, so the last message that asks for something here counts.
	const asks = /answer today|tell tom|throw away|on today|calendar|invite tom|invitation|the lunch|tell me when|this room waits for|put the dentist|yoga every|write to|offer cost|the plan|without the offer|team in slack|with google|in google|with microsoft|in notion|in linear|my draft|the label|to tom and to miriam|make it shorter/i;
	const lastUser = messages.map((message) => message?.role === "user" && asks.test(textOf(message.content))).lastIndexOf(true);
	const asked = textOf(messages[lastUser]?.content).toLowerCase();
	const results = messages.slice(lastUser + 1).filter((message) => message?.role === "tool").map((message) => textOf(message.content));
	const mcp = (body.tools ?? []).find((tool: any) => tool?.function?.name === "mcp");
	const about = String(mcp?.function?.description ?? "");
	const key = (words: RegExp) => [...about.matchAll(/([\w-]+) is "([^"]+)"/g)].find(([, , shown]) => words.test(shown))?.[1];
	const [mail, calendar, slack, notion, linear, google, microsoft] = [key(/mail|gmx|web\.de/i), key(/calendar/i), key(/slack/i), key(/notion/i), key(/linear/i), key(/google/i), key(/microsoft/i)];
	const use = (server: string, tool: string, args: Record<string, unknown>): Turn => ({ calls: [{ name: "mcp", arguments: { tool: `${server.replace(/-/g, "_")}_${tool}`, server, args: JSON.stringify(args) } }] });
	const link = (what: string): Turn => ({ text: `Your ${what} isn't connected in this room yet.\n\n${/\[Connect \w+\]\(#connect-\w+\)/g[Symbol.match](about)?.find((one) => one.includes(what)) ?? "(no link was given)"}` });
	const said = results.at(-1) ?? "";
	if (/this room waits for ha(s|ve) come/.test(asked) && !/tell tom/.test(asked)) {
		if (!mail) return link("mail");
		const ids = asked.match(/\binbox:\d+:\d+/g) ?? [];
		if (results.length < ids.length) return use(mail, "read_mail", { id: ids[results.length]!.replace("inbox", "INBOX") });
		return { text: results.map((one) => `The school writes: ${/^Subject: (.*)$/m.exec(one)?.[1] ?? "I can't read it"}.`).join("\n\n") };
	}
	if (/tell me when/.test(asked)) return results.length === 0
		? { calls: [{ name: "suggest_task", arguments: { name: "School mails", instructions: "Tell me what the school wants, and by when.", repeat: "mail", mail_from: ["Linden School <office@linden-school.example.org>"] } }] }
		: { text: "It's ready for you to create." };
	if (/team in slack/.test(asked)) {
		if (!slack) return link("slack");
		if (results.length === 0) return use(slack, "slack_send_message", { channel_id: "C0GARDEN", message: "Hi all,\nthe wood comes on Tuesday." });
		return { text: /declined/i.test(said) ? "Nothing was sent." : "I told the team." };
	}
	if (/in notion/.test(asked)) {
		if (!notion) return link("notion");
		const did = (text: string): Turn => ({ text: /declined/i.test(said) ? "Nothing changed in Notion." : text });
		if (/packing list/.test(asked)) return results.length === 0
			? use(notion, "notion-create-pages", { pages: [{ properties: { title: "Packing list" }, content: "- Gloves\n- Tape measure\n- Something to drink" }] })
			: did("The packing list is in Notion.");
		if (results.length === 0) return use(notion, "notion-search", { query: "garden house" });
		const id = /"id":"([^"]+)"/.exec(results[0] ?? "")?.[1];
		return results.length === 1 ? use(notion, "notion-update-page", { page_id: id, command: "update_content", content_updates: [{ old_str: "Paint: not chosen yet", new_str: "Paint: linseed oil, dark green" }] }) : did("The page has the paint now.");
	}
	if (/(?:with|in) google/.test(asked)) {
		if (!google) return link("Google");
		const did = (text: string): Turn => ({ text: /declined|didn't do this|nothing was changed/i.test(said) ? `Nothing was done: ${said.split("\n")[0]}` : text });
		if (/what does tom/.test(asked)) return results.length === 0 ? use(google, "gmail_search_threads", { query: "from:tom" }) : { text: /oak or larch/.test(said) ? "Tom asks: oak or larch?" : "I can't see it." };
		if (results.length > 0) return did("That is done.");
		if (/answer tom/.test(asked)) return use(google, "gmail_send_message", { to: ["tom.reiter@example.org"], subject: "Re: Wood for the garden house", body: "Hi Tom,\n\nlarch, please.\n\nAnna", replyToMessageId: "m1" });
		if (/invite miriam/.test(asked)) return use(google, "calendar_create_event", { summary: "Yoga", startTime: "2027-01-05T18:00:00", endTime: "2027-01-05T19:00:00", attendeeEmails: ["miriam@example.org"], repeats: "weekly", location: "Linden School" });
		if (/move the choir/.test(asked)) return use(google, "calendar_update_event", { eventId: "e1", startTime: "2026-12-29T19:30:00", endTime: "2026-12-29T21:00:00" });
		if (/archive tom/.test(asked)) return use(google, "gmail_unlabel_thread", { threadId: "t1", labelIds: ["INBOX"] });
		if (/share the plan/.test(asked)) return use(google, "drive_share_file", { fileId: "f1", emailAddress: "tom.reiter@example.org", role: "commenter" });
		if (/the larch down/.test(asked)) return use(google, "sheets_update_values", { spreadsheetId: "f2", range: "Costs!A3:B4", values: [["Larch", 1210], ["Nails", 35.5]] });
		return use(google, "docs_update_doc", { documentId: "f1", requests: [{ insertText: { text: "Wood: larch, 24 boards", endOfSegmentLocation: {} } }, { replaceAllText: { containsText: { text: "oak" }, replaceText: "larch" } }] });
	}
	if (/with microsoft/.test(asked)) {
		if (!microsoft) return link("Microsoft");
		const id = /^\s*id: (\S+)$/m.exec(results[0] ?? "")?.[1] ?? "";
		const did = (text: string): Turn => ({ text: /declined|didn't do this|nothing was (?:changed|sent|saved)|connected for reading only|only read/i.test(said) ? `Nothing was done: ${said.split("\n")[0]}` : text });
		if (/what does tom/.test(asked)) return results.length === 0 ? use(microsoft, "search_mail", { from: "tom" }) : results.length === 1 && id ? use(microsoft, "read_mail", { id }) : { text: /oak or larch/i.test(said) ? "Tom asks: oak or larch?" : "I can't see it." };
		if (/answer tom/.test(asked)) return results.length === 0 ? use(microsoft, "search_mail", { from: "tom" }) : results.length === 1 ? use(microsoft, "send_mail", { to: ["tom.reiter@example.org"], subject: "Re: Wood for the garden house", text: "Hi Tom,\n\nlarch, please.\n\nAnna", answers_id: id }) : did("That is done.");
		if (/invite miriam/.test(asked)) return results.length === 0 ? use(microsoft, "add_event", { calendar: "Kalender", title: "Yoga", starts: "2027-01-05T18:00", ends: "2027-01-05T19:00", guests: ["miriam@example.org"], place: "Linden School", ...(/in teams/.test(asked) ? { teams_meeting: true } : {}) }) : did("That is done.");
		if (/the plan say/.test(asked)) return results.length === 0 ? use(microsoft, "search_files", { text: "plan" }) : results.length === 1 ? use(microsoft, "open_file", { id }) : did("The plan is in this room's Files.");
		if (/share the plan/.test(asked)) return results.length === 0 ? use(microsoft, "search_files", { text: "plan" }) : results.length === 1 ? use(microsoft, "share_onedrive_file", { id, name: "Garden plan.txt", people: ["tom.reiter@example.org"], may: "read", message: "Here is the plan." }) : did("That is done.");
		if (/keep the list/.test(asked)) return results.length === 0 ? use(microsoft, "save_to_onedrive", { files: ["Wood list.txt"] }) : did("That is done.");
		if (/throw the note/.test(asked)) return results.length === 0 ? use(microsoft, "search_files", { text: "notes" }) : results.length === 1 ? use(microsoft, "delete_onedrive_file", { id, name: "Notes.txt" }) : did("That is done.");
		if (/tell jon/.test(asked)) return results.length === 0 ? use(microsoft, "list_chats", { text: "jon" }) : results.length === 1 ? use(microsoft, "send_teams_chat", { id, chat: /^1\. (.+)$/m.exec(results[0]!)?.[1], text: "Hi Jon,\nyes, from nine o'clock." }) : did("That is done.");
		return { text: "I don't know that one." };
	}
	if (/in linear/.test(asked)) {
		if (!linear) return link("linear");
		if (/urgent/.test(asked) && results.length === 0) return use(linear, "save_issue", { id: "GAR-12", priority: 1, dueDate: "2026-12-30" });
		if (results.length === 0) return use(linear, "save_issue", { title: "Order the wood", team: "Garden", description: "Larch, 24 boards of 4 m.\nTom has the measurements." });
		return { text: /declined/i.test(said) ? "Nothing changed in Linear." : "The issue is saved." };
	}
	if (/my draft|the label/.test(asked)) {
		if (!mail) return link("mail");
		const draft = /my draft/.test(asked);
		if (results.length === 0) return use(mail, "search_mail", draft ? { folder: "drafts" } : { from: "tom" });
		const [found] = mailsIn(said);
		if (results.length === 1 && found) {
			if (!draft) return use(mail, "organise_mail", { action: /take off/.test(asked) ? "remove_label" : "add_label", folder: "Garden house", ...(/new/.test(asked) ? { new_folder: true } : {}), messages: [{ id: found.id, from: "tom.reiter@example.org", subject: found.subject }] });
			const letter = { to: ["Tom Reiter <tom.reiter@example.org>"], subject: "Wood for the garden house", text: "Hi Tom,\n\nwe take the larch. The plan is attached.\n\nAnna", draft: { id: found.id, subject: found.subject, files: ["Garden plan.pdf"] } };
			if (!/send/.test(asked)) return use(mail, "save_draft", letter);
			return /alone/.test(asked) ? use(mail, "send_mail", { ...letter, files: [] }) : use(mail, "save_attachments", { id: found.id });
		}
		const opened = /Now in this room's Files: "([^"]+)"/.exec(said)?.[1];
		if (results.length === 2 && opened) {
			const [mine] = mailsIn(results[0]!);
			return use(mail, "send_mail", { to: ["Tom Reiter <tom.reiter@example.org>"], subject: mine!.subject, text: "Hi Tom,\n\nwe take the larch. The plan is attached.\n\nAnna", draft: { id: mine!.id, subject: mine!.subject, files: ["Garden plan.pdf"] }, files: [opened] });
		}
		return { text: /declined/i.test(said) ? "Nothing changed." : said.split("\n")[0]! };
	}
	if (/write to/.test(asked)) {
		if (!mail) return link("mail");
		const [, name = "", words = ""] = /write to (\S+) that ([^\n.]+)/i.exec(textOf(messages[lastUser]?.content)) ?? [];
		if (results.length === 0) return use(mail, "find_person", { name });
		// The first person of the first frame, unless nobody there is known.
		const [, who, address] = /^1\. ([^<,\n]+?)(?:, in the address book)?(?: <\S+>, not in the address book)?\n(?:.*\n)*? {3}mail: (\S+@[^\s;]+)/m.exec(said) ?? /^1\. (.+?) <(\S+)>/m.exec(said) ?? [];
		if (results.length === 1) return !address ? { text: `I don't know ${name}'s address. What is it?` } : /^Nobody the person knows/.test(said) ? { text: `You never wrote to ${name}. ${who} wrote to you from ${address}. Is that the right address?` }
			: use(mail, "send_mail", { to: [`${who} <${address}>`], subject: "Saturday", text: `Hi ${name},\n\n${words}.\n\nAnna` });
		return { text: /declined/i.test(said) ? "Nothing was sent." : said.split("\n")[0]! };
	}
	if (/offer cost/.test(asked)) {
		if (!mail) return link("mail");
		if (results.length === 0) return use(mail, "needs_answer", {});
		if (results.length === 1) return use(mail, "save_attachments", { id: mailsIn(said).find((one) => /^tom\b/i.test(one.from))?.id });
		if (results.length === 2) return { calls: [{ name: "read_file", arguments: { name: /Now in this room's Files: "([^"]+)"/.exec(said)?.[1] ?? "nothing" } }] };
		return { text: `${/Oak: [\d,]+ euros/.exec(said)?.[0] ?? "I can't see it"}, ${/Larch: [\d,]+ euros/.exec(said)?.[0] ?? ""}. ${/The offer holds[^.]*\./.exec(said)?.[0] ?? ""}` };
	}
	// Two mails, and a word about the first one makes the room ask about the second one first, as some do.
	if (/to tom and to miriam|make it shorter/.test(asked)) {
		if (!mail) return link("mail");
		const tom = (text: string) => use(mail, "send_mail", { to: ["Tom Reiter <tom.reiter@example.org>"], subject: "Wood", text });
		const miriam = use(mail, "send_mail", { to: ["Miriam <miriam@example.org>"], subject: "Lake", text: "Hi Miriam,\n\nSaturday is fine.\n\nAnna" });
		if (/make it shorter/.test(asked)) return results.length === 0 ? miriam : results.length === 1 ? tom("Larch, please.") : { text: "That is all." };
		return results.length === 0 ? tom("Hi Tom,\n\nwe thought about it for long, and we take the larch.\n\nAnna") : results.length === 1 ? miriam : { text: "That is all." };
	}
	if (/the plan|without the offer/.test(asked)) {
		if (!mail) return link("mail");
		if (results.length === 0) return use(mail, "send_mail", { to: ["Tom Reiter <tom.reiter@example.org>"], subject: "Plan for the garden house", text: "Hi Tom,\n\nhere is the plan, with your offer beside it.\n\nAnna", files: ["plans/Garden plan.csv", ...(/without the offer/.test(asked) ? [] : ["Offer garden house.pdf"])] });
		return { text: /declined/i.test(said) ? "Nothing was sent." : said.replace(/^Error: /, "").split("\n")[0] };
	}
	if (/answer today|tell tom|throw away/.test(asked)) {
		if (!mail) return link("mail");
		if (/tell tom/.test(asked)) {
			if (results.length === 0) return use(mail, "needs_answer", {});
			const toms = mailsIn(said).find((one) => /^tom\b/i.test(one.from));
			if (results.length === 1) return use(mail, "send_mail", { to: ["tom.reiter@example.org", ...(/tell tom and lea/.test(asked) ? ["Lea <lea@example.org>"] : [])], subject: toms ? `Re: ${toms.subject}` : "Hello", text: `Hi Tom,\n\n${/tell tom(?: and lea)? that ([^\n.]+)/i.exec(textOf(messages[lastUser]?.content))?.[1] ?? "yes, let's do it. Please go ahead"}.\n\nAnna`, ...(toms ? { answers_id: toms.id } : {}) });
			return { text: /has not been done/i.test(said) ? "I've written the answer to Tom. It hasn't gone out: it waits for your yes." : /declined/i.test(said) ? "Nothing was sent." : said.split("\n")[0] };
		}
		if (/throw away/.test(asked)) {
			if (results.length === 0) return use(mail, "search_mail", { from: "news@shop.example.org" });
			const [found] = mailsIn(said);
			if (results.length === 1 && found) return use(mail, "organise_mail", { action: "move_to_trash", messages: [{ id: found.id, from: "news@shop.example.org", subject: found.subject }] });
			return { text: said.split("\n")[0] };
		}
		return results.length === 0 ? use(mail, "needs_answer", {}) : { text: answerFrom(said) };
	}
	if (/invitation/.test(asked)) {
		if (mail && !calendar) {
			if (results.length === 0) return use(mail, "invitations_in_mail", {});
			const [, id, title, when, starts, by] = /id: (\S+)\n\s+Event: (.*)\n\s+When: (.*)\n\s+starts: (\S+)(?:\n.*)*?\n\s+invited by: (.*)/.exec(results[0] ?? "") ?? [];
			const answer = /say yes/.test(asked) ? "yes" : /say no/.test(asked) ? "no" : null;
			if (results.length === 1 && answer && id) return use(mail, "answer_invitation_by_mail", { id, title, starts, invited_by: by, answer, ...(/tell him/.test(asked) ? { message: "Hi Tom,\nI'll bring the cake.\nAnna" } : {}) });
			if (answer) return { text: /^(Said|Declined)/.test(said) ? said.split("\n")[0]! : `I sent no answer. ${said.split("\n")[0]}` };
			return { text: title ? `One invitation came by mail:\n\n${title}, ${when}, from ${by}` : "No invitation waits." };
		}
		if (!calendar) return link("calendar");
		if (results.length === 0) return use(calendar, "open_invitations", {});
		const open = said.split(/^(?=- )/m).slice(1).map((one) => ({ title: /: ([^\n]*)/.exec(one.slice(one.indexOf(" to ")))?.[1], when: /^- (.*? to \d\d:\d\d)/.exec(one)?.[1], id: /^ {2}id: (\S+)/m.exec(one)?.[1], by: /^ {2}invited by: (.*)$/m.exec(one)?.[1], clash: /^ {2}at the same time: (.*)$/m.exec(one)?.[1] }));
		const answer = /say yes/.test(asked) ? "yes" : /say maybe/.test(asked) ? "maybe" : /say no/.test(asked) ? "no" : null;
		const meant = open.find(({ by }) => by && asked.includes(by.split(" ")[0]!.toLowerCase()));
		if (results.length === 1 && answer && meant) return use(calendar, "answer_invitation", { calendar: "Work", id: meant.id, title: meant.title, starts: startOf(meant.when ?? ""), invited_by: meant.by, answer });
		if (results.length > 1) return { text: /declined by|not run|didn't run|the person said no/i.test(said) || /declined/i.test(said) && !/^Declined /.test(said) ? "I sent no answer." : said.split("\n").slice(0, 2).join("\n") };
		return { text: open.map(({ title, when, by, clash }) => `- **${title}**, ${when}, from ${by?.replace(/ <.*/, "")}${clash ? `. You have ${clash} then.` : ""}`).join("\n") };
	}
	if (/invite tom|the lunch/.test(asked) && mail && !calendar) {
		const day = new Date(Date.now() + 9 * 86_400_000).toISOString().slice(0, 10);
		const title = "Lunch about the garden house", place = "Café Süd, Marktgasse 12";
		const end = (text: string): Turn => ({ text: /declined/i.test(said) ? "Nobody was told, and nothing was sent." : text });
		if (/invite tom/.test(asked)) return results.length === 0
			? use(mail, "invite_by_mail", { title, starts: `${day}T12:30`, ends: `${day}T13:30`, place, guests: ["Tom Reiter <tom.reiter@example.org>", "mia.keller@example.org"], message: "Hi both,\n\nlet's choose the wood over lunch. Tom, please bring the samples.\n\nAnna" })
			: end(said.split("\n")[0]!);
		if (results.length === 0) return use(mail, "sent_invitations", {});
		const id = /^1\. id: (\S+)/m.exec(said)?.[1], guests = [...said.matchAll(/^ {3}- (.*?): /gm)].map((one) => one[1]!);
		if (/who comes/.test(asked)) return { text: [...said.matchAll(/^ {3}(- .*)$/gm)].map((one) => one[1]).join("\n") };
		if (results.length === 1) return /call off/.test(asked) ? use(mail, "call_off_by_mail", { id, title, starts: `${day}T13:00`, guests_now: guests, message: "Hi all,\n\nI'm ill, so no lunch this time.\n\nAnna" })
			: use(mail, "change_invitation_by_mail", { id, title_now: title, starts_now: `${day}T12:30`, guests_now: guests, title, starts: `${day}T13:00`, ends: `${day}T14:00`, place, add_guests: ["Jo Lang <jo@example.org>"], message: "Hi all,\n\nhalf an hour later, and Jo joins us.\n\nAnna" });
		return end(said.split("\n")[0]!);
	}
	if (/invite tom|the lunch/.test(asked)) {
		if (!calendar) return link("calendar");
		const friday = new Date();
		friday.setDate(friday.getDate() + 7 + ((12 - friday.getDay()) % 7));
		const day = `${friday.getFullYear()}-${String(friday.getMonth() + 1).padStart(2, "0")}-${String(friday.getDate()).padStart(2, "0")}`;
		const end = (text: string): Turn => ({ text: /declined/i.test(said) ? "Nobody was told, and nothing changed." : text });
		if (/invite tom/.test(asked)) return results.length === 0
			? use(calendar, "add_event", { calendar: "Work", title: "Lunch about the garden house", starts: `${day}T12:30`, ends: `${day}T13:30`, place: "Café Süd, Marktgasse 12", notes: "Hi both,\n\nlet's choose the wood over lunch. Tom, please bring the samples.\n\nAnna", guests: ["Tom Reiter <tom.reiter@example.org>", "mia.keller@example.org"] })
			: end(said.split("\nThe person changed")[0]!.split("\n").slice(0, -1).join("\n"));
		if (results.length === 0) return use(calendar, "list_events", { from: day, to: day });
		const [id, guests] = [/^- .*Lunch about[^\n]*\n {2}id: (\S+)/m.exec(said)?.[1], /^ {2}guests: (.*)$/m.exec(said)?.[1]?.split("; ") ?? []];
		if (/who comes/.test(asked)) return { text: guests.map((guest) => `- ${guest.replace(/ <[^>]*>/, "")}`).join("\n") };
		const now = { calendar: "Work", id, title: "Lunch about the garden house", guests_now: guests.map((guest) => guest.replace(/: [^:]*$/, "")) };
		if (results.length === 1) return /call off/.test(asked) ? use(calendar, "remove_event", { ...now, starts: `${day}T12:30` }) : use(calendar, "change_event", { ...now, starts_now: /no time/.test(asked) ? day : `${day}T12:30`, starts: `${day}T13:00`, add_guests: ["Jo Lang <jo@example.org>"] });
		return end(said.split("\n")[0]);
	}
	if (/put the dentist|yoga every/.test(asked)) {
		if (!calendar) return link("calendar");
		const to = new Date(Date.now() + 86_400_000);
		const yoga = /yoga/.test(asked);
		if (yoga) to.setDate(to.getDate() + ((9 - to.getDay()) % 7));
		const day = `${to.getFullYear()}-${String(to.getMonth() + 1).padStart(2, "0")}-${String(to.getDate()).padStart(2, "0")}`;
		const event = yoga ? { title: "Yoga", starts: `${day}T18:00`, ends: `${day}T19:15`, place: "Studio 2", repeats: "weekly", repeat_times: 10 } : { title: "Dentist", starts: `${day}T11:00`, ends: `${day}T11:45`, place: "12 Mill Lane", notes: "Bring the insurance card." };
		if (results.length === 0) return /in my own/.test(asked) ? use(calendar, "add_event", { calendar: "Home", ...event }) : use(calendar, "prepare_event", event);
		return { text: /declined/i.test(said) ? "Nothing was added." : /^Filled in/.test(said) ? `${event.title} is filled in. Press the button to add it.` : said.split("\n")[0]! };
	}
	if (/on today|calendar/.test(asked)) {
		if (!calendar) return link("calendar");
		const day = new Date();
		const today = `${day.getFullYear()}-${String(day.getMonth() + 1).padStart(2, "0")}-${String(day.getDate()).padStart(2, "0")}`;
		return results.length === 0 ? use(calendar, "list_events", { from: today, to: today }) : { text: `Today:\n\n${said.split("\n").filter((line) => /^\s*- /.test(line)).map((line) => line.trim()).join("\n")}` };
	}
	return { text: "Done." };
}

interface ToldMail { id: string; subject: string; from: string; wants: string | null }

/** The mails of a list, by the lines the mail program writes. */
function mailsIn(said: string): ToldMail[] {
	return said.split(/\n(?=\s*\d+\. ")/).flatMap((block) => {
		const head = /^\s*\d+\. "(.*)" from (.+?)(?: <[^>]*>)?\s*$/m.exec(block);
		const id = /^\s*id: (\S+)/m.exec(block)?.[1];
		return head && id ? [{ id, subject: head[1], from: head[2], wants: /Seems to ask: "(.+)"/.exec(block)?.[1] ?? null }] : [];
	});
}

/** The mails of needs_answer as a person would want them told: who, about what, and what they want. */
function answerFrom(said: string): string {
	const mails = mailsIn(said);
	if (mails.length === 0) return said;
	return `${mails.length} ${mails.length === 1 ? "mail waits" : "mails wait"} for your answer.\n\n${mails.map((mail) => `- **${mail.from}**, "${mail.subject}"${mail.wants ? `: ${mail.wants}` : ""}`).join("\n")}`;
}

export interface EverydayWorld {
	port: number;
	baseUrl: string;
	home: string;
	agentDir: string;
	mail: MailStandIn;
	calendar: CalendarStandIn;
	address: string;
	/** How long the model thinks before each answer, in ms: 0 unless a smoke needs time to write meanwhile. */
	thinks: number;
	/** Everything the model was sent, whole. */
	requests: string[];
	/** Ends exxperts with no time to tidy up, as a power cut does, and starts it again. */
	cut(): Promise<void>;
	/** The server's own output, for what must never be in it. */
	output: () => string;
	close(): Promise<void>;
}

export async function startEverydayWorld(options: { port?: number; keyStore?: string; env?: Record<string, string>; rooms?: boolean; gmail?: boolean } = {}): Promise<EverydayWorld> {
	// Packages from before this code's patch: the look before a question is skipped there, and a check would wait for words that never come.
	const adapter = path.join(path.dirname(fileURLToPath(import.meta.url)), "../../../node_modules/pi-mcp-adapter/proxy-modes.ts");
	if (!fs.readFileSync(adapter, "utf8").includes("askConnector:")) throw new Error("The installed packages are older than this code: run npm ci, then this check again.");
	const root = fs.mkdtempSync(path.join(os.tmpdir(), "exxperts-everyday-"));
	const home = path.join(root, "home");
	const agentDir = path.join(home, ".exxperts", "agent");
	const appRoot = path.join(home, ".exxperts", "app");
	const agentsRoot = path.join(appRoot, "personalized-agents");
	const day = sampleDay();
	const mail = await startMailStandIn({ address: day.address, password: MAIL_PASSWORD, messages: day.messages, sent: day.sent, gmail: options.gmail });
	const calendar = await startCalendarStandIn({ user: day.address, password: MAIL_PASSWORD, calendars: sampleCalendars(new Date(), day.address) });
	const requests: string[] = [];
	const world = { thinks: 0 };
	let calls = 0;
	const chunk = (payload: unknown) => `data: ${JSON.stringify(payload)}\n\n`;
	const gateway = http.createServer((req, res) => {
		let body = "";
		req.on("data", (part) => { body += part; });
		req.on("end", async () => {
			// A look at which models there are asks none of them.
			if (req.method === "POST") requests.push(body);
			if (world.thinks > 0) await new Promise((resolve) => setTimeout(resolve, world.thinks));
			const parsed = JSON.parse(body || "{}");
			const turn: Turn = (parsed.tools ?? []).length > 0 ? nextTurn(parsed) : { text: "Mail and calendar" };
			const base = { id: `cmpl_${requests.length}`, object: "chat.completion.chunk", created: Math.floor(Date.now() / 1000), model: String(parsed.model ?? WORLD_MODEL.model) };
			res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache", connection: "keep-alive" });
			if ("calls" in turn) {
				res.write(chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", tool_calls: turn.calls.map((call, index) => ({ index, id: `call_${(calls += 1)}`, type: "function", function: { name: call.name, arguments: JSON.stringify(call.arguments) } })) }, finish_reason: null }] }));
				res.write(chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }], usage: { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 } }));
			} else {
				res.write(chunk({ ...base, choices: [{ index: 0, delta: { role: "assistant", content: turn.text }, finish_reason: null }] }));
				res.write(chunk({ ...base, choices: [{ index: 0, delta: {}, finish_reason: "stop" }], usage: { prompt_tokens: 150, completion_tokens: 30, total_tokens: 180 } }));
			}
			res.write("data: [DONE]\n\n");
			res.end();
		});
	});
	await new Promise<void>((resolve) => gateway.listen(0, "127.0.0.1", resolve));
	const gatewayUrl = `http://127.0.0.1:${(gateway.address() as AddressInfo).port}/v1`;
	const write = (file: string, value: unknown) => {
		fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 });
		fs.writeFileSync(file, JSON.stringify(value, null, 2), { mode: 0o600 });
	};
	fs.mkdirSync(agentsRoot, { recursive: true, mode: 0o700 });
	write(path.join(agentDir, "models.json"), { providers: { "openai-compatible": { name: "Synthetic Gateway", baseUrl: gatewayUrl, api: "openai-completions", models: [{ id: WORLD_MODEL.model, name: "Room Model", reasoning: false, input: ["text"], cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, contextWindow: 128000, maxTokens: 4096 }] } } });
	write(path.join(agentDir, "auth.json"), { "openai-compatible": { type: "api_key", key: "synthetic-everyday" } });
	write(path.join(appRoot, "openai-compatible-ai-profile.json"), { profileId: "openai-compatible", providerId: "openai-compatible", label: "Synthetic Gateway", roomModels: [{ modelId: WORLD_MODEL.model, label: "Room Model" }], maintenanceModel: WORLD_MODEL.model });
	write(path.join(appRoot, "persistent-agent-ai-profile.json"), { profileId: "openai-compatible" });

	const port = options.port ?? (await freePort());
	const start = (): ChildProcess => startSmokeServer({
		// The key store of the computer the smoke runs on is the person's own: off, unless a smoke brings a stand-in.
		env: { ...process.env, ...smokeHomeEnv(home), EXXPERTS_CODING_AGENT_DIR: agentDir, EXXETA_PERSISTENT_AGENTS_ROOT: agentsRoot, PORT: String(port), ...SMOKE_SERVER_AUTH_ENV, EXXETA_HOME: path.resolve(webServerDir, "..", ".."), EXXPERTS_KEY_STORE: options.keyStore ?? "off", ...options.env } as NodeJS.ProcessEnv,
	});
	let output = "";
	let server = start();
	const up = async () => {
		server.stdout?.on("data", (part) => { output += part; });
		server.stderr?.on("data", (part) => { output += part; });
		await waitForServer(server as never, `http://127.0.0.1:${port}`, 60_000);
	};
	await up();
	await markWhatsNewSeen(`http://127.0.0.1:${port}`);
	return Object.assign(world, {
		port,
		baseUrl: `http://127.0.0.1:${port}`,
		home,
		agentDir,
		mail,
		calendar,
		address: day.address,
		requests,
		output: () => output,
		cut: async () => {
			const gone = new Promise((resolve) => server.once("exit", resolve));
			if (process.platform === "win32") server.kill("SIGKILL");
			else process.kill(-server.pid!, "SIGKILL");
			await gone;
			server = start();
			await up();
		},
		close: async () => {
			await stopSmokeServer(server as never);
			gateway.closeAllConnections();
			gateway.close();
			await Promise.all([mail.close(), calendar.close()]);
			fs.rmSync(root, { recursive: true, force: true });
		},
	});
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
	const world = await startEverydayWorld({ port: Number(process.argv[2]) || undefined });
	console.log(`Open      ${world.baseUrl}/auth/session?token=${SMOKE_AUTH_TOKEN}
Mail      ${world.address}, password ${MAIL_PASSWORD}
          incoming 127.0.0.1 port ${world.mail.imapPort}, outgoing 127.0.0.1 port ${world.mail.smtpPort}, no encryption
Calendar  link ${world.calendar.linkUrl}
          or account at ${world.calendar.url}, same name and password
Stop it with Ctrl+C.`);
	for (const signal of ["SIGINT", "SIGTERM"] as const) process.on(signal, () => void world.close().then(() => process.exit(0)));
}
