/**
 * A person's name as people say it. A company's directory keeps the surname
 * first, "Rossi, Anna", and so does an account that comes from one. Rooms made
 * with that name as it stood called the person "Rossi,".
 */
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import { isSharedServer } from "./server-hooks.js";

const oneLine = (name: string): string => name.normalize("NFC").replace(/\s+/g, " ").trim();

/** "Rossi, Anna" is Anna Rossi; "Anna Rossi, PhD" and every other name stay as they are. */
export const givenNameFirst = (name: string): string => oneLine(name).replace(/^([^,]+),(?! ?(?:jr|sr|ii|iii|iv|ph\.?d|md|msc|mba)\b) ?([^,]+)$/i, "$2 $1");

/** What a room calls someone by: their given name. */
export const calledBy = (name: string): string => givenNameFirst(name).split(" ")[0]!.replace(/,$/, "");

let ownFullName: string | null = null;
/** The full name as macOS or the password file keeps it, or nothing; asked once. Windows has no quick way to ask. */
export function accountFullName(): string {
	return ownFullName ??= readAccountFullName();
}

function readAccountFullName(): string {
	// Test-only: the account a smoke runs under has no such name.
	if (process.env.EXXPERTS_TEST_ACCOUNT_NAME) return process.env.EXXPERTS_TEST_ACCOUNT_NAME;
	try {
		if (process.platform === "darwin") return execFileSync("/usr/bin/id", ["-F"], { timeout: 1000, encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
		if (process.platform === "win32") return "";
		const username = os.userInfo().username;
		const line = fs.readFileSync("/etc/passwd", "utf8").split("\n").find((entry) => entry.startsWith(`${username}:`));
		// The fifth field holds the name, then office and phone after commas.
		return line?.split(":")[4]?.split(",")[0]?.trim() ?? "";
	} catch {
		return "";
	}
}

/**
 * The name a room was made with, as the room should say it. Only the computer
 * account's own name is turned round: nobody typed it, it was offered. Any
 * other surname-first name stands as typed. An address that is only the first
 * word of a surname-first name was never chosen either.
 */
export function nameAsSaid(name: string, address?: string): { name: string; calledBy: string } {
	const turned = givenNameFirst(name);
	if (turned === oneLine(name)) return { name, calledBy: address || calledBy(name) };
	const offered = !isSharedServer() && oneLine(accountFullName()) === oneLine(name);
	return { name: offered ? turned : name, calledBy: !address || oneLine(address) === oneLine(name).split(" ")[0] ? calledBy(turned) : address };
}
