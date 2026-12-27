# Answers what Tron wants to know about the agents and projects on this computer, for as long as the connection lasts.
# serverDisk.cjs sends this file through the connection, and Python runs it from memory. It changes nothing here: git gets
# a folder of its own to compare in, which is gone again after each answer.
import json, os, re, shutil, stat, struct, subprocess, sys, tempfile, threading, zlib
from concurrent.futures import ThreadPoolExecutor

# Of one answer.
MOST = 64 << 20
NAMES = 20000
GIT_SECONDS = 8
PIECE = 1 << 16
# Of a file with settings or notes of git.
SMALL = 4 << 20
# Past this many new files they are not compared one by one.
NEW_FILES = 3000

lock = threading.Lock()


def home(ask):
    return os.path.expanduser("~")


def size(ask):
    return os.stat(ask["file"]).st_size


def read(ask):
    first = ask.get("from", 0)
    with open(ask["file"], "rb") as file:
        file.seek(first)
        return file.read(min(max(0, ask["to"] - first), MOST) if "to" in ask else MOST)


def exists(ask):
    return os.path.exists(ask["file"])


def names(ask):
    found = []
    with os.scandir(ask["folder"]) as every:
        for one in every:
            found.append([one.name, one.is_dir(follow_symlinks=False)])
            if len(found) >= NAMES:
                break
    return found


def folders(ask):
    """Those of a project from its root down to this one. The project is the repository, or only the folder where there is none."""
    folder = os.path.realpath(ask["cwd"])
    if not os.path.isdir(folder):
        return []
    way = [folder]
    while os.path.dirname(way[-1]) != way[-1]:
        way.append(os.path.dirname(way[-1]))
    for at, one in enumerate(way):
        if os.path.exists(os.path.join(one, ".git")):
            return way[: at + 1][::-1]
    return [folder]


class Refused(Exception):
    """Why something could not be done, in one word: missing, slow, big, failed or gone."""


def told(*words):
    return subprocess.run(words, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=GIT_SECONDS).stdout.decode("utf-8", "replace").strip()


programs_known = {}


def find_git():
    """On a Mac without its developer tools, /usr/bin/git opens a window that offers to install them."""
    if "git" not in programs_known:
        tools = sys.platform != "darwin" or told("xcode-select", "-p")
        for folder in os.environ.get("PATH", "").split(":") + ["/opt/homebrew/bin", "/usr/local/bin", "/usr/bin"]:
            file = os.path.join(folder, "git")
            if not os.path.isabs(folder) or not os.access(file, os.X_OK) or (folder == "/usr/bin" and not tools):
                continue
            version = re.search(r"(\d+)\.(\d+)", told(file, "--version"))
            if version and (int(version.group(1)), int(version.group(2))) >= (2, 25):
                programs_known["git"] = file
                break
        else:
            raise Refused("missing")
    return programs_known["git"]


def run_git(words, where, env=None, said=None, fine=(0,), most=MOST, entries=None, seconds=GIT_SECONDS):
    """What git writes. `said` is what it reads, and `entries` ends a listing that gets too long."""
    child = subprocess.Popen([find_git()] + words, cwd=where, env=env, stdin=subprocess.DEVNULL if said is None else subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    why = []

    def stop(reason):
        why.append(reason)
        child.kill()

    def tell():
        try:
            with child.stdin:
                child.stdin.write(said)
        except OSError:
            pass

    late = threading.Timer(seconds, stop, ("slow",))
    late.start()
    if said is not None:
        threading.Thread(target=tell, daemon=True).start()
    out, seen = [], 0
    with child.stdout:
        for piece in iter(lambda: child.stdout.read(PIECE), b""):
            out.append(piece)
            most -= len(piece)
            seen += piece.count(b"\0")
            if most < 0 or (entries is not None and seen > entries):
                stop("big")
                break
    code = child.wait()
    late.cancel()
    if why:
        raise Refused(why[0])
    if code not in fine:
        raise Refused("failed")
    return b"".join(out)


def git(ask):
    return run_git(ask["args"], ask["cwd"])


def text_of(file):
    try:
        about = os.stat(file)
        if not stat.S_ISREG(about.st_mode) or about.st_size > SMALL:
            return ""
        with open(file, encoding="utf-8", errors="surrogateescape") as it:
            return it.read()
    except OSError:
        return ""


def locate(folder):
    """The repository a folder is in, found by looking. Git itself would read the settings in there first."""
    at = os.path.realpath(folder)
    while os.path.isdir(at) and os.path.basename(at) != ".git":
        own = os.path.join(at, ".git")
        if os.path.isfile(own):
            leads = re.match(r"gitdir: (.+?)\r?\n?$", text_of(own))
            own = leads and os.path.normpath(os.path.join(at, leads.group(1)))
        if own and os.path.lexists(os.path.join(own, "HEAD")):
            return at, own, os.path.normpath(os.path.join(own, text_of(os.path.join(own, "commondir")).strip()))
        if os.path.dirname(at) == at:
            break
        at = os.path.dirname(at)
    raise Refused("gone")


def is_safe(name):
    return all(part and part not in (b".", b"..") and part.lower() != b".git" for part in name.split(b"/"))


def is_on(value, otherwise):
    return otherwise if value is None else value.lower() in ("true", "yes", "on", "1")


def mixes_case(top):
    """Whether names that differ only in case are the same file here."""
    name = os.path.basename(top)
    other = name.upper() if name == name.lower() else name.lower()
    if name == other:
        return sys.platform == "darwin"
    try:
        return os.path.samestat(os.lstat(top), os.lstat(os.path.join(os.path.dirname(top), other)))
    except OSError:
        return False


class View:
    """
    A git folder of our own for looking at somebody's project, as in changesView.cjs. It uses the files and objects of the
    project and none of its settings, except the few that say how names and line ends are written.
    """

    def __init__(self, ask, place):
        self.ask, self.place = ask, place
        self.top, self.own, self.common = locate(ask["cwd"])
        self.index = os.path.join(place, "index")
        self.extra = []
        self.plain = dict(ask["plain"], PATH=os.environ.get("PATH", os.defpath), HOME=place, XDG_CONFIG_HOME=place)

    def theirs(self, words, **how):
        """For questions about branches and commits, which only the project's own folder can answer."""
        return run_git(self.ask["quiet"] + words, self.top, dict(self.plain, GIT_DIR=self.own), **how)

    def git(self, words, **how):
        env = dict(self.plain, GIT_DIR=self.place, GIT_WORK_TREE=self.top, GIT_INDEX_FILE=self.index)
        # In quotes, because a folder may have a colon in its name.
        env["GIT_ALTERNATE_OBJECT_DIRECTORIES"] = json.dumps(os.path.join(self.common, "objects"), ensure_ascii=False)
        return run_git(self.ask["quiet"] + self.extra + words, self.top, env, **how)

    def settings(self, words, env):
        told = run_git(["config", "-z"] + words, self.place, env, fine=(0, 1)).decode("utf-8", "surrogateescape")
        return dict(one.split("\n", 1) if "\n" in one else (one, "true") for one in told.split("\0")[:-1])

    def prepare(self):
        home = os.path.expanduser("~")
        for name in ("objects", "refs", "info"):
            os.mkdir(os.path.join(self.place, name))
        self.write("HEAD", "ref: refs/heads/none\n")
        own = {}
        for file in (os.path.join(self.common, "config"), os.path.join(self.own, "config.worktree")):
            if text_of(file):
                own.update(self.settings(["--file", file, "--no-includes", "--list"], self.plain))
        theirs = dict(self.plain, HOME=home, GIT_DIR=self.place, XDG_CONFIG_HOME=os.environ.get("XDG_CONFIG_HOME") or os.path.join(home, ".config"))
        for name in ("GIT_CONFIG_NOSYSTEM", "GIT_CONFIG_GLOBAL"):
            theirs.pop(name, None)
        person = self.settings(["--includes", "--get-regexp", r"^(core\.(autocrlf|eol|excludesfile|attributesfile)|filter\..*\.(clean|process))$"], theirs)
        person.setdefault("core.excludesfile", os.path.join(theirs["XDG_CONFIG_HOME"], "git", "ignore"))
        person.setdefault("core.attributesfile", os.path.join(theirs["XDG_CONFIG_HOME"], "git", "attributes"))
        said = lambda name: own.get(name, person.get(name))
        self.format = "sha256" if own.get("extensions.objectformat") == "sha256" else "sha1"
        self.filters = set(found.group(1) for found in map(re.compile(r"filter\.(.+)\.(?:clean|process)$").match, list(own) + list(person)) if found)
        crlf, eol = said("core.autocrlf"), said("core.eol") or ""
        core = {
            "repositoryformatversion": "1" if self.format == "sha256" else "0",
            "bare": "false",
            "filemode": is_on(own.get("core.filemode"), True),
            "symlinks": is_on(own.get("core.symlinks"), True),
            "ignorecase": mixes_case(self.top),
            "autocrlf": "input" if (crlf or "").lower() == "input" else is_on(crlf, False),
            "safecrlf": "false",
            "bigFileThreshold": self.ask["tooLarge"],
        }
        if sys.platform == "darwin":
            core["precomposeunicode"] = is_on(own.get("core.precomposeunicode"), True)
        if eol.lower() in ("lf", "crlf", "native"):
            core["eol"] = eol
        config = "[core]\n" + "".join("\t%s = %s\n" % (name, str(value).lower()) for name, value in core.items())
        self.write("config", config + ("[extensions]\n\tobjectformat = sha256\n" if self.format == "sha256" else ""))
        self.write("info/exclude", "\n".join(self.ask["leftOut"] + [text_of(os.path.join(self.common, "info/exclude"))]))
        self.write("info/attributes", text_of(os.path.join(self.common, "info/attributes")))
        for name in ("excludesFile", "attributesFile"):
            self.extra += ["-c", "core.%s=%s" % (name, re.sub(r"^~(?=/)", lambda _: home, said("core." + name.lower())))]
        self.take_index()

    def write(self, name, text):
        with open(os.path.join(self.place, name), "w", encoding="utf-8", errors="surrogateescape") as file:
            file.write(text)

    def take_index(self):
        """A copy of the project's index, so that git never writes to the real one."""
        real = os.path.join(self.own, "index")
        for _ in range(5):
            try:
                before = os.stat(real)
                shutil.copyfile(real, self.index)
                now = os.stat(real)
            except FileNotFoundError:
                return
            if (now.st_ino, now.st_mtime_ns, now.st_size) == (before.st_ino, before.st_mtime_ns, before.st_size):
                break
        else:
            raise Refused("slow")
        # Git looks closer at files that changed in the second its index was written, so the copy has to carry the same time.
        os.utime(self.index, (int(before.st_mtime),) * 2)
        for name in os.listdir(self.own):
            if re.match(r"sharedindex\.[0-9a-f]+$", name):
                shutil.copyfile(os.path.join(self.own, name), os.path.join(self.place, name))

    def include(self):
        """Puts new files and conflicts into our copy of the index, so that git compares them like any other file."""
        try:
            listed = self.git(["ls-files", "-z", "-t", "-o", "-u", "--exclude-standard"], entries=NEW_FILES).split(b"\0")[:-1]
        except Refused as error:
            if str(error) != "big":
                raise
            return False
        names = sorted(set(line[2:] if line.startswith(b"? ") else line[line.index(b"\t") + 1:] for line in listed))
        empty = self.ask["nothing"][self.format]["file"].encode()
        said = b"".join(b"100644 " + empty + b" 0\t" + name + b"\0" for name in names if is_safe(name))
        if said:
            self.git(["update-index", "-z", "--add", "--replace", "--index-info"], said=said)
        return True

    def head(self):
        return self.theirs(["rev-parse", "--verify", "-q", "HEAD^{commit}"], fine=(0, 1)).decode().strip() or None

    def branch(self):
        named = re.match(r"ref: refs/heads/(.+)\n?$", text_of(os.path.join(self.own, "HEAD")))
        if not named or named.group(1) != ".invalid":
            return named and named.group(1)
        return self.theirs(["symbolic-ref", "-q", "--short", "HEAD"], fine=(0, 1)).decode("utf-8", "replace").strip() or None

    def main(self):
        """The main branch and the commit where this work left it, or None when there is nothing to compare with."""
        if not self.head():
            return None
        remote = "refs/remotes/origin/"
        lines = self.theirs(["for-each-ref", "--format=%(refname) %(symref)"] + [remote + name for name in ("HEAD", "main", "master")] + ["refs/heads/main", "refs/heads/master"]).decode("utf-8", "replace").splitlines()
        refs = dict(line.split(" ", 1) for line in lines)
        name = refs.get(remote + "HEAD", "")[len(remote):] or next((one for one in ("main", "master") if "refs/heads/" + one in refs or remote + one in refs), None)
        if not name:
            return None
        places = ([] if name == self.branch() else ["refs/heads/" + name]) + [remote + name]
        known = self.theirs(["for-each-ref", "--format=%(refname)"] + places).decode("utf-8", "replace").split()
        base = known and self.theirs(["merge-base", "HEAD"] + known, fine=(0, 1)).decode().split()
        return base and {"name": name if "refs/heads/" + name in known else "origin/" + name, "base": base[0]} or None

    def diff(self, base):
        """What git says about every file, and its lines when they are wanted."""
        words = ["diff", "--raw", "--numstat", "-z", "--no-color", "--no-ext-diff", "--no-textconv", "--ignore-submodules=dirty", "-M"]
        words += ["-p", "-U3", "--inter-hunk-context=3"] if self.ask.get("patch") else []
        read = lambda: self.git(words + [base, "--"] + (self.ask.get("names") or []), most=self.ask.get("limit") or MOST, seconds=12)
        found = read()
        return read() if self.filters and self.overlook_same(found) else found

    def overlook_same(self, found):
        """
        Git compares files that were written in the same second as its index. Without the program they go through, like
        large ones of which git only keeps a note, they never look the same, so time and size have to do.
        """
        listed = found.split(b"\0")
        changed = [listed[i + 1] for i in range(0, len(listed) - 1) if re.match(br":\d{6} \d{6} \S+ \S+ M$", listed[i])]
        said = self.git(["check-attr", "-z", "--stdin", "filter"], said=b"".join(name + b"\0" for name in changed)).split(b"\0") if changed else []
        through = set(said[i] for i in range(0, len(said) - 1, 3) if said[i + 2].decode("utf-8", "surrogateescape") in self.filters)
        same = []
        # "100644 <id> 0\t<name>\0" and then a few lines with the time and the size among them.
        for name, written, size in re.findall(br"\d{6} [0-9a-f]{40,64} 0\t([^\0]*)\0[^\0]*?mtime: (\d+)[^\0]*?size: (\d+)[^\n]*\n", self.git(["ls-files", "-z", "-s", "--debug"]) if through else b""):
            if name in through:
                try:
                    now = os.lstat(os.path.join(self.top.encode("utf-8", "surrogateescape"), name))
                    if now.st_size == int(size) and int(now.st_mtime) == int(written):
                        same.append(name)
                except OSError:
                    pass
        if same:
            self.git(["update-index", "-z", "--assume-unchanged", "--stdin"], said=b"".join(name + b"\0" for name in same))
        return same


# One look at a project is work enough at a time.
looking = threading.Lock()
places = set()


def compare(ask):
    """What changed in a project since its last commit or against its main branch: a line about it, and what git diff says."""
    with looking:
        place = tempfile.mkdtemp(prefix="tron-looks-")
        places.add(place)
        try:
            view = View(ask, place)
            about = {"top": view.top, "branch": view.branch()}
            home = os.path.realpath(os.path.expanduser("~"))
            if view.top == "/" or (home + "/").startswith(view.top + "/"):
                return json.dumps(dict(about, unread=True)).encode() + b"\n"
            view.prepare()
            if not view.include():
                about["more"] = True
            main = view.main() if ask.get("wantsMain") else None
            if main:
                about["main"] = main["name"]
            base = (main or {}).get("base") if ask["against"] == "main" else view.head() or ask["nothing"][view.format]["tree"]
            if not base:
                raise Refused("gone")
            return json.dumps(about).encode() + b"\n" + view.diff(base)
        finally:
            shutil.rmtree(place, ignore_errors=True)
            places.discard(place)


def inside(ask):
    """A file of a project, unless its name leads out of it."""
    top = locate(ask["cwd"])[0]
    file = os.path.join(top, ask["path"])
    about = os.lstat(file)
    if not (os.path.realpath(os.path.dirname(file)) + "/").startswith(top + "/") or not stat.S_ISREG(about.st_mode) or about.st_size > ask["tooLarge"]:
        raise Refused("gone")
    with open(file, "rb") as it:
        return it.read()


def runs(ask):
    try:
        os.kill(ask["pid"], 0)
        return True
    except OSError:
        return False


def about(pid):
    """What Linux says about a program: who started it, its terminal, and whether it is in front there."""
    with open("/proc/%d/stat" % pid, "rb") as file:
        # Its name can have blanks and brackets.
        fields = file.read().rsplit(b")", 1)[1].split()
    parent, group, _, terminal, front = map(int, fields[1:6])
    return {"pid": pid, "parent": parent, "terminal": terminal, "isInFront": group == front}


def beside(shell):
    terminal = about(shell)["terminal"]
    for name in os.listdir("/proc"):
        try:
            if name.isdigit():
                one = about(int(name))
                if terminal and one["terminal"] == terminal:
                    yield one
        except (OSError, IndexError, ValueError):
            pass


ROW = re.compile(r"\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)")


def programs(ask):
    """The programs in the terminal of this shell."""
    if os.path.isdir("/proc/self"):
        found = []
        for one in beside(ask["pid"]):
            try:
                with open("/proc/%d/cmdline" % one["pid"], "rb") as file:
                    words = file.read().rstrip(b"\0").split(b"\0")
            except OSError:
                continue
            found.append(dict(one, started=b" ".join(words).decode("utf-8", "replace")))
        return found
    terminal = told("ps", "-p", str(ask["pid"]), "-o", "tty=")
    if not terminal or "?" in terminal:
        return []
    rows = map(ROW.match, told("ps", "-ww", "-t", terminal, "-o", "pid=,ppid=,stat=,args=").splitlines())
    return [{"pid": int(row.group(1)), "parent": int(row.group(2)), "isInFront": "+" in row.group(3), "started": row.group(4)} for row in rows if row]


def variable(ask):
    """As a program in that terminal has it, for somebody may have set it in the files of their shell. A Mac does not tell."""
    wanted = ask["name"].encode() + b"="
    if not os.path.isdir("/proc/self"):
        return None
    for one in beside(ask["pid"]):
        try:
            with open("/proc/%d/environ" % one["pid"], "rb") as file:
                for pair in file.read().split(b"\0"):
                    if pair.startswith(wanted):
                        return os.fsdecode(pair[len(wanted):])
        except OSError:
            pass
    return None


ANSWERS = {one.__name__: one for one in (home, size, read, exists, names, folders, git, compare, inside, runs, programs, variable)}


def say(kind, number, data):
    data = struct.pack(">I", number) + data
    data = kind + struct.pack(">I", len(data)) + data
    with lock:
        while data:
            data = data[os.write(1, data):]


def answer(ask):
    try:
        found = ANSWERS[ask["what"]](ask)
        if isinstance(found, bytes):
            say(b"b", ask["n"], zlib.compress(found, 1))
        else:
            say(b"a", ask["n"], json.dumps(found).encode())
    except BrokenPipeError:
        os._exit(0)
    except Exception as error:
        say(b"e", ask["n"], str(error).encode("utf-8", "replace"))


def listen():
    os.write(1, b"\0TRON-KEEPS\0")
    rest = b""
    # One long look at a big project holds up nothing else.
    with ThreadPoolExecutor(6) as pool:
        while True:
            data = os.read(0, PIECE)
            if not data:
                for place in list(places):
                    shutil.rmtree(place, ignore_errors=True)
                os._exit(0)
            rest += data
            while len(rest) >= 5:
                end = 5 + struct.unpack(">I", rest[1:5])[0]
                if len(rest) < end:
                    break
                pool.submit(answer, json.loads(rest[5:end].decode()))
                rest = rest[end:]


listen()
