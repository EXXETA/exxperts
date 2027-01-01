// The page over the screen (pointing-page.ts) tells the shell where the
// pointer is, and hears nothing back but where to draw.
import { contextBridge, ipcRenderer } from "electron";

type Spot = { x: number; y: number };
contextBridge.exposeInMainWorld("pointer", {
  at: (spot: Spot) => ipcRenderer.send("point:at", spot),
  press: (spot: Spot | null, more: boolean) => ipcRenderer.send("point:press", spot, more),
  frame: (from: Spot, to: Spot, more: boolean) => ipcRenderer.send("point:frame", from, to, more),
  more: (steps: number) => ipcRenderer.send("point:more", steps),
  enough: () => ipcRenderer.send("point:enough"),
  room: (steps: number) => ipcRenderer.send("point:room", steps),
  stop: () => ipcRenderer.send("point:stop"),
});
