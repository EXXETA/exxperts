import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const stateProfiles = createRequire(import.meta.url)(path.join(root, "bin", "lib", "state-profiles.cjs"));
const LEADS_TO_REAL_DATA = ["EXXETA_PERSISTENT_AGENTS_ROOT", "PI_CODING_AGENT_DIR", "EXXPERTS_AUTH_TOKEN"];

export function developmentEnv(dataFolder, inherited = process.env) {
	const env = { ...inherited, EXXPERTS_DATA_DIR: dataFolder, EXXETA_HOME: root };
	for (const name of LEADS_TO_REAL_DATA) delete env[name];
	const { home } = stateProfiles.adoptStateHome(os.homedir(), env);
	return { ...env, EXXPERTS_REAL_HOME: home, ...stateProfiles.serverEnvForProfile(home, stateProfiles.readActiveProfile(home)) };
}
