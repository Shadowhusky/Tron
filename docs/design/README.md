# One box, one key

Tron is one idea applied everywhere: **you read above and act below.** The terminal and the conversation are for reading. Everything you decide happens in one box under them: typing a command, saying what you want, approving a command, adding the next thing, stopping.

The button at the end of the box is **the key**. It says what Enter will do, before you press it: Run, Ask, Plan, Queue, Stop. It takes the colour of the machine it acts on, so a red key means production.

Prototypes are in [`prototypes/`](prototypes). Built screens are compared with them. Generated pictures contain small mistakes; where a picture and this page disagree, this page wins.

| Prototype | Covers |
| --- | --- |
| `tiles-dark`, `tiles-light` | The workspace: sidebar, terminal, conversation, box |
| `ask-dark` | A command that waits for a yes |
| `states` | Every state of the box and its key |
| `connect`, `settings` | Connect a machine, settings |
| `connect-empty`, `connect-trouble` | Connect a machine when Tron knows none, and when Tailscale has something to say |
| `phones`, `duo` | Phone, iPhone Duo open both ways |
| `colour` | The Colour theme |
| `overview` | Every session at once |
| `1.13/` | Changes and comments, Undo under an answer, copies, signing in from another device, tools, offers in the box. Its own [README](prototypes/1.13/README.md) says how each one behaves |
| `1.20/` | `point`: pointing at places in a page. `states`: its box, from nothing to sent. `two-box`, `two-compare`, `two-phone`: two agents try the same |
| `1.21/` | `failed`, `menu`, `phone`: how the checks of a push go, and what has failed |
| `1.14/` | `thinking`: what a model thinks. `pictures`: pictures in the box, and a model that cannot see them. `away`: a program that has the pane to itself |

## Rules

1. **One place to act.** Nothing above the box asks for input. Approvals, questions, the queue and suggestions all open inside it.
2. **The key tells the truth.** Its word is what Enter does right now. It is the only strong colour on screen. With nothing to send it is neutral and shows only the return sign.
3. **Nothing touches the box.** No line, rail, badge or handle crosses or wraps an input. Nothing is connected with drawn lines anywhere: things belong together because they are close, aligned and share a tone.
4. **State left, result right.** What something is doing sits in a 14 px slot left of its name: a spinner, a check, a red dot. How it went sits at the right edge. This is the same in the sidebar, the terminal margin and the conversation.
5. **Mark only what needs a look.** A failed command gets a red dot in the margin. Success is silent.
6. **The terminal never resizes for the box.** The box grows upward over the sheets, and the terminal slides up only as far as it takes to keep the cursor in view. Opening the conversation, dragging a divider and a box that makes room for a program resize it once, at the end.
7. **Nothing shifts.** Slots have their size before their content arrives. The key has a fixed minimum width. Status text uses tabular figures.
8. **Colour means machine.** It appears as a small dot beside the machine's name and as the fill of the key, nowhere else. Red as a state is only ever a 6 px dot, a word, or the ring around a field that still needs something.

## Surfaces

| Surface | Token | What it is |
| --- | --- | --- |
| Desk | `--side` | The window. The sidebar sits straight on it, without a border |
| Sheet | `--bg` | Terminal, conversation, settings, pages. Flat, 12 px corners, 8 px apart |
| Box | `--raised` | The input. Also menus and dialogs, which float with `--lift` |
| Field | `--field` | Code, output and form fields inside a sheet |

A hairline (`--hair`) is for long lists and menu groups. Everything else is separated by space and tone.

## Room

Everything with an edge, which is a fill, a border or a ring, has the same room on every side. What the eye takes as the text runs from the top of a capital letter to the line it stands on, so that is what counts, not the CSS padding.

- **A card** keeps its contents 16 px from every edge, its title included. A list row that opens into a card is already 56 px high, so its name does not move and has that room from the start.
- **The box** has two lines. What has an edge of its own starts and ends 10 px from the box: the key, a command to approve, a thumbnail, a highlighted row. Text starts and ends at 22 px, inside those things too.
- **A button in a corner** is as far from one edge as from the other.
- **Wide things under each other** start and end on the same line. A field and the card below it do not differ by a few pixels.
- **Text needs 10 px** to the edge of a panel, and 6 px to the side and 4 px above and below on a button or a chip. It sits in the middle of its button.
- **A long text ends in dots or fades out.** It is never cut through a letter or a line, and never squeezed to a sliver: what gives way does so completely. A box of code shows whole lines.
- **A dialog that is taller than the screen scrolls** and keeps its buttons in sight.
- **A finger leaves no highlight behind.** Phones keep the look of a mouse above whatever was tapped last. `vite.config.ts` gives every `:hover` rule the condition that there is a mouse, so nothing may show only on hover on a touch screen.
- **Nothing is cut off, and nothing lies on top of something else.** That includes the field of a button that only shows under the pointer. An empty box has one grey text, the hint or nothing. When somebody presses its key with nothing typed, that text comes forward for a moment and the caret stands there.
- **At the bottom of a phone** the box stands 20 px from the edge, just above the line there. The strip that the system asks for is higher, and only what scrolls may use it.

`e2e/tests/27-spacing.spec.ts`, `28-spacing-touch.spec.ts` and `44-phone.spec.ts` open every screen and measure all of this with `expectTidy` from `e2e/helpers/tidy.ts`. A new screen, menu or dialog gets a line there.

## Workspace

| Part | Size |
| --- | --- |
| Sidebar | 232 px. Machine row 30 px, session row 32 px, names aligned at 39 px |
| Gap between sheets and around them | 8 px. Between two sheets the gap is the divider you drag |
| Sheet header | 46 px, 52 px on touch. Name 600, then path and branch in `--ink-2`, tools at the right |
| Text inset in sheets and box | 22 px. On phones 16 px in sheets and 20 px in the box |
| Conversation | 38% of the pane, between 340 and 560 px |
| Box | 92 px at rest, 14 px corners. Text 17/26, control row 34 px |
| Key | 34 px high, at least 84 px wide, 9 px corners |

| Pane | Layout |
| --- | --- |
| 880 px and wider | Terminal and conversation beside each other |
| 640 to 879 px and at least 700 px high | Terminal above, conversation below |
| smaller | One at a time, with a button in the header and a sideways swipe between them |

Panes in a row share it evenly, and a new one makes all of them a little narrower. Once somebody has moved a divider, only the pane that is split gives of its room. In a narrow pane the name and the key stay, and everything else makes way.

A keyboard on the screen takes its room from everything but the terminal. When less than 360 px are left, the head moves out of the window and the box has one row: the text and the key, or the keys that a phone lacks while a program runs. The terminal does not change its size, it only shows more of itself.

iPhone Duo: open landscape puts the gap between the two sheets on the fold, open portrait stacks them with the gap on the fold. The closed phone's status column is respected through `safe-area-inset-right`.

The terminal is drawn by the page or by the graphics processor, and nobody may see which: the same letters on the same pixels. What it cannot show, such as a picture that is too large, leaves one dim line in its place.

## The key

| Situation | Word | Fill |
| --- | --- | --- |
| Nothing typed | return sign only | neutral |
| Reads as a command | Run | machine |
| Reads as a request | Ask | machine |
| Answer only, plan first, suggest a command | Answer, Plan, Suggest | machine |
| The agent asked something | Reply | machine |
| Working, nothing typed | Stop, with a square. Only a press or ⌃C stops, never Enter | neutral |
| Working, something typed | Queue | neutral |
| A command waits for a yes | Run | neutral for the first half second, while a press does not count, then machine |
| A choice fixed by hand, nothing typed | the word of that choice | neutral |
| The terminal has the focus | the word stays | neutral |
| A program has the terminal | Send, where it would say Run. Nothing runs while something else does | machine |
| That program asks something, nothing typed | Send, since Return alone is an answer too | machine |

Text reads as a request until it is recognised as a command. Then the typed text turns monospaced and the key turns from Ask to Run. The small arrow on the key fixes the choice by hand.

## Who has the keys

Nobody should have to click before they can type.

- **The box has them** from the start, in every new session and split, and again after anything that was opened over it: a menu, a dialog, the overview, another page. A letter typed while nothing has the focus goes there too.
- **A program that waits for keys gets them by itself.** That is one that takes the whole screen, the mouse or the arrow keys, asks a question, or asks for a password. When it ends, the box has them again. The empty box says who has them: "What you type goes to vim".
- **Nobody is interrupted.** With a text begun in the box, or after a click into it, the box keeps the keys until that program ends. Whoever clicked into the terminal stays there.
- **The box answers as well.** While a program asks something, a line goes to the program, and only a question goes to the agent. A password shows as dots and has no arrow on its key. It is not kept, completed or looked up, and no model can get it.
- **What destroys something is told by its program and what that gets**, never by a word in a text: `git commit -m "remove rm -rf"` is a commit, `rm -R` deletes. That goes for Windows, for a command inside of another one, over SSH and in a container, and for what reaches others: a forced push, a package that is published, a server that is taken down. It always asks, and twice.
- **The box knows a command when it sees one.** Words about errors in a commit message or a search are no pasted error, "continue" and "go ahead" are answers, and JSON or a list is something to ask about. A command copied from instructions runs without its `$` and without the comments above it. With its output below it, it is a question.
- **One key can call Tron** from any other program and put it away again. It has none until somebody chooses it in the settings, since every key belongs to someone already.
- **⌘L (⌃⇧L without ⌘) leads to the box** from anywhere in a session, also when the box is away.
- **Out of sight is not out of mind.** A question or a password in a session that is not on screen gets a notice, and its row says "Needs you". A prompt that only waits for its next line, like that of python, asks nobody.
- **⌃C, ⌃D, ⌃Z, ⌃\ and ⌃L** mean the terminal from an empty box too. With a text in it, ⌃C still stops the program that runs. When nothing runs it drops the text, as a shell does, and undo brings it back.

## When the box is away

Claude Code, vim and htop have a place to type of their own. Two of them, one above the other, are one too many.

- **The box steps aside** for such a program and comes back when it ends. The terminal reaches down to the edge of the window, and the program gets that size before it draws for the first time. Pagers, tmux and anything that only prints change nothing.
- **⌘L or the button at the end of the head calls it.** It rises over the terminal as a solid surface, and the last line of the terminal rides on its upper edge. Sending something, Esc or the same keys send it back down, and so does a click into the terminal while nothing stands in it. The size of the terminal stays as it is.
- **It comes by itself when it has something to say**: a command that waits for a yes, a question of the agent.
- **⌘⇧H, the menu of the key and the settings put it away for good.** Then what is typed goes to the terminal, and ⌘L brings the box for one request.
- The first two times a notice says why the box went and which keys bring it back.
- "Make room for other programs" in the settings turns it off. On a touch screen the box always stays.

## An agent that needs more room

Claude Code starts a server and wants to go on. With the `tron` command it opens a terminal of its own, and nobody loses sight of what runs.

- **It is asked for where the agent is.** The question takes the box of that session, in the words of every other question: "Let Claude Code run this in a terminal of its own?" with the command below it. It comes on every screen that shows the session, and the first answer takes it away from all of them.
- **What does no harm is not asked**: to show a file or a page of this computer, to end a program that the agent has started, to close its terminal. What somebody types at the prompt has been decided by that.
- **Nobody is taken away.** The new terminal stands below the session it belongs to, one step in, and the keys stay where they are.
- **It gets a name that says what runs**, the agent's own or that of the command.
- Agents only know the command after somebody has turned that on, since it means a file in the folder of another program.
- **Tron's own agent does the same by itself.** What runs in the terminal of its session goes on, and its commands go to a terminal below, which opens with the first one that is allowed: "Run this in a terminal of its own?" When the agent is done that terminal is gone, unless something still runs there or somebody is looking at it. A program is only stopped for its own command, to start it again, and that is one question: "Stop this program?"
- **Stop means everything it is doing.** The command that it waits for ends too. A server that it has started stays.
- **A password is between the person and the program.** When something the agent runs asks for one, its row says so and waits, the session needs somebody, and the box is a field for the password. Then the agent goes on by itself, without a word to it.

## An agent on a phone

Claude Code runs on the computer, and somebody looks after it from the sofa.

- **The box writes to it.** With an agent in the terminal, "What you type goes to Claude Code" stands in the box, with everything a phone offers for writing: dictation, corrections, a line that can be edited. The menu of the key still leads to Tron's own agent.
- **What it asks can be pressed.** When Claude Code or Codex offers numbered answers, the question stands in the box with those answers below it, in their own words. The terminal above shows what it is about. A press counts after half a second, like every yes. Tron then moves the agent's own mark, sees that it stands on that answer and only then takes it, so a yes can never come out of a no. Whoever begins to write is left alone.
- **Pictures go along.** A photo or a screenshot of the phone becomes a file on the computer, and the agent gets its path the way it expects one. It stays in the box until it has arrived.
- **While nothing is typed, the row holds the keys a phone lacks**: esc, tab, ctrl, the arrows and Return. With ctrl held it has ⇧tab and the letters that agents name on the screen. The plus stays where it is.
- **Return in an empty box sends nothing**, since it could say yes to a question that has just come up. The key in the row does it.
- **The terminal has the size of the screen where somebody is**: where it is opened, clicked or typed in, or looked at again. A phone that is put away gives the computer its size back.
- **It moves like a list.** The lines follow the finger, a flick goes on by itself, and a touch stops it without pressing anything. A program that has the whole screen scrolls itself.

## The words of an agent in the terminal

Claude Code and Codex keep what was said on the disk of the computer where they run. The conversation sheet shows it, on the computer beside the terminal and on a phone in its place.

- **It is the sheet of Tron's own agent**: a heading for each request, what was done, the answer, with the same rows, the same folding and the same search. Nobody has to learn a second one.
- **Whoever was asked last is shown.** The name at the top right says who that is and leads to the other one. It is there only where there are two.
- **It only reads.** Nothing is asked of the agent for it, and nothing it has written is changed. A question that waits for an answer says "Waiting for you" at its step, and is answered in the terminal or with a press in the box.
- **A conversation can have gigabytes.** Its end is there at once. What was said before comes in above while somebody scrolls up, and nothing on the screen moves by it.
- **A request can go on for hours.** Its last 60 rows are in sight, and the plan. One row above them holds the others: "212 earlier steps", or "212+" as long as there may be more. After one press on it somebody just goes on scrolling. The row below it stays where it is, and what somebody has opened stays open. Whoever follows at the end never sees rows go.
- **An agent that goes on by itself** says something at the end of every turn. Once the request is folded only the last of these answers is left.
- **The heading is always there**, also when the request stands further up than anybody has read. Then it has the first words, as Claude Code notes them, or says "An earlier request". A task that the clock began is headed by its name.
- **A failure is told in the words of the agent.** Tron's own advice is about Tron's own models.
- **A long command shows what it is for**, in the words of the agent, and the command itself below it once the row is opened. Before a yes only the command counts.
- **A row names what was run, not what prepared it.** `export …; cd app && npm test` reads "Ran npm test". The whole line stands below once the row is opened, and before a yes nothing is left out. A tool has the name that somebody would say, and no numbers.
- **Where it covers the terminal, the box writes to the agent**, on a phone and in a narrow window. The keys of a terminal have no use there. While the agent works and nothing is typed the key says "Stop", and does what Esc does there.
- **What is sent stands there at once.** Its heading is there with the press, with "Sending" below it, and stays where it is when the agent has written it down. While that still works on something else the text is a row that says "Waits". An agent that is free takes what it gets within a moment. If it has not after ten seconds, something in the terminal is in the way, and the row says "Not picked up yet" with the way there.
- **What has ended meanwhile has a mark.** A notice goes after some seconds, and whoever comes back after an hour wants to know which agents are done. A dot in the colour of the machine stands where the spinner was, until somebody has the session in sight, at the computer or on a device. It outlives a restart. `⌘⇧U` leads to the next session that needs somebody, and then to those with a mark.
- **The last words tell sessions apart.** Where a row of the list has a second line, as on a phone, it is what was said last there: by the agent, or "You:" and a request without an answer yet, or what somebody is needed for. A shell has its last command, for an empty prompt says nothing. The note stands beside the name, and the words run below both. When an agent has finished, the notice in the app and the notification on a phone bring the same words.
- **Nobody has to come back for a limit.** When the plan has reached one, the list of sessions says when the agent goes on, whoever sees to that. Where it does so itself Tron types nothing, for a key could end that. Everywhere else one press is enough for all agents that have stopped. A card asks for it at the computer and the box on a phone.
- **How full its context is** stands beside its name, in the box where that writes to it and at the head of the conversation elsewhere. Nobody knows how much Claude Code has room for, so that is a number and never a guessed share. A press says what it means, how much of the plan Codex has used, and shortens it.
- **It is told by name what it knows by name.** `/` lists its commands and skills and `@` the files of the project, above the text, as earlier commands are. A row has the name, what can follow it, and what it does: behind it at the computer, below it on a phone. A tap or Tab puts the name into the text, and nothing is sent by it. A name that has only begun turns the key into "Use": it ends the name, and the next press sends it. The sign alone sends nothing. Where the answer stands only in the terminal, the terminal comes forward.
- **When the agent has ended, its words stay** until the sheet is closed.
- **What the agent has seen can be seen.** A picture that somebody has sent stands above the steps. One that a step has brought opens below its row, as wide as the column, for it is what the step was about. It has its room before it is there, so nothing moves when it comes.
- **Who only reads changes nothing.** While a phone shows the words, the terminal keeps the size that it has at the computer. It gets that of the phone the moment the phone pulls it into sight, and draws again before the first strip of it can be seen.
- **Nothing that was said is lost.** The palette finds every conversation with Claude Code or Codex by its name, its folder or the words of any request, while somebody types. A press goes on with it in a session of its own, in its folder, and a phone opens it with its words. One that is open already is shown instead of opened twice, for both would write to it. Where another program has it open, going on makes a copy, and the row says so. The list has only what somebody has begun, and only what can go on.
- **Enter means what was typed.** Some hits need a moment. Until all of them are there, others may still come in above, and the list shows those for the words before. So Enter waits for the first hit that belongs to the words, one second at most where something else would do as well. Whoever goes to a row with the arrows or the mouse means that row.
- **Reading comes before starting.** "Past conversations" also looks through everything that was said, by either side. The newest hits come first, more come in below while older files are read, and nothing above them moves. Who looks for something that was said wants to read it, so a press opens the conversation at that place, in the panel that is there already: the title stands where the words were typed, the words are marked in the upper third, and more comes in on the way up and down. No agent runs for that. One key at the bottom goes on with it, Escape leads back to what was found. Nothing of it is kept but the places in the files where somebody speaks, as long as Tron runs.

## Pictures and long texts

- **Paste, drop or choose.** A picture stands above the text in its own proportions, 64 px high and 72 px on touch. A press lifts it to full size from where it stands and puts it back there. Arrows lead to the next one, and dragging it away closes it. Two fingers make it larger around the point between them, or a pinch on a trackpad. Then one finger moves it, it never leaves the window, and a tap brings all of it back.
- **A picture is never dropped without a word.** When the model of the session cannot look at pictures, one line says so by name and offers a model that can. When that only turns out after sending, the answer says it, and "Try again" sends the text and the picture once more.
- **It goes along.** The agent keeps its tools while it looks at a picture, and a follow-up still sees it.
- **A pasted text of 20 lines or more** becomes a chip that goes along with the request, instead of filling the box. A press on it puts the text into the box after all.
- A file that is no picture is typed as its path.
- **Files get to where the session is.** On another computer a path of this one leads nowhere, so what is dropped or pasted there is copied first, up to 25 MB, and its path there is typed. Copies are readable only by the person, and go after a week.

## Links

A path on the screen is a click away from the file, wherever it stands: in the output of a compiler, in the box of an agent, in `ls`, in an answer.

- **Only what is there is a link.** The computer that runs the session looks whether a file exists before its name is marked. So nothing that only looks like a path can be pressed by mistake, and no press ends with "not found".
- **The names on the disk say where a path ends.** Spaces, quotes, brackets, letters of any language and the text right behind it do not matter.
- **It is one link in every form.** Wrapped by the terminal, broken by a program inside a frame, a table or a split screen, cut at the front (`…/layout/Panes.tsx`), in the middle or at the end, written by git or by a shell, or printed in a container where the project lies in another folder.
- **All of it is marked**, exactly under its letters in each row that it stands in, and nothing beside it.
- **It opens at the place that is named**: `:12:5`, `(12,5)`, `#L12`, `line 12`, and the numbers that `rg` and `eslint` write below the name of a file.
- **Where several files fit, somebody chooses.** The nearest comes first.
- An address that was cut off is no link, because it would lead somewhere else. When it stands in full nearby, it is that one.
- The first click counts, also when it comes before the answer. So does a tap.

## Coming back

Pages come and go: a phone throws them away, a laptop sleeps, the app starts anew after an update. The terminal does not.

- **It is the same terminal.** Its text, its colours, the program that has the whole screen, what the mouse and the arrow keys do there, and the commands above that can be jumped to. Also what was printed while nobody was there.
- **Nobody sees it being put together.** It appears once, finished. The program in it is not asked to draw again, and does not notice.
- **After a restart** it stands as it was left, in its colours, and the new prompt comes below. A prompt behind which nobody had typed is not left there a second time.
- **Agents go on.** Claude Code and Codex come back with the conversation they had, and with the options they were started with. That happens when somebody opens the session, so ten of them do not all wake up at once. Until then the session keeps the name that its agent had given it.
- **What Tron does not start, it offers.** The line of any other program that was running stands in the empty box in grey, with Tab behind it, until something else runs there. That goes for agents as well when somebody has turned the first off, or when Tron ended while one was only just coming back.
- **What somebody has ended stays ended.**
- **A server's shell waits.** It goes on there while the connection is gone, and "Offline. What runs there goes on." says so. Then its output continues at the letter where it stopped, also after Tron itself was restarted. Nobody has to know tmux for that.
- **A server is no lesser place.** Its shell marks failed commands, offers the way on and names its folder and branch like one of this computer.
- **Another device** gets the terminal as it is now, not everything that ever happened in it.
- **On a slow line somebody waits for the right thing.** When the app knows that there are words to read, the page says "Reading the conversation…" for as long as they are on their way, and never shows the terminal in between. What is sent before the page knows who will get it waits in the box.
- **A new session is there with the press**, also where its shell is at the other end of a slow line. What is typed waits for the shell and never goes to the session of before.
- **After an update an open page becomes the new one by itself**, out of sight or when nobody has touched it for a minute. What was typed is still there. A dialog, a file that is not saved or an agent of the page keeps it from doing so.
- **A part that has not arrived says so in its own place**, and everything else goes on.

## Reading back

- While the output of a command fills the screen and its own line is further up, the head names that command where the folder was. A press leads to where it begins.
- A right click on an output is about its command: copy what it printed, or ask about it. When something is selected, the menu is about that instead.
- The arrow at the bottom leads to the newest line. It is there only while there is something below.

## Every session at once

The overview shows each session as a small live sheet, grouped by machine. The session on screen shrinks into its card and the picked card grows back into the window, so it is always clear where things are. A session that waits for an answer is outlined in its machine's colour. Arrow keys move, Enter opens, typing searches.

## Finding

- ⌘F looks where somebody reads: in the terminal or in the conversation, whichever was used last. Both have the same bar with the same keys, and mark what they find in the same two tones.
- The bar steps down when it would lie over what it has found. The first rows cannot be scrolled out from under it.
- The palette finds a session by its name, by what it printed and by what was said in it, the newest line first. A press opens the session at that line, with the bar, so Enter goes on to the next one. On a phone no keyboard comes up over it.

## Closing and bringing back

Closing asks only when something would be lost: a program that still runs in the session, named in the question ("npm run dev is still running."), or a page that is not saved. A shell at its prompt, or Claude Code waiting for input, closes at once.

An update never costs an agent its work. When "Restart" is pressed while one is working, the notice says "Restarts when the agent is done" and offers "Now". Then it also waits until nobody has touched the computer for half a minute.

Notices stand at the foot of the sidebar, next to the sessions they are about, and cover nothing. Only without a sidebar do they lie in the corner.

A notice never takes the keys from somebody who is typing, neither when it comes nor when it is pressed. That is also why a new version is offered as one: it says "Tron 1.14 is out", counts while it downloads, and ends as "Restart". A dialog with what is new opens only when it is asked for.

What was closed leaves a notice, "Closed" with Bring back, for ten seconds. Bring back (⌘⇧T, or ⌃⇧Z on keyboards without ⌘) returns the session to its place. Within the ten seconds the program in it is still running. Later the session comes back with what it showed, from the File menu or the palette. The last ten closings are kept.

## Pressing

- **Every press leads somewhere.** When something is missing, what was pressed opens, the field that needs it gets a red ring and the focus, and one sentence says what to type. The ring goes with the first letter.
- **Connect tries first.** Tron signs in with what it has, like `ssh` does. What the machine still wants shows when it asks for it. Only a password that is known to be missing is asked for at once.
- **What looks like a key goes down**, by 3 %. Rows and words stay in place and answer with their tone: one that shrinks takes its end away from under the mouse, and the press is lost.
- **A row that is one button** can be pressed anywhere. The word at its end, such as Connect or Open, only says what the press does.

## Nothing here, or something wrong

A page never shows a lone sentence where its list would be. A list without entries is one card with the ways to fill it: an icon, what it is, one sentence that says what to do, and a button where one press is enough. When a source of the list has trouble, its card stands under the heading of that source, in the place and with the edges of a row: a red dot, what is wrong, what to do about it, and the button that does it. On a narrow page the buttons fill the card.

## Machines that do not answer

The window never waits for a machine. A session on a machine that is far away or switched off shows what it showed last, at once. Its row says Connecting and the pane says Reconnecting, but only after 0.4 s, since most machines answer before anyone needs to know.

What is typed blind arrives whole or not at all. Letters that nobody can take are lost, and so is the rest of that line when the connection returns in the middle of it. Half a command is worse than none.

## The conversation

Each request is a heading, followed by what was done and then the answer.

- Heading: 15/20, 600. It stays at the top while its answer scrolls.
- Step: 30 px row, 13.5 px, `--ink-2`. State slot, label, result at the right. A click opens the output below it on `--field`.
- Answer: 14.5/1.6, `--ink`.
- Steps of earlier requests fold into one row.
- The row of what happens now is the only one in full ink.

### What a model thinks

Models think faster than anybody reads, and most of it is not worth reading. So it runs like the subtitles of a film.

- **One sentence at a time** stands under the live row. It stays as long as it takes to read, from 1.2 to 3.6 seconds, and then the newest one takes its place. What came between is left out.
- **The row says what the model is doing** in its own few words when it writes headlines, and "Thinking" when it does not.
- **A press on the row shows every word**, and it stays that way for the next requests until somebody closes it again.
- Afterwards the row says "Thought for 6.4 s" and opens like any other step.

### Text that arrives

- Words come in faint and take their ink one after the other, spread over the time until the next ones are there. So it flows, however unevenly it was sent.
- A mark that is not closed yet is never shown raw, and no paragraph turns into something else while it is written.
- What stands below a part that opens or closes glides along. Whoever has scrolled up stays where they read.

## Changes

- The number at the right end of the head (`+13 −6`) opens and closes the sheet with everything that changed. It is there while the folder has changes that are not committed. The sheet takes the place and the width of the conversation, so the terminal never resizes for it.
- What is new is bright on a field and has its number. What is gone is faint and has none. Only the sign has a colour.
- A press marks a line, dragging or Shift marks several. While something is marked, what is written in the box belongs to it and the key says Add. While comments wait, the key says Send. The conversation is headed by the person's own words, not by the instruction the model gets.
- **Undo** stands under the answer that changed files. It asks nothing, because Redo brings the change back. A file somebody edited since then stays as it is and is named.
- **A copy** is opened from the branch in the head. It is named after its session, and its head says "Copy of" the original. Bringing back takes everything or nothing. Throwing away asks only when something would be lost. What takes more than a second says so in a notice, and the result takes its place.
- Sessions over SSH have none of this, and a head narrower than 520 px has no room for the branch.

## Two try the same

- "Let two try" stands in the menu of the key, and the key says so once. Nobody is taken away: the two sessions appear one step in below this one, and what is typed next goes where it always went.
- Two cards in the box, side by side, say in one line what each agent does now. "Needs you", a limit and the amount of what it changed take the place of that line. A press on a card goes to its session.
- A question of one of them stands below the cards, with its name, what it is about and its own answers, so nobody has to go there for a yes. It only does when all of what it is about can be shown, and never while somebody types.
- When both are done the key of the empty box says Compare. What they did takes the place of the terminal and the conversation, side by side with the same head, words, files and lines. Where there is no room for two, a switch shows one at a time.
- The box asks "Which one do you keep?". Each answer says how much it is, 1 and 2 choose it, and Later changes nothing. A file in the way is named there, and nothing is brought.
- Keeping one is not a verdict that cannot be taken back: Undo stands in the notice, and both copies stay for a week.

## Checks after a push

- The branch in the head is the one name with its state at the right, because there it moves nothing: a spinner while checks run, a check mark when all have passed, a red dot when one has failed.
- Its menu begins with the list. What has failed comes first, then what still runs, each with its time. What has passed is a number. A press leads to GitHub. Below that stands what can be done about a failure: an agent repairs it, or what failed runs again.
- What has failed stands in the box as one card, with the names under it, and the key of the empty box says Fix. Whoever has something else to do types it, and the key follows. Where a program has the terminal and the box is away, a notice beside the sessions says the same, with the same word.
- One press hands it on, and then it is gone. The sentence that the agent gets is a request like any other, in its own conversation.
- "Fix and push until they pass" is a switch, for it goes on when nobody looks. It says what it does and where that ends. Tron never types into something that somebody has begun, opens nothing and takes nobody away: a short message says who works on it.
- What the box says is true now, and not only when it came: when the check runs again, whoever has started it, the card goes and the branch turns.
- Nobody hears of a success in a session on the screen. For one that is out of sight a notice says it, and a dot stays until somebody has looked.

## What the agent uses and waits for

- A **tool** is off until somebody switches it on. The question before it is used shows the tool's own name, its server and what it gets, name by name. Titles and descriptions come from the server, so they are never part of the question.
- After a failed command the empty box offers the way on in the grey text that is there anyway, with Tab behind it. It names the model that would get the output, and it goes when somebody types.
- A model that has sent nothing for 15 seconds gets a live row that says what is awaited ("Waiting for qwen3 to start") and for how long. When Tron gives up, the last words name the model and what to do.

## Signing in

- A browser signs in on a page that works like everything else: the text above, one box below, and the key says what Enter does. The eighth character sends the code.
- A wrong code makes the next try wait. A wait of up to four seconds is sat out without a word; only a longer one is shown.
- "Add a device" shows a picture to scan, an address and a code that works once, for ten minutes. When the device is in, the dialog changes in place.
- **One code is enough for a device.** The browser stays signed in when it empties its storage, and the app on the home screen of an iPhone is signed in from its first moment, as the same device, however it was added. Removing the device ends both.
- In the browser of a phone Tron says once that it can be on the home screen, where it has the full screen. The offer lies over a terminal at most, never over a conversation or a page, and waits while somebody types. In the list of sessions it stands below them until it is answered. Where the browser can add it itself, one press is enough; elsewhere the steps are shown.
- A device that came in is ready. It uses the models that are set up on the computer, without seeing a key, and follows when somebody chooses another one there. What is chosen on the device itself stays its own.
- On a device that is signed in, the terminals open in the app stand under this computer's name and are marked "In the app". Opening one shows the same shell, not a copy, in the size of the screen where somebody is. Closing it there only lets go of it.
- **A terminal begun on a device is one of the app from its first moment.** There it stands in the list, behind what is on the screen, with "On iPhone" beside its name until somebody opens it. Until then the device closes it for good, as its own. After that it is the computer's like all others.
- The first visit of a device shows what is in front on the computer, and so does closing its last session. Nobody starts with an empty shell while there is work to look at.
- **Tron's agent has one conversation per session, wherever somebody looks at it.** It runs in the app. The question, the queue, the model, the thinking and what a request changed are the same on every screen, and whoever answers first has answered. A draft, the place somebody reads at and whether the conversation is open belong to the screen.
- **The computer stays awake while something goes on that nobody has to sit in front of**: an agent that works, or a device that is used. The screen may go dark. After that it stays for half an hour, the time to pick up a phone that has just rung. A phone that gets no answer for 20 seconds says that the computer may be asleep.
- The app's sessions on other machines stand under the names and in the colours those have in the app. One more terminal there is one of the app too, and whoever opened it closes it. While a machine cannot be reached, the device says so and waits: the app is the one that connects again.
- A session of the app has the name on every device that it has in the app, unless somebody names it there.
- While a program serves a page on localhost, its address stands at the right end of the head, and a press offers the ways to open it. It goes when the program ends. Agents only write about such pages, so they have none.
- An address like `localhost:5173` means the computer that printed it, on every device. The menu of the link says on which one the page runs, and that Tron opens it for this device only.

## Calling somebody back

- A device whose page is closed is told when an agent needs somebody, and when one that has worked for a while has finished. The title is the name of the session, the text says what is up and on which computer, and a press opens that session. Where the question is known, the text is the question itself and what it is about, like the command. Nobody has to open Tron to find out whether it can wait. A command that took long says that it has ended, how, and after how long. What somebody ends with a key is no news.
- **Nobody is called about what they can see**: not while they sit at the computer, look at the page or have just touched one. As long as an agent waits, this is looked at again, so a call comes when they have left. Whoever left just before something ended hears of it a minute later.
- A phone is asked once, while an agent works or when Tron has just come onto the home screen. After that the switch is in the settings. The first notification comes at once and says how they look.
- Where something is missing, the switch says what in one line, and a press shows the way: an address with HTTPS, or the home screen of an iPhone. There the app is signed in when it opens.

## Machines

A machine is this computer, an SSH host, or another computer running Tron. Each gets a colour that stays the same for as long as the machine is known, and that people can change. This computer is green. Anything named like production is red. The rest take the next free colour from blue, pink, orange, teal, sky and slate.

Browser pages and editors belong to the machine they were opened from. Pages opened on their own sit in a neutral "Pages" group.

## Type

**Geist** for people, **Geist Mono** for machines: commands, paths in output, keys, code. Weights 400, 500 and 600. Both are under the SIL Open Font License, see [`src/assets/fonts`](../../src/assets/fonts).

## Motion

Paper and ink: surfaces are solid and slide, words take their ink. Nothing blinks, bounces or glows, and nothing swaps from one frame to the next.

| What happens | How it looks | Token |
| --- | --- | --- |
| Something goes to another place | It settles there, critically damped, from where it is on screen. A second push adds to the first | `--settle`, `--settle-time` |
| Words arrive | They take their ink one by one | `--ink-time` |
| Something new appears in place | A short fade, `arrive` | |
| A menu, a page, a row or a notice goes | A picture of it fades. The thing itself is gone at once, so the keys and the mouse already belong to what is below | |
| A page comes: settings, connecting, changes | It covers what was there as a solid surface. It can be pressed from the first moment | `--cover-time` |
| Another look | The old picture fades into the new one, since every pixel changes. A press ends that and goes where it was meant to | |
| Another session | At once. Whoever goes back and forth between two wants no show | |
| The box comes over a terminal | It slides as a solid sheet. Two texts never shine through each other | |

- Everything can be turned around halfway. Nobody waits for an animation, and no press is lost to one: the browser's own transitions keep every press from the page while they run, so only the change of the look uses one.
- Only transform, opacity and clip-path move, apart from the box itself, which is small and isolated.
- Nothing animates because it is on screen; things move when someone does something, or when something arrives.
- What is not known yet is not shown as something else for a moment. A name, a list or a note appears once it is right.
- Reduced motion swaps movement for a short fade or nothing.

Values for every token are in [`src/styles/tokens.css`](../../src/styles/tokens.css).
