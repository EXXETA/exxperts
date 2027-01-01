import type { MadeFile } from "../../web-server/src/room-folder-shapes";
import { lastName } from "./step-lines";

const PICTURE = /\.(?:png|jpe?g|gif|webp)$/i;
/** With more than these every one keeps its card: a list of names is read sooner than a wall of pictures. */
const MOST_SHOWN = 3;

/**
 * Those of an answer's files that stand under it as pictures (components/picture-made.tsx): new ones it hands over, since it
 * names them or made nothing else. One a command only left behind on its way to another file keeps its card, and so does one
 * the answer shows itself.
 */
export function picturesHandedOver<Made extends Pick<MadeFile, "path" | "created">>(files: readonly Made[], words: string): readonly Made[] {
	const shownByIt = [...words.matchAll(/!\[[^\]]*\]\(([^)]*)\)/g)].map((picture) => picture[1]!.replaceAll("%20", " "));
	const handed = files.filter(({ path, created }) => {
		const name = lastName(path);
		return created && PICTURE.test(name) && (files.length === 1 || words.includes(name)) && !shownByIt.some((at) => at.includes(name));
	});
	return handed.length > MOST_SHOWN ? [] : handed;
}
