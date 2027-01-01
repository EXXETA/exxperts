import { apiFetch } from "./api";

export const DOWNLOAD_FOR_WORD = "Download for Word";
export const COULDNT_MAKE_WORD = "That couldn't be made into a Word file.";
export const NOT_MADE_FOR_WORD = `${COULDNT_MAKE_WORD} Download the file itself instead.`;

/** Whether a file is text with Markdown's marks, which most programs show as marks. */
export const isMarkdown = (name: string) => /\.md$/i.test(name);

/** Takes a Markdown file of the room's to the person's downloads as a Word document. */
export async function downloadForWord(url: string, name: string, init?: RequestInit): Promise<void> {
	const answer = await apiFetch(url, init);
	if (!answer.ok) throw new Error(`The file couldn't be read (${answer.status})`);
	await textForWord(await answer.text(), name);
}

/** The same with words the page holds already, as a report's. */
export async function textForWord(text: string, name: string): Promise<void> {
	const { wordFrom, WORD_TYPE } = await import("./word-copy");
	saveAs(new Blob([await wordFrom(text) as BlobPart], { type: WORD_TYPE }), `${name.replace(/\.md$/i, "")}.docx`);
}

/** To the person's downloads, under that name. */
export function saveAs(bytes: Blob, name: string): void {
	const address = URL.createObjectURL(bytes);
	const link = document.createElement("a");
	link.href = address;
	link.download = name;
	link.click();
	// The browser reads it after the click.
	window.setTimeout(() => URL.revokeObjectURL(address), 60_000);
}
