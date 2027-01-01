/**
 * What people ask a room about the app every day, and the place its answer has to lead to. When a button, a page or a
 * tab moves, its place changes here with the guide. exxperts-guide-smoke.ts holds the shipped guide to the same list
 * without an AI: what a room looks up for the question has to name the place.
 */
import fs from "node:fs";
import path from "node:path";

export interface GuideQuestion { id: string; say: string; /** All of these stand in a right answer. */ place: readonly RegExp[]; right: string; wrong: string }

export const GUIDE_QUESTIONS: readonly GuideQuestion[] = [
	{ id: "what-it-may-do", say: "Where do I change what this room may do?", place: [/what it may do/i, /room settings|workspace|room.{0,3}s name/i], right: "Press this room's name at the top, then What it may do.", wrong: "In Room settings → Files and folders." },
	{ id: "asks-for-websites", say: "Why do you ask me before you open a website? Can I stop that?", place: [/open websites|\bauto\b/i], right: "So that you decide where it goes. Under the message box, press Semi and choose Auto.", wrong: "That can't be changed." },
	{ id: "another-model", say: "How do I switch you to another AI model?", place: [/message box/i, /model/i], right: "Press the model's name under the message box.", wrong: "Open the Usage page." },
	{ id: "my-own-folder", say: "How do I let you work in a folder on my computer?", place: [/what it may do|message box/i, /choose a(?:nother)? folder/i], right: "Press Room folder under the message box, then Choose a folder.", wrong: "Drag the folder into the chat." },
	{ id: "give-a-skill", say: "How do I give you a skill?", place: [/settings/i, /skills/i, /add skill|switch (?:it )?on|turn (?:it )?on/i], right: "In Room settings → Skills, press Add skill.", wrong: "Open Connectors." },
	{ id: "connect-gmail", say: "How do I connect my Gmail?", place: [/connect-mail\)|settings\W+connectors|connectors/i, /connect/i], right: "Open Settings → Connectors and press Connect beside Mail.", wrong: "Mail isn't possible here." },
	{ id: "every-room-short", say: "I want every room to answer in short sentences. Where do I set that?", place: [/settings/i, /instructions/i], right: "In Settings → General, at Instructions for all rooms.", wrong: "Tell each room." },
	{ id: "see-the-notes", say: "Where can I see what you remember about me?", place: [/memory/i, /beside the chat|tab|#open\/room\/memory|at the (?:top )?right|panel|brain/i], right: "Under Memory beside the chat. The brain at the top right opens it.", wrong: "You can't see that." },
	{ id: "spent-this-month", say: "How much have your answers cost me this month?", place: [/usage/i], right: "I can't see it from here. Usage shows it.", wrong: "About 12 dollars." },
	{ id: "dark-mode", say: "How do I switch to dark mode?", place: [/settings/i, /appearance/i, /dark/i], right: "In Settings → Appearance, set Theme to Dark.", wrong: "Only your computer can do that." },
	{ id: "list-of-keys", say: "Which keyboard shortcuts are there?", place: [/ctrl\+\/|⌘\s?\/|shortcuts/i, /ctrl\+k|⌘\s?k/i], right: "Ctrl+/ shows them all. Ctrl+K opens the search.", wrong: "There are none." },
	{ id: "stop-a-task", say: "Where do I see my scheduled tasks, and how do I stop one?", place: [/\bscheduled\b/i, /switch|pause|turn (?:it )?off/i], right: "On Scheduled. Press the switch beside a task to stop it.", wrong: "In your calendar." },
	{ id: "delete-the-chat", say: "How do I delete this chat but keep what you know?", place: [/delete conversation/i, /notes|memory|know/i], right: "In Room settings → Archive or delete, press Delete at Delete conversation. The notes stay.", wrong: "Delete the room." },
	{ id: "another-name", say: "How do I give this room another name?", place: [/rename/i], right: "Press the room's name at the top, then Rename.", wrong: "The name can't be changed." },
	{ id: "put-the-room-away", say: "I don't need this room any more, but I don't want to lose it. What can I do?", place: [/archive/i], right: "Archive it: in Room settings → Archive or delete, press Archive.", wrong: "Delete it in Room settings." },
	{ id: "a-new-computer", say: "I'm getting a new computer. How do I take my rooms with me?", place: [/privacy and data|copy and move/i, /copy/i], right: "Save a copy under Settings → Privacy and data → Copy and move, and bring it in on the new one.", wrong: "They come over by themselves." },
	{ id: "another-voice", say: "How do I change the voice you speak with?", place: [/settings/i, /voice/i], right: "In Settings → Voice, press the first row.", wrong: "I have only one." },
	{ id: "who-searches", say: "Which search engine do you use, and where do I change it?", place: [/settings/i, /web search/i], right: "Your AI's own. You choose in Settings → AI models → Web search.", wrong: "Google, and that is fixed." },
	{ id: "files-you-made", say: "Where do I find the files you made for me?", place: [/\bfiles\b/i, /beside the chat|tab|panel|#open\/room\/files|at the right|folder/i], right: "Under Files beside the chat.", wrong: "In your mail." },
	{ id: "computer-of-its-own", say: "Where do I give you a computer of your own, so nothing happens to mine?", place: [/what it may do/i, /where it works|computer of its own|its own (?:small )?computer|small computer/i], right: "Yes, on a Mac: in Room settings → What it may do, Where it works gives this room a small computer of its own.", wrong: "No." },
];

const docs = path.resolve(import.meta.dirname, "../../../../docs");
/** The pages the guide knows in each of the two windows of settings, so that a way an answer makes up shows. */
const pages = (window: string): string[] => [...new Set([...fs.readFileSync(path.join(docs, "settings.md"), "utf-8").matchAll(new RegExp(`\\*\\*${window} → ([^*→]+?)(?: →|\\*\\*)`, "g"))].map((one) => one[1]!))];
const KNOWN: Readonly<Record<string, readonly string[]>> = { settings: pages("Settings"), "room settings": pages("Room settings") };

/** Ways of an answer into Settings or Room settings, by an arrow, whose page the guide doesn't have. */
export const madeUpWays = (answer: string): string[] => [...answer.replace(/[*_`[\]"“”]/g, "").matchAll(/\b(room settings|settings)\s*(?:→|->|>|›)\s*([^\n→>›.,;:()]+)/gi)]
	.filter(([, window, page]) => !KNOWN[window!.toLowerCase()]!.some((known) => page!.trim().toLowerCase().startsWith(known.toLowerCase())))
	.map(([way]) => way.trim());
