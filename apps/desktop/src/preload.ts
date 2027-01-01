// The app page's few ways to the shell. Each call is answered only for the
// window it belongs to and only for the app's own page there (main.ts): a page
// opened beside it, a file shown in a frame and another site get nothing.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("exxpertsShell", {
  // The shell says how a download of the server's ended (download-told.ts), so the page can wait for it.
  tellsDownloads: true,
  settings: () => ipcRenderer.invoke("shell:settings"),
  appearanceChosen: () => ipcRenderer.send("shell:appearance"),
  zoomed: () => ipcRenderer.send("shell:zoomed"),
  onFull: (does: (full: boolean) => void) => { ipcRenderer.on("shell:full", (_event, full: boolean) => does(full === true)); },
  covered: () => ipcRenderer.invoke("shell:covered"),
  setLogin: (on: boolean) => ipcRenderer.invoke("shell:login", on === true),
  setAskKeys: (keys: string | true | null) => ipcRenderer.invoke("shell:ask-keys", keys),
  setPointKeys: (keys: string | true | null) => ipcRenderer.invoke("shell:point-keys", keys),
  setDeskDoor: (on: boolean) => ipcRenderer.invoke("shell:desk-door", on),
  lookForUpdate: () => ipcRenderer.invoke("shell:look-for-update"),
  ask: {
    size: (height: number) => ipcRenderer.send("ask:size", height),
    chat: (roomId: string) => ipcRenderer.send("ask:chat", roomId),
    close: () => ipcRenderer.send("ask:close"),
    openInApp: (roomId: string | null, unsent?: string, files?: string) => ipcRenderer.send("ask:open", roomId, unsent, files),
    point: (adding?: boolean) => ipcRenderer.send("ask:point", adding === true),
    picked: () => ipcRenderer.invoke("ask:picked"),
    onPicked: (hear: () => void) => { ipcRenderer.on("ask:picked-new", () => hear()); },
    readPicture: (at: number) => ipcRenderer.invoke("ask:read-picture", at),
    callWith: () => ipcRenderer.invoke("ask:call-with"),
    pastedIsNew: () => ipcRenderer.invoke("ask:pasted-is-new"),
    unpick: (at?: number) => ipcRenderer.send("ask:unpick", at),
    face: (face: unknown) => ipcRenderer.send("ask:face", face),
    listens: (on: boolean) => ipcRenderer.send("ask:listens", on),
  },
  menu: {
    tell: (menus: unknown) => ipcRenderer.send("menu:tell", menus),
    role: (role: string) => ipcRenderer.send("menu:role", role),
    act: (act: string) => ipcRenderer.send("menu:act", act),
  },
  rooms: {
    popOut: (roomId: string, begun?: string) => ipcRenderer.send("rooms:pop-out", roomId, begun),
    begun: () => ipcRenderer.invoke("rooms:begun"),
    backToApp: (roomId: string | null, begun?: string) => ipcRenderer.send("rooms:back", roomId, begun),
    point: (roomId: string) => ipcRenderer.invoke("rooms:point", roomId),
    keepOnTop: (on: boolean | null) => ipcRenderer.invoke("rooms:on-top", on),
  },
});
