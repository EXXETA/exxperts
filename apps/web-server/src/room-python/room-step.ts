/**
 * The step that makes a room's own Python setup: one fixed program the app
 * writes into each build, run once per answer before the room's first command,
 * inside the room's protection where it has one, with the build's Python and
 * `-I`. It reads only what the room's commands could read themselves, and makes
 * the setup with Python's own venv: uv's would keep a cache with a `.git` file
 * in it, which the box refuses wherever a command writes. One `.pth` line in
 * the setup's site-packages names the starter set of the build the step runs
 * from, so a library the room installs itself comes first in that room only.
 * The setup's folder is the command's VIRTUAL_ENV, which the box or the plain
 * layer sets, so the same line runs in bash and in PowerShell.
 *
 * Its argument: `boxed` or `plain`. Boxed, it also removes the room's old pip
 * user folder, which only the box's own environment names: PYTHONUSERBASE on a
 * Mac, APPDATA's Python on Windows; and copies the build's font list, where it
 * has one, into the room's own Matplotlib folder, MPLCONFIGDIR, which the box's
 * environment names too. It runs after the answer's wait for Python, so a
 * room's first chart finds the list however its answer started.
 */
export const ROOM_STEP_FILE = "room-step.py";

/** The file in a room's setup that names the starter set. */
export const STARTER_PTH = "exxperts-starter.pth";

/** The folder in a build that holds the starter set, beside the step file. */
export const STARTER_FOLDER = "starter";

/** The folder in a build that holds Matplotlib's list of the computer's fonts, beside the step file. */
export const FONT_LIST_FOLDER = "matplotlib";

export const ROOM_STEP_SCRIPT = `import os
import shutil
import sys
import sysconfig
import venv


def read_config(setup):
    config = {}
    try:
        with open(os.path.join(setup, "pyvenv.cfg"), encoding="utf-8") as text:
            for line in text:
                key, sep, value = line.partition("=")
                if sep:
                    config[key.strip()] = value.strip()
    except OSError:
        pass
    return config


def write_if_changed(place, text, mode):
    try:
        with open(place, encoding="utf-8", newline="") as old:
            if old.read() == text:
                return
    except OSError:
        pass
    with open(place, "w", encoding="utf-8", newline="") as new:
        new.write(text)
    os.chmod(place, mode)


def copy_font_list(lists, room):
    # The build's list of fonts, once, into the room's own Matplotlib folder, so its first chart doesn't make one. A list already there stays.
    if not os.path.isabs(room):
        return
    try:
        for name in os.listdir(lists):
            with open(os.path.join(lists, name), "rb") as source, open(os.path.join(room, name), "xb") as copy:
                shutil.copyfileobj(source, copy)
    except OSError:
        pass


def main():
    where = sys.argv[1]
    setup = os.environ["VIRTUAL_ENV"]
    windows = os.name == "nt"
    minor = "%d.%d" % sys.version_info[:2]
    config = read_config(setup)
    version = config.get("version", "")
    same_minor = version == minor or version.startswith(minor + ".")
    folder = os.path.join(setup, "Scripts" if windows else "bin")
    interpreter = os.path.join(folder, "python.exe" if windows else "python")
    if not (same_minor and config.get("home") == os.path.dirname(sys.executable) and os.path.exists(interpreter)):
        if same_minor and os.path.isdir(folder):
            # A new build of the same Python keeps the room's installs. The links to the old one go first: an upgrade keeps a link that is there.
            for name in os.listdir(folder):
                if os.path.islink(os.path.join(folder, name)):
                    os.remove(os.path.join(folder, name))
        venv.EnvBuilder(system_site_packages=True, clear=not same_minor, upgrade=same_minor, symlinks=not windows, with_pip=False).create(setup)
    starter = os.path.join(os.path.dirname(os.path.abspath(__file__)), "${STARTER_FOLDER}")
    site_packages = sysconfig.get_path("purelib", "venv", {"base": setup, "platbase": setup})
    write_if_changed(os.path.join(site_packages, "${STARTER_PTH}"), starter + "\\n", 0o644)
    if windows:
        for name, line in (("pip.cmd", "-m pip "), ("pip3.cmd", "-m pip "), ("python3.cmd", "")):
            write_if_changed(os.path.join(folder, name), '@"%~dp0python.exe" ' + line + "%*\\r\\n", 0o644)
    else:
        for name in ("pip", "pip3"):
            write_if_changed(os.path.join(folder, name), '#!/bin/sh\\nexec "$(dirname -- "$0")/python" -m pip "$@"\\n', 0o755)
    if where == "boxed":
        old = os.path.join(os.environ.get("APPDATA", ""), "Python") if windows else os.environ.get("PYTHONUSERBASE", "")
        if old and os.path.isabs(old):
            shutil.rmtree(old, ignore_errors=True)
        copy_font_list(os.path.join(os.path.dirname(os.path.abspath(__file__)), "${FONT_LIST_FOLDER}"), os.environ.get("MPLCONFIGDIR", ""))


main()
`;

/** A path as one bash word. */
const bashWord = (value: string) => `'${value.replaceAll("'", "'\\''")}'`;
/** A path as one PowerShell string; PowerShell takes the typographic single quotes as quotes too. */
const powerShellWord = (value: string) => `'${value.replace(/['‘’‚‛]/g, "$&$&")}'`;

/** The step's command line, in the room's shell. */
export function roomStepCommand(shell: "bash" | "powershell", python: string, step: string, where: "boxed" | "plain"): string {
	if (shell === "powershell") return `& ${[python, "-I", step, where].map(powerShellWord).join(" ")}`;
	return [python, "-I", step, where].map(bashWord).join(" ");
}
