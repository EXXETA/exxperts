import { confirmChoice } from "../confirm-dialog";

/** What a saver (file-saver.ts) tells of the changes it holds. */
interface Held {
	readonly asksFirst: boolean;
	readonly stays: boolean;
	/** Its changes were let go, and it keeps and saves nothing any more. */
	readonly wasLetGo: boolean;
	save(all: boolean): Promise<boolean>;
	letGo(): void;
}

/**
 * A file is about to close. What isn't saved is asked about; a save that is on its way is waited for. False: the person
 * stays, or what they changed can't be saved and a question about it stands. A file that only can't be reached now closes,
 * and is saved behind it.
 */
export async function mayLeave(name: string, saver: Held): Promise<boolean> {
	if (saver.asksFirst) {
		const choice = await confirmChoice({ title: `Save your changes to ${name}?`, confirmLabel: "Save", alternateLabel: "Don't save" });
		if (choice === "cancel") return false;
		if (choice === "alternate") {
			saver.letGo();
			return true;
		}
	}
	return (await saver.save(true)) || !saver.stays;
}

/** Asked from outside the editor, by what would close or cover it (files-first.ts). Whatever comes of that, an editor whose changes were let go ends: what stands in it, and what would be typed after, is kept nowhere any more. */
export async function askedToLeave(may: Promise<boolean>, saver: Held, ends: () => void): Promise<boolean> {
	const goes = await may;
	if (goes && saver.wasLetGo) ends();
	return goes;
}
