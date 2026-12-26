# Keeps the shell of an SSH session while no connection is there, with the output for whoever comes back. sshKeeper.cjs
# sends this file through the connection, and Python runs it from memory: on that computer's disk is only a socket.
import fcntl, json, os, pty, pwd, re, select, signal, socket, stat, struct, termios, threading, time

KEPT = 2 << 20
# What somebody gets who has seen nothing yet, and the first of it is not in the middle of a line.
SHOWN = 256 << 10
# Somebody who reads slower than a program prints holds it up. Whoever takes nothing for so many seconds is gone.
WAITING = 1 << 20
STUCK = 20
PIECE = 1 << 16
VERSION = 1
# Computers clear away what nobody has touched in /tmp for some days.
TOUCH = 6 * 3600

# What a program has switched on in the terminal, such as the second screen, the mouse and other arrow keys, and its title.
STATES = re.compile(rb"\x1b\[\?([\d;]+)([hl])|\x1b([=>])|\x1b\][02];([^\x07\x1b]{0,500})(?:\x07|\x1b\\)|\x1bc|\x1b\[!p")


def frame(kind, data=b""):
    return kind + struct.pack(">I", len(data)) + data


def told(kind, what):
    return frame(kind, json.dumps(what).encode())


class Frames:
    def __init__(self):
        self.rest = b""

    def take(self, data):
        self.rest += data
        while len(self.rest) >= 5:
            end = 5 + struct.unpack(">I", self.rest[1:5])[0]
            if len(self.rest) < end:
                return
            kind, body = self.rest[:1], self.rest[5:end]
            self.rest = self.rest[end:]
            yield kind, body


def place():
    """A folder that only this user can look into. The first one may belong to somebody else, or not exist."""
    for folder in ("/tmp/tron-%d" % os.getuid(), os.path.expanduser("~/.cache/tron")):
        try:
            # Many sessions begin at once when a computer is back, and each of them may be the first one here.
            os.makedirs(folder, 0o700, exist_ok=True)
            about = os.lstat(folder)
            if stat.S_ISDIR(about.st_mode) and about.st_uid == os.getuid() and not about.st_mode & 0o077:
                return folder
        except OSError:
            pass
    raise OSError("no place for a socket")


def dressed(path, wanted):
    """How a login shell begins, and what for. One that Tron knows gets a script that says when a command begins and ends."""
    name = os.path.basename(path)
    known = wanted["shells"].get(name)
    try:
        if known:
            folder = os.path.join(place(), "shell-" + name)
            os.makedirs(folder, 0o700, exist_ok=True)
            for file, text in known["files"].items():
                # Another shell may be reading it.
                new = os.path.join(folder, "%s.%d" % (file, os.getpid()))
                with open(new, "w") as out:
                    out.write(text)
                os.rename(new, os.path.join(folder, file))
            env = dict((key, value.replace("@TRON@", folder)) for key, value in known["env"].items())
            if name == "zsh" and os.environ.get("ZDOTDIR"):
                env["TRON_USER_ZDOTDIR"] = os.environ["ZDOTDIR"]
            return [path] + [word.replace("@TRON@", folder) for word in known["args"]], env
    except OSError:
        pass
    return ["-" + name], {}


def shell(wanted):
    me = pwd.getpwuid(os.getuid())
    path = os.environ.get("SHELL") or me.pw_shell or "/bin/sh"
    words, more = dressed(path, wanted)
    pid, fd = pty.fork()
    if pid:
        resize(fd, wanted)
        return pid, fd, bool(more)
    try:
        signal.signal(signal.SIGPIPE, signal.SIG_DFL)
        os.chdir(os.path.expanduser("~"))
        if wanted["cwd"] and os.path.isdir(wanted["cwd"]):
            os.chdir(wanted["cwd"])
        else:
            greet()
        env = dict(os.environ, SHELL=path, SSH_TTY=os.ttyname(0), **dict(wanted["env"], **more))
        os.execve(path, words, env)
    finally:
        os._exit(127)


def greet():
    """What the server tells everybody who signs in. sshd says it only before a shell that it starts itself."""
    for name in ("/run/motd.dynamic", "/etc/motd"):
        if os.path.isfile(name) and not os.path.exists(".hushlogin"):
            with open(name, "rb") as text:
                write_all(text.read(PIECE))


def resize(fd, size):
    fcntl.ioctl(fd, termios.TIOCSWINSZ, struct.pack("HHHH", size["rows"], size["cols"], 0, 0))


class State:
    """What still holds of everything that was printed up to some place."""

    def __init__(self):
        self.modes = {}
        self.keypad = b""
        self.title = None

    def after(self, printed):
        for found in STATES.finditer(printed):
            modes, on, keypad, title = found.groups()
            if modes:
                for mode in modes.split(b";"):
                    self.modes.pop(mode, None)
                    self.modes[mode] = on
            elif keypad:
                self.keypad = keypad
            elif title is not None:
                self.title = title
            else:
                self.modes, self.keypad = {}, b""
        return self

    def copy(self):
        other = State()
        other.modes, other.keypad, other.title = dict(self.modes), self.keypad, self.title
        return other

    def said(self):
        text = b"".join(b"\x1b[?" + mode + on for mode, on in self.modes.items())
        text += b"\x1b" + self.keypad if self.keypad else b""
        return text + (b"\x1b]0;" + self.title + b"\x07" if self.title is not None else b"")


def line_after(text, at):
    """Where the next line begins, unless this one has no end."""
    return text.find(b"\n", at, at + PIECE) + 1 or at


class Keeper:
    def __init__(self, server, wanted):
        self.server = server
        self.hours = wanted["hours"]
        self.size = wanted
        self.pid, self.fd, self.tells = shell(wanted)
        self.kept = bytearray()
        # How much of the output is not there any more, and what that has switched on.
        self.gone = 0
        self.state = State()
        self.typed = b""
        self.code = None
        self.guest = None
        self.since = time.time()
        self.touched = time.time()

    @property
    def printed(self):
        return self.gone + len(self.kept)

    def run(self):
        wake, woken = os.pipe()
        for fd in (wake, woken, self.fd):
            os.set_blocking(fd, False)
        # The shell has ended, and select hears of it.
        signal.signal(signal.SIGCHLD, lambda *_: None)
        signal.set_wakeup_fd(woken)
        self.server.setblocking(False)
        while self.hours:
            guest, runs = self.guest, self.code is None
            reads = [self.server, wake] + ([guest.at] if guest else [])
            if runs and not (guest and len(guest.out) > WAITING):
                reads.append(self.fd)
            writes = ([guest.at] if guest and guest.out else []) + ([self.fd] if runs and self.typed else [])
            ready, able, _ = select.select(reads, writes, [], 5)
            if wake in ready:
                os.read(wake, PIECE)
            if self.server in ready:
                self.meet()
            if self.fd in able:
                self.type()
            if self.fd in ready:
                self.hear()
            if guest and guest is self.guest:
                if guest.at in able:
                    guest.send()
                if guest.at in ready:
                    guest.listen()
                if guest.out and time.time() - guest.took > STUCK:
                    self.leave(guest)
            self.look()

    def meet(self):
        try:
            at = self.server.accept()[0]
        except OSError:
            return
        if self.guest:
            self.leave(self.guest)
        self.guest = Guest(self, at)

    def leave(self, guest):
        if guest is self.guest:
            self.guest = None
            self.since = time.time()
        guest.at.close()

    def tell(self, data):
        if self.guest and self.guest.known:
            self.guest.say(data)

    def hear(self):
        """Whether there was something, and there may be more."""
        try:
            data = os.read(self.fd, PIECE)
        except OSError:
            return False
        self.kept += data
        if len(self.kept) > KEPT + (KEPT >> 2):
            cut = line_after(self.kept, len(self.kept) - KEPT)
            self.state.after(bytes(self.kept[:cut]))
            del self.kept[:cut]
            self.gone += cut
        self.tell(frame(b"o", data))
        return bool(data)

    def type(self):
        try:
            self.typed = self.typed[os.write(self.fd, self.typed[:1024]):]
        except BlockingIOError:
            pass
        except OSError:
            # The shell has just ended.
            self.typed = b""

    def look(self):
        if self.code is None:
            pid, status = os.waitpid(self.pid, os.WNOHANG)
            if pid:
                # What it has started may hold on to the terminal. Nobody waits for that.
                while self.hear():
                    pass
                os.close(self.fd)
                self.code = os.WEXITSTATUS(status) if os.WIFEXITED(status) else 128 + os.WTERMSIG(status)
                self.tell(told(b"x", {"code": self.code}))
        elif self.guest and self.guest.known and not self.guest.out:
            self.hours = 0
        if self.hours and not self.guest and time.time() - self.since > self.hours * 3600:
            self.hang_up()
        if time.time() - self.touched > TOUCH:
            self.touch()

    def touch(self):
        self.touched = time.time()
        try:
            for folder, _, files in os.walk(place()):
                for file in files:
                    os.utime(os.path.join(folder, file))
        except OSError:
            # Another keeper has just removed one.
            pass

    def hang_up(self):
        self.hours = 0
        if self.code is None:
            os.killpg(self.pid, signal.SIGHUP)
            os.close(self.fd)


class Guest:
    def __init__(self, keeper, at):
        at.setblocking(False)
        self.keeper = keeper
        self.at = at
        self.out = bytearray()
        self.took = time.time()
        self.frames = Frames()
        self.known = False

    def say(self, data):
        if not self.out:
            self.took = time.time()
        self.out += data

    def send(self):
        try:
            del self.out[:self.at.send(self.out[:PIECE])]
            self.took = time.time()
        except BlockingIOError:
            pass
        except OSError:
            self.keeper.leave(self)

    def listen(self):
        try:
            data = self.at.recv(PIECE)
        except BlockingIOError:
            return
        except OSError:
            data = b""
        if not data:
            return self.keeper.leave(self)
        for kind, body in self.frames.take(data):
            self.obey(kind, json.loads(body.decode()) if kind != b"d" else body)

    def obey(self, kind, body):
        keeper = self.keeper
        if kind == b"d":
            keeper.typed += body
        elif kind == b"k":
            keeper.hang_up()
        elif kind == b"r":
            keeper.size = body
            if keeper.code is None:
                resize(keeper.fd, body)
        elif kind == b"a":
            # Whoever says how much they have seen gets the rest, and everybody else the end and what holds there.
            seen = body["at"]
            goes_on = seen is not None and keeper.gone <= seen <= keeper.printed
            start = seen - keeper.gone if goes_on else line_after(keeper.kept, max(0, len(keeper.kept) - SHOWN)) if len(keeper.kept) > SHOWN else 0
            self.known = True
            about = {"v": VERSION, "pid": keeper.pid, "tells": keeper.tells, "goesOn": goes_on, "from": keeper.gone + start, "to": keeper.printed}
            self.say(told(b"h", dict(about, cols=keeper.size["cols"], rows=keeper.size["rows"])))
            if not goes_on:
                self.say(frame(b"s", keeper.state.copy().after(bytes(keeper.kept[:start])).said()))
            rest = bytes(keeper.kept[start:])
            for i in range(0, len(rest), PIECE):
                self.say(frame(b"o", rest[i:i + PIECE]))
            if keeper.code is not None:
                self.say(told(b"x", {"code": keeper.code}))


def begin(path, wanted):
    """The keeper is nobody's child: it goes on when the connection ends."""
    server = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    os.umask(0o077)
    server.bind(path)
    server.listen(4)
    if os.fork():
        server.close()
        return
    os.setsid()
    if os.fork():
        os._exit(0)
    try:
        nothing = os.open(os.devnull, os.O_RDWR)
        for fd in (0, 1, 2):
            os.dup2(nothing, fd)
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        Keeper(server, wanted).run()
    finally:
        try:
            os.unlink(path)
        finally:
            os._exit(0)


def reach(path):
    guest = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
    guest.connect(path)
    return guest


def pump(take, give):
    """One way of the connection. When either ends, this visit is over."""
    try:
        while True:
            data = take()
            if not data:
                break
            give(data)
    finally:
        os._exit(0)


def write_all(data):
    while data:
        data = data[os.write(1, data):]


def visit(wanted):
    path = os.path.join(place(), wanted["id"])
    is_new = False
    try:
        guest = reach(path)
    except OSError:
        if os.path.exists(path):
            os.unlink(path)
        begin(path, wanted)
        guest = reach(path)
        is_new = True
    guest.sendall(told(b"a", {"at": 0 if is_new else wanted["at"]}))
    write_all(b"\0TRON-KEEPS\0" + told(b"n", {"new": is_new}))
    inward = threading.Thread(target=pump, args=(lambda: os.read(0, PIECE), guest.sendall))
    inward.daemon = True
    inward.start()
    pump(lambda: guest.recv(PIECE), write_all)


visit(WANTED)
