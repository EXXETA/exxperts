import { withPageKey } from "../page-key";
import { createRoot } from "react-dom/client";
import { AskPage } from "./ask-page";

// The app's own choice of light or dark (App.tsx), without its page: read again whenever the window is looked at.
const computer = window.matchMedia("(prefers-color-scheme: light)");
function theme(): void {
	let chosen: string | null = null;
	try { chosen = localStorage.getItem("exxperts.appearance") ?? localStorage.getItem("exxperts.theme"); } catch { /* as the computer is */ }
	document.documentElement.dataset.theme = chosen === "light" || chosen === "dark" ? chosen : computer.matches ? "light" : "dark";
}
theme();
computer.addEventListener("change", theme);
window.addEventListener("storage", theme);

withPageKey(() => createRoot(document.getElementById("root")!).render(<AskPage />));
