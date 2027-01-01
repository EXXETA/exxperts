import { type ChildProcess, spawn } from "node:child_process";
import fs from "node:fs";
import http from "node:http";
import net from "node:net";
import path from "node:path";
import zlib from "node:zlib";

import { firstDisk } from "./linux-parts.js";

/**
 * The two programs that can start a Linux computer inside this one. On a Mac
 * it is vfkit, which asks macOS's own Virtualization framework. QEMU is for the
 * smokes and for trying the feature on a Linux computer (`EXXPERTS_LINUX_COMPUTER=qemu`):
 * people on Linux have the room's box, whose commands use their own Linux.
 *
 * Both get no network card that reaches anything. What goes in or out goes by
 * the sockets in `sockets`, which this server answers.
 */

export interface MachineSpec {
	kernel: string;
	disk: string;
	/** The first start's memory disk; none for a room's computer. */
	firstDisk?: string;
	memoryMb: number;
	processors: number;
	/** Folders both computers see. What changes one changes the other. */
	shares: { tag: string; folder: string }[];
	/** A folder of this machine's own, with a short name: a socket's has room for a hundred characters. */
	sockets: string;
	/** What the computer prints on its console. */
	console: string;
	/** vfkit's file, on a Mac. */
	starter?: string;
}

export interface StartedMachine {
	process: ChildProcess;
	/** Stops its time, or lets it go on: the computer keeps everything it holds in memory. */
	pause(): Promise<void>;
	resume(): Promise<void>;
	/** Ends it as a pulled plug would. */
	kill(): void;
}

/** Where the computer finds this server: the first for commands, one further for websites. */
export const COMMANDS_SOCKET = "commands.sock";
export const SITES_SOCKET = "sites.sock";
const CONTROL_SOCKET = "control.sock";
/** A memory disk with nothing in it: vfkit starts no Linux without one, and with this one the kernel goes on to the real disk. */
const EMPTY_DISK = "empty";
const DOOR = 1024;
const QEMU_HOST = "10.0.2.100";

// Loud on the console only when something is wrong: the console is kept for the log.
const kernelLine = (spec: MachineSpec, consoleName: string, way: string): string =>
	["quiet", `console=${consoleName}`, "panic=-1", ...(spec.firstDisk ? ["rdinit=/exxperts/first-setup.sh"] : ["root=/dev/vda", "rootfstype=ext4", "rw", "init=/usr/lib/exxperts/init"]), `exxperts.way=${way}`].join(" ");

/** vfkit reads a comma as its own: a folder whose path has one can't be shared. */
export const canShare = (folder: string): boolean => !/[,"\n]/.test(folder);

/** vfkit's words for this computer. */
export function vfkitArgs(spec: MachineSpec): string[] {
	const at = (name: string) => path.join(spec.sockets, name);
	const devices = [
		`virtio-blk,path=${spec.disk}`,
		"virtio-rng",
		"virtio-balloon",
		`virtio-serial,logFilePath=${spec.console}`,
		`virtio-vsock,port=${DOOR},socketURL=${at(COMMANDS_SOCKET)},listen`,
		`virtio-vsock,port=${DOOR + 1},socketURL=${at(SITES_SOCKET)},listen`,
		...spec.shares.map(({ tag, folder }) => `virtio-fs,sharedDir=${folder},mountTag=${tag}`),
	];
	return [
		"--cpus", String(spec.processors),
		"--memory", String(spec.memoryMb),
		"--bootloader", [`linux,kernel=${spec.kernel}`, `initrd=${spec.firstDisk ?? at(EMPTY_DISK)}`, `cmdline="${kernelLine(spec, "hvc0", `vsock:${DOOR}`)}"`].join(","),
		...devices.flatMap((device) => ["--device", device]),
		"--restful-uri", `unix://${at(CONTROL_SOCKET)}`,
	];
}

/** One request to vfkit's own small service, on a socket only this person can open. */
function vfkitState(socketPath: string, state: "Pause" | "Resume"): Promise<void> {
	return new Promise((resolve, reject) => {
		const body = JSON.stringify({ state });
		const request = http.request({ socketPath, method: "POST", path: "/vm/state", headers: { "content-type": "application/json", "content-length": Buffer.byteLength(body) }, timeout: 5_000 }, (answer) => {
			answer.resume();
			answer.on("end", () => ((answer.statusCode ?? 500) < 300 ? resolve() : reject(new Error(`vfkit answered ${answer.statusCode} to ${state}`))));
		});
		request.on("timeout", () => request.destroy(new Error(`vfkit gave no answer to ${state}`)));
		request.on("error", reject);
		request.end(body);
	});
}

// What a started program gets of the person's environment: nothing of theirs is any use to it.
const BARE = { PATH: "/usr/bin:/bin:/usr/sbin:/sbin" };

function startVfkit(spec: MachineSpec): StartedMachine {
	if (!spec.firstDisk) fs.writeFileSync(path.join(spec.sockets, EMPTY_DISK), firstDisk(zlib.gzipSync(Buffer.alloc(0)), []));
	const child = spawn(spec.starter as string, vfkitArgs(spec), { stdio: ["ignore", "ignore", "pipe"], env: { ...BARE, HOME: spec.sockets, TMPDIR: spec.sockets } });
	const control = path.join(spec.sockets, CONTROL_SOCKET);
	return { process: child, pause: () => vfkitState(control, "Pause"), resume: () => vfkitState(control, "Resume"), kill: () => void child.kill("SIGKILL") };
}

/** One order to QEMU's own small service. */
function qemuOrder(socketPath: string, order: "stop" | "cont"): Promise<void> {
	return new Promise((resolve, reject) => {
		const socket = net.connect(socketPath);
		socket.setTimeout(10_000, () => socket.destroy(new Error(`QEMU gave no answer to ${order}`)));
		let said = "";
		let answers = 0;
		socket.on("error", reject);
		socket.on("data", (chunk) => {
			said += chunk.toString("utf8");
			if (!said.includes("\n")) return;
			const lines = said.split("\n");
			said = lines.pop() ?? "";
			for (const line of lines) {
				const message = JSON.parse(line) as { QMP?: unknown; return?: unknown; error?: unknown };
				if (message.QMP) socket.write('{"execute":"qmp_capabilities"}\n');
				else if (message.error) socket.destroy(new Error(`QEMU refused ${order}`));
				else if (message.return !== undefined && (answers += 1) === 1) socket.write(`{"execute":"${order}"}\n`);
				else if (message.return !== undefined) {
					socket.destroy();
					resolve();
				}
			}
		});
	});
}

// Carries as vfkit does: a side that closes is not passed on, and both are let go once both have closed.
const CARRY = `import socket, sys, threading, os
app = socket.socket(socket.AF_UNIX); app.connect(sys.argv[1])
def inward():
    try:
        while data := app.recv(65536): os.write(1, data)
    except OSError: pass
back = threading.Thread(target=inward); back.start()
try:
    while data := os.read(0, 65536): app.sendall(data)
except OSError: pass
back.join()
`;

const VIRTIOFSD = ["/usr/libexec/virtiofsd", "/usr/lib/virtiofsd", "/usr/lib/qemu/virtiofsd"];

function startQemu(spec: MachineSpec): StartedMachine {
	const at = (name: string) => path.join(spec.sockets, name);
	const virtiofsd = VIRTIOFSD.find((place) => fs.existsSync(place));
	if (!virtiofsd && spec.shares.length > 0) throw new Error("virtiofsd is not installed");
	const arm = process.env.EXXPERTS_LINUX_COMPUTER_ARCH ? process.env.EXXPERTS_LINUX_COMPUTER_ARCH === "arm64" : process.arch === "arm64";
	// It makes its socket at once; QEMU waits for no one, so the share's server goes first and is given a moment below.
	const helpers = spec.shares.map(({ tag, folder }) => spawn(virtiofsd as string, [`--socket-path=${at(`${tag}.sock`)}`, `--shared-dir=${folder}`, "--sandbox=none", "--cache=never", "--log-level=error"], { stdio: "ignore", env: BARE }));
	const waitFor = [...spec.shares.map(({ tag }) => at(`${tag}.sock`))].map((file) => `until [ -S '${file}' ]; do sleep 0.02; done;`).join(" ");
	const carry = (door: number, socket: string) => `guestfwd=tcp:${QEMU_HOST}:${door}-cmd:python3 ${at("carry.py")} ${at(socket)}`;
	fs.writeFileSync(at("carry.py"), CARRY);
	const args = [
		"-M", arm ? "virt,gic-version=3" : "q35", "-cpu", "max", "-accel", "kvm", "-accel", "tcg", "-m", String(spec.memoryMb), "-smp", String(spec.processors),
		"-nodefaults", "-nographic", "-no-reboot",
		"-object", `memory-backend-memfd,id=memory,size=${spec.memoryMb}M,share=on`, "-numa", "node,memdev=memory",
		"-kernel", spec.kernel, ...(spec.firstDisk ? ["-initrd", spec.firstDisk] : []), "-append", kernelLine(spec, "hvc0", `tcp:${QEMU_HOST}:${DOOR}`),
		"-drive", `file=${spec.disk},if=none,id=disk,format=raw,cache=unsafe,discard=unmap`, "-device", "virtio-blk-pci,drive=disk",
		"-device", "virtio-rng-pci",
		"-device", "virtio-serial-pci", "-chardev", `file,id=console,path=${spec.console}`, "-device", "virtconsole,chardev=console",
		"-netdev", `user,id=wire,restrict=on,ipv6=off,${carry(DOOR, COMMANDS_SOCKET)},${carry(DOOR + 1, SITES_SOCKET)}`, "-device", "virtio-net-pci,netdev=wire,romfile=",
		...spec.shares.flatMap(({ tag }) => ["-chardev", `socket,id=${tag},path=${at(`${tag}.sock`)}`, "-device", `vhost-user-fs-pci,chardev=${tag},tag=${tag}`]),
		"-qmp", `unix:${at(CONTROL_SOCKET)},server=on,wait=off`,
	];
	const quoted = args.map((arg) => `'${arg.replaceAll("'", "'\\''")}'`).join(" ");
	const child = spawn("/bin/sh", ["-c", `${waitFor} exec ${arm ? "qemu-system-aarch64" : "qemu-system-x86_64"} ${quoted}`], { stdio: ["ignore", "ignore", "pipe"], env: BARE });
	const kill = () => {
		child.kill("SIGKILL");
		for (const helper of helpers) helper.kill("SIGKILL");
	};
	child.once("exit", kill);
	return { process: child, pause: () => qemuOrder(at(CONTROL_SOCKET), "stop"), resume: () => qemuOrder(at(CONTROL_SOCKET), "cont"), kill };
}

export const startMachine = (spec: MachineSpec): StartedMachine => (process.platform === "darwin" ? startVfkit(spec) : startQemu(spec));
