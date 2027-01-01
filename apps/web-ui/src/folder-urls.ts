/** The header the folder routes take from the app's own page at the computer. */
export const LOCAL_ACTION = { "X-Exxperts-Local-Action": "folder-files" };
export const folderUrl = (roomId: string, folder?: string) => `/api/persistent-agents/${encodeURIComponent(roomId)}/folder${folder === undefined ? "" : `?path=${encodeURIComponent(folder)}`}`;
/** A folder file's bytes, and a workbook's or deck's view, for the side panel. */
export const folderFileUrl = (roomId: string, file: string) => `${folderUrl(roomId)}/file?path=${encodeURIComponent(file)}`;
