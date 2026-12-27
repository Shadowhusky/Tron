# Answers what Tron wants to know about the agents on this computer, for as long as the connection lasts. serverDisk.cjs
# sends this file through the connection, and Python runs it from memory. It changes nothing here.
import json, os, re, struct, subprocess, threading, zlib
from concurrent.futures import ThreadPoolExecutor

# Of one answer.
MOST = 64 << 20
NAMES = 20000
GIT_SECONDS = 8
PIECE = 1 << 16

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


def git(ask):
    done = subprocess.run(["git"] + ask["args"], cwd=ask["cwd"], stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=GIT_SECONDS)
    if done.returncode:
        raise OSError("git ended with %d" % done.returncode)
    return done.stdout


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
    told = lambda *options: subprocess.run(("ps", "-ww") + options, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, timeout=GIT_SECONDS).stdout.decode("utf-8", "replace")
    terminal = told("-p", str(ask["pid"]), "-o", "tty=").strip()
    if not terminal or "?" in terminal:
        return []
    rows = map(ROW.match, told("-t", terminal, "-o", "pid=,ppid=,stat=,args=").splitlines())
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


ANSWERS = {one.__name__: one for one in (home, size, read, exists, names, folders, git, runs, programs, variable)}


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
                os._exit(0)
            rest += data
            while len(rest) >= 5:
                end = 5 + struct.unpack(">I", rest[1:5])[0]
                if len(rest) < end:
                    break
                pool.submit(answer, json.loads(rest[5:end].decode()))
                rest = rest[end:]


listen()
