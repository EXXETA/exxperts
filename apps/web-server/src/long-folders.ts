/**
 * Windows starts no program in a folder whose path has this many letters or more, and Node then throws an error at the
 * program's pipes that nobody can catch, which would end the server. So every start in a folder a person may have
 * chosen asks here first. Files in such a folder open and are written as any others.
 */
const WINDOWS_START_MAX = 258;
export const programStartsIn = (folder: string, platform: NodeJS.Platform = process.platform): boolean => platform !== "win32" || folder.length < WINDOWS_START_MAX;

/** Why no command runs in such a room's folder, for the room; null where commands can start. */
export const folderTooDeep = (folder: string, platform: NodeJS.Platform = process.platform): string | null =>
	programStartsIn(folder, platform) ? null : `No command was run: the path of this room's folder has ${folder.length} letters, and Windows starts no program in a folder with ${WINDOWS_START_MAX} or more. The file tools still work here. Tell the user, who can choose a folder with a shorter path or move this one higher up.`;
