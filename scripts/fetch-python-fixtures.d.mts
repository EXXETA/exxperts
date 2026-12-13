// The types of fetch-python-fixtures.mjs, for the smokes that import it.
export const FETCH_COMMAND: string;
export function hostTarget(): "mac-arm64" | "win-x64" | null;
export interface PythonPin {
	uv: { version: string; release: string; targets: Record<string, { asset: string; sha256: string; binary: string }> };
	python: { version: string; request: string; release: string; build: string; targets: Record<string, { archive: string; sha256: string }> };
}
export function pythonFixtures(target?: "mac-arm64" | "win-x64" | null): { target: string; uvTools: string; uvBinary: string; mirror: string; pythonArchive: string; wheels: string; pin: PythonPin };
export function serveFixtures(options?: { hold?: Promise<unknown>; holdWheels?: Promise<unknown>; wrong?: "python" | "wheel" | null; target?: "mac-arm64" | "win-x64" | null }): Promise<{ url: string; indexUrl: string; requests: () => number; setRequests: () => number; wheelFetches: () => string[]; close: () => Promise<void> }>;
