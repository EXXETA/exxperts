"""Runs a room's commands inside its Linux computer (../room-machine.ts).

It has two ways out, both to the app on the person's own computer and nowhere
else: one for commands, one for websites. It opens every connection itself, so
nothing outside needs a way in.

  commands  the first connection carries one JSON line per message: what to put
            in place, then each command. A command's output goes back on a
            connection of its own: "r" and its id, then pieces, each one letter,
            a length in four bytes and that many bytes. "o" is output, "x" the
            exit code. Any letter from the app on it means that the app is done
            with it, which stops a command that still runs.
  websites  every connection to 127.0.0.1:3128 is passed on in pieces of the
            same shape: "d" is data, "e" that no more comes, "c" that all is
            over. The app decides about each site; this side only carries.

Every end is said, never only shown by closing: what carries these connections
on a Mac tells neither side that the other has closed.

The app never trusts what comes from here: a command can be root and change
this program. Python's own library only.
"""
import ctypes
import fcntl
import json
import os
import select
import signal
import socket
import struct
import subprocess
import sys
import threading
import time

PROXY_PORT = 3128
PIECE = 64 * 1024
# How long a command's output is still read once the command has ended, while something it left running holds it open.
LEFT_OPEN_SECONDS = 0.15
# The app takes 64 websites' connections at once (../told-closes.ts), and one more would be shut without a word.
WEBSITES_AT_ONCE = threading.BoundedSemaphore(60)

libc = ctypes.CDLL(None, use_errno=True)


def setting(name, default=None):
    for word in open("/proc/cmdline").read().split():
        if word.startswith(name + "="):
            return word[len(name) + 1:]
    return default


def way_out(which):
    """A new connection to the app: `exxperts.way=vsock:1024` on a Mac, `tcp:10.0.2.100:1024` in tests. The websites' is one port further."""
    kind, *place = setting("exxperts.way", "vsock:1024").split(":")
    if kind == "vsock":
        way = socket.socket(socket.AF_VSOCK, socket.SOCK_STREAM)
        way.connect((socket.VMADDR_CID_HOST, int(place[0]) + which))
    else:
        way = socket.create_connection((place[0], int(place[1]) + which))
    return way


def network_up():
    """The loopback, which programs that talk to themselves need. In tests, also the wire to the stand-in for the app."""
    def ioctl(request, name, payload):
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as any_socket:
            fcntl.ioctl(any_socket, request, struct.pack("16s", name.encode()) + payload)
    up = struct.pack("H22x", 0x1 | 0x40)
    ioctl(0x8914, "lo", up)
    if setting("exxperts.way", "vsock").startswith("tcp"):
        address = lambda text: struct.pack("H2s4s8x", socket.AF_INET, b"", socket.inet_aton(text)) + b"\0" * 8
        ioctl(0x8916, "eth0", address("10.0.2.15"))
        ioctl(0x891C, "eth0", address("255.255.255.0"))
        ioctl(0x8914, "eth0", up)


def whole(source, size):
    data = b""
    while len(data) < size:
        piece = source.recv(size - len(data))
        if not piece:
            raise OSError("the app has gone")
        data += piece
    return data


def carry(client, app):
    lock = threading.Lock()

    def tell(kind, data=b""):
        with lock:
            app.sendall(kind + struct.pack(">I", len(data)) + data)

    def out():
        try:
            while piece := client.recv(PIECE):
                tell(b"d", piece)
            tell(b"e")
        except OSError:
            pass

    # What it sends first opens the way: the app lets go of one that says nothing.
    first = client.recv(PIECE)
    if not first:
        return tell(b"c")
    tell(b"d", first)
    threading.Thread(target=out, daemon=True).start()
    try:
        while True:
            kind, size = struct.unpack(">cI", whole(app, 5))
            data = whole(app, size)
            if kind == b"d":
                client.sendall(data)
            elif kind == b"e":
                client.shutdown(socket.SHUT_WR)
            else:
                return
    finally:
        # Wakes the other half, which reads the client.
        for step in (lambda: tell(b"c"), lambda: client.shutdown(socket.SHUT_RDWR)):
            try:
                step()
            except OSError:
                pass


def websites():
    door = socket.create_server(("127.0.0.1", PROXY_PORT), backlog=128)

    def pass_on(client):
        try:
            with client:
                # One with nothing to say yet takes no place.
                select.select([client], [], [])
                with WEBSITES_AT_ONCE, way_out(1) as app:
                    carry(client, app)
        except OSError:
            pass

    while True:
        client, _ = door.accept()
        threading.Thread(target=pass_on, args=(client,), daemon=True).start()


def mount(source, target, kind, flags=0):
    if libc.mount(source.encode(), target.encode(), kind.encode() if kind else None, flags, None) != 0:
        raise OSError(ctypes.get_errno(), f"mount {target}")


MS_RDONLY, MS_REMOUNT, MS_BIND = 1, 32, 4096


def put_in_place(message):
    """Puts the shared folders where they are on the person's computer, so a path means the same on both sides."""
    for share in message["shares"]:
        os.makedirs(share["at"], exist_ok=True)
        mount(share["tag"], share["at"], "virtiofs")
    given = message.get("given")
    for place in message["places"] if given else []:
        source = os.path.join(given, place["name"])
        if os.path.isdir(source):
            os.makedirs(place["at"], exist_ok=True)
        else:
            os.makedirs(os.path.dirname(place["at"]), exist_ok=True)
            open(place["at"], "a").close()
        mount(source, place["at"], None, MS_BIND)
        mount("none", place["at"], None, MS_REMOUNT | MS_BIND | MS_RDONLY)


def set_clock(now):
    # Time stands still in here while nothing runs.
    if abs(time.time() - now) > 1:
        time.clock_settime(time.CLOCK_REALTIME, now)


def forget_files():
    # The person or the app may have changed a file since the last command.
    try:
        with open("/proc/sys/vm/drop_caches", "w") as switch:
            switch.write("2")
    except OSError:
        pass


def run_command(message):
    with way_out(0) as app:
        app.sendall((json.dumps({"r": message["id"]}) + "\n").encode())
        lock = threading.Lock()

        def tell(kind, data):
            with lock:
                app.sendall(kind + struct.pack(">I", len(data)) + data)

        def refuse(error):
            tell(b"o", f"{error}\n".encode())
            tell(b"x", struct.pack(">i", 126))

        try:
            set_clock(message["now"])
            forget_files()
            child = subprocess.Popen(["/bin/bash", "-c", message["command"]], cwd=message["cwd"], env=message["env"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.STDOUT, start_new_session=True)
        except OSError as error:
            return refuse(error)
        ended = threading.Event()
        let_go = threading.Event()

        def stop_when_app_is_done():
            try:
                app.recv(1)
            except OSError:
                pass
            let_go.set()
            if not ended.is_set():
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass

        threading.Thread(target=stop_when_app_is_done, daemon=True).start()
        output = child.stdout.fileno()
        last = None
        try:
            while True:
                if last is None and child.poll() is not None:
                    last = time.monotonic() + LEFT_OPEN_SECONDS
                ready, _, _ = select.select([output], [], [], 0.02 if last is None else max(0, last - time.monotonic()))
                if ready:
                    piece = os.read(output, PIECE)
                    if not piece:
                        break
                    tell(b"o", piece)
                elif last is not None:
                    break
            code = child.wait()
            ended.set()
            # The computer may stand still from here on, and have its plug pulled later.
            os.sync()
            tell(b"x", struct.pack(">i", code if code >= 0 else 128 - code))
            # Until the app has read it all.
            let_go.wait(5)
        except OSError:
            pass
        finally:
            ended.set()
            child.stdout.close()
            if child.poll() is None:
                try:
                    os.killpg(child.pid, signal.SIGKILL)
                except ProcessLookupError:
                    pass
                child.wait()


def end_the_rest():
    """Ends what commands left running, but for this program and the first one."""
    mine = {1, os.getpid()}
    for name in os.listdir("/proc"):
        if name.isdigit() and int(name) not in mine:
            try:
                # The kernel's own have no command line.
                if open(f"/proc/{name}/cmdline").read(1):
                    os.kill(int(name), signal.SIGKILL)
            except OSError:
                pass


def main():
    network_up()
    app = way_out(0)
    app.sendall(b'{"hello":1}\n')
    threading.Thread(target=websites, daemon=True).start()
    for line in app.makefile("r", encoding="utf8"):
        message = json.loads(line)
        what = message["do"]
        if what == "place":
            try:
                put_in_place(message)
                answer = {"placed": True}
            except OSError as error:
                answer = {"failed": str(error)}
            app.sendall((json.dumps(answer) + "\n").encode())
        elif what == "run":
            threading.Thread(target=run_command, args=(message,), daemon=True).start()
        elif what == "there":
            app.sendall(b'{"there":true}\n')
        elif what == "quiet":
            end_the_rest()
            os.sync()
            app.sendall(b'{"quiet":true}\n')
        elif what == "off":
            end_the_rest()
            os.sync()
            app.sendall(b'{"off":true}\n')
            time.sleep(60)


try:
    main()
except Exception as error:  # Said on the console, which the app keeps for its log.
    print(f"room-agent: {error!r}", file=sys.stderr, flush=True)
