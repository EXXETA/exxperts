// The door on the screen (desk-door.ts) says only how it is touched.
import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("door", Object.fromEntries(["grab", "move", "drop", "press", "menu"].map((each) => [each, () => ipcRenderer.send(`door:${each}`)])));
