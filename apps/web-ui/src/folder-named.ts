/** A folder's name; where the room has another of that name, with the folder it lies in: "Trips (Documents)". */
export function folderNamed(name: string, path: string | undefined, all: readonly { name: string; path?: string }[]): string {
	const around = path?.split(/[\\/]/).filter(Boolean).at(-2);
	return around && all.some((each) => each.name === name && each.path !== path) ? `${name} (${around})` : name;
}
