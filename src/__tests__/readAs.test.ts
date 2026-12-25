import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { madeBy } from "../features/box/programs";
import { readAs, runnable } from "../features/box/readAs";
import { forgetPrograms, getCommandCompletions, invalidateScannedCommands, loadScannedCommands, onMachine, rememberMade, rememberProgram } from "../utils/commandClassifier";

// What people type every day, and what they ask. The programs that a Mac has are known, as after a scan.
const SCANNED =
  "at bat batch brew bun cargo claude code codex cut date deno docker eza fd ffmpeg file find fold gh git go head htop install jq join kubectl last leave link look make mail man node npm npx open paste pip pnpm print python3 rails read rg rustc say script sort source split strip swift sum terraform test time tmux touch top uv vim wait watch what who write yarn yes";

const COMMANDS = String.raw`
for i in 1 2 3; do echo n$i; done
for f in *.png; do sips -Z 800 "$f"; done
while true; do date; sleep 1; done
until ping -c1 host; do sleep 1; done
if [ -f x ]; then echo yes; fi
case $1 in a) echo a;; esac
greet() { echo hi; }
function greet { echo hi; }
{ echo a; echo b; } > out.txt
(cd /tmp && ls)
[[ -f x ]] && echo yes
((x++))
FOO=bar npm start
FOO=bar
NODE_ENV=production node server.js
! grep foo x
$EDITOR notes.txt
$(which node) -v
!!
!git
..
...
~
ls
ls -la
cd ..
cd my folder
cd -
git status
git commit -m "fix the thing that is broken"
git commit -am 'what we did, and why it is not done'
git log --oneline -5
git add all
git push origin main
git show HEAD
npm run dev
npm run all
npm i -D typescript
npx create-vite my-app
make
make test
make -j4 all
time make
time npm run build
sudo make install
sudo apt install the-thing
sudo !!
watch ls
find . -name '*.ts'
find . -type f
open .
open README.md
say hello to you all
kill 1234
kill -9 %1
top
who
which node
test -f x
sort names.txt
sort -u all.txt
head file.txt
man ls
history | grep ssh
echo what time is it
echo "is this it?"
printf 'the %s\n' end
docker ps
docker compose up
docker compose up -d
docker compose logs -f web
docker run -it --rm ubuntu bash
kubectl get pods
kubectl get all -n my-app
kubectl logs my-pod
terraform plan
brew install jq
brew upgrade all
pip install requests
cp a b
cp a.txt b.txt
mv a b
touch a b c
print -P "%F{red}the end"
/usr/bin/env the thing
mkdir -p a/b
rm -rf node_modules
chmod +x run.sh
ssh me@host
ssh me@host uptime
scp a me@host:
rsync -av src/ dst/
python3 script.py
python3 -c 'print("why is it")'
node -e "console.log('how are you')"
code .
export A=1
alias ll='ls -la'
curl -s https://example.com | jq .
rg "where is it" src
rg TODO src
grep -r "the end" .
sed -i '' 's/is/was/' a.txt
awk '{print $1}' a.txt
tar xzf a.tgz
ls | wc -l
ls > files.txt
cat a.txt | grep b
cat 说明.md
cd 项目
echo 你好
gh pr list
gh pr create --title "Make it work" --body "for all of you"
go build ./...
cargo test
uv run main.py
claude
claude "what does this do"
codex --help
./run.sh the thing
~/bin/x
"/opt/My Tools/go" now
Get-ChildItem -Recurse
Get-Process node
[Console]::OutputEncoding
foreach ($i in 1..3) { $i }
if (Test-Path x) { rm x }
git commit -m "fix: permission denied on upload"
git commit -m "docs: say what error: means"
gh issue create --title "Syntax error in the parser"
grep -rn "error:" src
grep error: app.log
rg 'fatal:' logs
docker logs app 2>&1 | grep -i "connection refused"
tail -f app.log | grep error:
echo "error: no input" >&2
npm run error
bind 'set enable-bracketed-paste off' 2>/dev/null; echo off
ls; kestrel
ls;date
cat a.txt | while read line; do echo $line; done
clear; echo the end of it
cat a.txt | grep is it there
git add all; git commit -m "fix it"
date;
clear; yes 'Hamburgefonstiv 0123 ' | tr -d '\n' | head -c 300
kestrel --version
kestrel list | less
kestrel list; date
kestrel build && kestrel run
kestrel > out.txt
Rscript plot.R
go test
go mod tidy
next dev
yes | rm -i x
cat -
git checkout -
"/Applications/Some App.app/Contents/MacOS/app" --version
time for i in 1 2; do sleep 1; done
for f in *.txt; echo $f; end
if test -f x; echo yes; end
$ npm install
% brew install jq
`;

const REQUESTS = `
what is using port 3000
what time is it
why did that fail
how do I undo a commit
who changed this file last
can you explain this error
fix it
clean up the disk
find the biggest files here
find all todo comments
show me the last commit
list the files that changed
make a new react app
make the tests pass
open the readme and summarize it
test whether the server is up
install the dependencies
install nvm
write a script that renames photos
go to my downloads folder
kill whatever runs on port 3000
sort these files by date
delete the build folder
create a branch called test
run the tests
start the dev server
commit this
time how long the build takes
watch this folder for changes
look at the log and tell me what is wrong
for each file count the lines
for all images in here make thumbnails
if the build passes push it
while you are at it fix the typo
until when is this certificate valid
case sensitive search for foo
print the names of all images
cat pictures please
/etc/hosts is broken, fix it
npm why does this fail
git is broken, help
git push to origin
git log for all files in src
docker does not start, why
docker won't start
npm install fails with EACCES
node keeps crashing
cp the config to the backup folder
mv all images to a new folder
rm all the log files
ls the files here
cd into the src folder
cd to my projects folder
python3 script.py says no module named foo
ssh to the build box and restart it
kubectl says the pod is pending
Find the bug.
Is the server running?
Git status please
"run the tests" does not work
git 提交一下
docker 为什么启动不了
npm 怎么升级
把所有图片压缩一下
帮我看看这个目录
运行测试
continue
Continue with the next one
done
yes
Yes, go on
yes do that
go ahead
go on
Go back
go fix it
next step
Test
Test everything
Make icons bigger
Parallel requests fail
break it down
then run the tests
return to the old layout
for the login page, use the new form
{"level":50,"msg":"boom","time":"2026-12-25 10:00:00"}
{ "name": "shop", "version": "1.0.0" }
[{"a":1}]
"scripts": { "dev": "vite" }
<div class="a">Hello</div>
zsh: command not found: foo
fatal: not a git repository
npm ERR! code ELIFECYCLE
make: *** [all] Error 2
404 when I open the page
2026-12-25 10:00:00 [warn] a > b
Fix: the header - it overlaps
Header - too large
header > nav overlaps
make the tests pass; then push
open the readme & summarize it
docker is not running; please start it
git push; then tell me why it fails
logo | menu overlap
price > cost
`;

const lines = (text: string) => text.trim().split("\n");

describe("reading what is typed", () => {
  beforeAll(() => {
    loadScannedCommands(SCANNED.split(" "));
    // Words that nobody knows are looked for on the computer, and are not there.
    for (const text of lines(REQUESTS)) rememberProgram(text.split(" ")[0], false);
  });
  afterAll(() => {
    invalidateScannedCommands();
    forgetPrograms();
  });

  it.each(lines(COMMANDS))("runs %s", (text) => expect(readAs(text)).toBe("run"));
  it.each(lines(REQUESTS))("asks %s", (text) => expect(readAs(text)).toBe("agent"));

  it.each([
    "cat > notes.md <<EOF\n# What to do\nPlease fix the login page, why is it slow?\nEOF",
    "cat <<-'END'\n\thello there\n\tEND",
    "git commit -F - <<MSG\nfix: say what went wrong\n\nIt was the cache.\nMSG\n",
    "psql mydb <<SQL\nselect * from users where name = 'what';\nSQL",
    "Set-Content notes.md @'\nWhat should we do next?\n'@",
    "echo upper\necho lower",
    "cd app\nnpm install\nnpm run dev",
    "python3 -c \"\ntry:\n  import x\nexcept Exception: pass\"",
    "cat > notes.txt <<EOF\nerror: nothing\nEOF",
    "# Don't forget this one\nbrew install jq",
    "$ git status\n$ git pull",
  ])("runs several lines: %j", (text) => expect(readAs(text)).toBe("run"));
  it.each(["- login is broken\n- colours look wrong", "1. fix login\n2. colours", "# Login\nThe page is broken", "git push\nfatal: The current branch has no upstream branch.", "npm install\nnpm ERR! code ENOENT", "diff --git a/x b/x\nindex 1..2", "please explain cat <<EOF", "What does this do?\ncat <<EOF\nhello\nEOF\nand why", "fix this:\nTypeError: x is not a function\n  at main"])(
    "asks about several lines: %j",
    (text) => expect(readAs(text)).toBe("agent"),
  );

  it.each([
    ["  secret-command ", "  secret-command"],
    ["$ docker run \\\n  -p 80:80 \\\n  nginx\n$ docker ps", "docker run \\\n  -p 80:80 \\\n  nginx\ndocker ps"],
    ["# Don't forget this one\n#\n\nbrew install jq # a good one", "brew install jq # a good one"],
    ["# Install it\n$ brew install jq", "brew install jq"],
    // With the output below it is an excerpt, and nothing to run.
    ["$ npm test\n2 failed", "$ npm test\n2 failed"],
    ["cat <<EOF\n# What to do\nEOF", "cat <<EOF\n# What to do\nEOF"],
    ["#!/bin/sh\necho hi", "#!/bin/sh\necho hi"],
  ])("hands the shell a plain command: %j", (copied, plain) => expect(runnable(copied)).toBe(plain));

  it.each([
    ["greet() { echo hi; }", ["greet"]],
    ["function say-hi { echo hi; }; alias gs='git status'", ["say-hi", "gs"]],
    ["alias -g L='| less'", ["L"]],
    ["echo alias=x (nothing)", []],
  ])("learns what is made by %s", (command, names) => expect(madeBy(command)).toEqual(names));

  it("asks each computer for the programs that it has", () => {
    const there = (text: string) => onMachine("ssh:web", () => readAs(text));
    loadScannedCommands(["kestrel"]);
    expect(readAs("kestrel list")).toBe("run");
    expect(getCommandCompletions("kest")).toEqual(["kestrel"]);
    expect(there("kestrel list")).toBeNull();
    expect(onMachine("ssh:web", () => getCommandCompletions("kest"))).toEqual([]);
    rememberProgram("kestrel", false, "ssh:web");
    rememberProgram("occ", true, "ssh:web");
    expect(there("kestrel list")).toBe("agent");
    expect(there("occ status")).toBe("run");
    expect(readAs("occ status")).toBeNull();
    // What everybody knows is known everywhere, and so is what somebody has made here.
    expect(there("git status")).toBe("run");
    rememberMade("gst");
    expect(there("gst now")).toBe("run");
    invalidateScannedCommands();
  });

  it("waits for an answer about a name it does not know", () => {
    expect(readAs("greet world")).toBeNull();
    rememberProgram("greet", true);
    expect(readAs("greet world")).toBe("run");
    // Known now, so words that a sentence might have do not turn it into one.
    expect(readAs("greet you")).toBe("run");
  });
});
