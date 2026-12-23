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

## Rules

1. **One place to act.** Nothing above the box asks for input. Approvals, questions, the queue and suggestions all open inside it.
2. **The key tells the truth.** Its word is what Enter does right now. It is the only strong colour on screen. With nothing to send it is neutral and shows only the return sign.
3. **Nothing touches the box.** No line, rail, badge or handle crosses or wraps an input. Nothing is connected with drawn lines anywhere: things belong together because they are close, aligned and share a tone.
4. **State left, result right.** What something is doing sits in a 14 px slot left of its name: a spinner, a check, a red dot. How it went sits at the right edge. This is the same in the sidebar, the terminal margin and the conversation.
5. **Mark only what needs a look.** A failed command gets a red dot in the margin. Success is silent.
6. **The terminal never resizes for the box.** The box grows upward over the sheets, and the terminal slides up only as far as it takes to keep the cursor in view. Opening the conversation and dragging a divider resize it once, at the end.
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
- **Nothing is cut off, and nothing lies on top of something else.** That includes the field of a button that only shows under the pointer. An empty box has one grey text, the hint or nothing.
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
| A command waits for a yes | Run | machine |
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
- **One key can call Tron** from any other program and put it away again. It has none until somebody chooses it in the settings, since every key belongs to someone already.
- **Out of sight is not out of mind.** A question or a password in a session that is not on screen gets a notice, and its row says "Needs you". A prompt that only waits for its next line, like that of python, asks nobody.
- **⌃C, ⌃D, ⌃Z, ⌃\ and ⌃L** mean the terminal from an empty box too. With a text in it, ⌃C still stops the program that runs. When nothing runs it drops the text, as a shell does, and undo brings it back.

## Reading back

- While the output of a command fills the screen and its own line is further up, the head names that command where the folder was. A press leads to where it begins.
- A right click on an output is about its command: copy what it printed, or ask about it. When something is selected, the menu is about that instead.
- The arrow at the bottom leads to the newest line. It is there only while there is something below.

## Every session at once

The overview shows each session as a small live sheet, grouped by machine. The session on screen shrinks into its card and the picked card grows back into the window, so it is always clear where things are. A session that waits for an answer is outlined in its machine's colour. Arrow keys move, Enter opens, typing searches.

## Closing and bringing back

Closing asks only when something would be lost: a program that still runs in the session, named in the question ("npm run dev is still running."), or a page that is not saved. A shell at its prompt, or Claude Code waiting for input, closes at once.

A notice never takes the keys from somebody who is typing, neither when it comes nor when it is pressed. That is also why a new version is offered as one: it says "Tron 1.14 is out", counts while it downloads, and ends as "Restart". A dialog with what is new opens only when it is asked for.

What was closed leaves a notice at the bottom, "Closed" with Bring back, for ten seconds. Bring back (⌘⇧T, or ⌃⇧Z on keyboards without ⌘) returns the session to its place. Within the ten seconds the program in it is still running. Later the session comes back with what it showed, from the File menu or the palette. The last ten closings are kept.

## Pressing

- **Every press leads somewhere.** When something is missing, what was pressed opens, the field that needs it gets a red ring and the focus, and one sentence says what to type. The ring goes with the first letter.
- **Connect tries first.** Tron signs in with what it has, like `ssh` does. What the machine still wants shows when it asks for it. Only a password that is known to be missing is asked for at once.
- **What looks like a key goes down**, by 3 %. Rows and words stay in place and answer with their tone: one that shrinks takes its end away from under the mouse, and the press is lost.
- **A row that is one button** can be pressed anywhere. The word at its end, such as Connect or Open, only says what the press does.

## Nothing here, or something wrong

A page never shows a lone sentence where its list would be. A list without entries is one card with the ways to fill it: an icon, what it is, one sentence that says what to do, and a button where one press is enough. When a source of the list has trouble, its card stands under the heading of that source, in the place and with the edges of a row: a red dot, what is wrong, what to do about it, and the button that does it. On a narrow page the buttons fill the card.

## Machines that do not answer

The window never waits for a machine. A session on a machine that is far away or switched off shows what it showed last, at once. Its row says Connecting and the pane says Reconnecting, but only after 0.4 s, since most machines answer before anyone needs to know.

## The conversation

Each request is a heading, followed by what was done and then the answer.

- Heading: 15/20, 600. It stays at the top while its answer scrolls.
- Step: 30 px row, 13.5 px, `--ink-2`. State slot, label, result at the right. A click opens the output below it on `--field`.
- Answer: 14.5/1.6, `--ink`.
- Steps of earlier requests fold into one row.

## Changes

- The number at the right end of the head (`+13 −6`) opens and closes the sheet with everything that changed. It is there while the folder has changes that are not committed. The sheet takes the place and the width of the conversation, so the terminal never resizes for it.
- What is new is bright on a field and has its number. What is gone is faint and has none. Only the sign has a colour.
- A press marks a line, dragging or Shift marks several. While something is marked, what is written in the box belongs to it and the key says Add. While comments wait, the key says Send. The conversation is headed by the person's own words, not by the instruction the model gets.
- **Undo** stands under the answer that changed files. It asks nothing, because Redo brings the change back. A file somebody edited since then stays as it is and is named.
- **A copy** is opened from the branch in the head. It is named after its session, and its head says "Copy of" the original. Bringing back takes everything or nothing. Throwing away asks only when something would be lost. What takes more than a second says so in a notice, and the result takes its place.
- Sessions over SSH have none of this, and a head narrower than 520 px has no room for the branch.

## What the agent uses and waits for

- A **tool** is off until somebody switches it on. The question before it is used shows the tool's own name, its server and what it gets, name by name. Titles and descriptions come from the server, so they are never part of the question.
- After a failed command the empty box offers the way on in the grey text that is there anyway, with Tab behind it. It names the model that would get the output, and it goes when somebody types.
- A model that has sent nothing for 15 seconds gets a live row that says what is awaited ("Waiting for qwen3 to start") and for how long. When Tron gives up, the last words name the model and what to do.

## Signing in

- A browser signs in on a page that works like everything else: the text above, one box below, and the key says what Enter does. The eighth character sends the code.
- A wrong code makes the next try wait. A wait of up to four seconds is sat out without a word; only a longer one is shown.
- "Add a device" shows a picture to scan, an address and a code that works once, for ten minutes. When the device is in, the dialog changes in place.
- On a device that is signed in, the terminals open in the app stand under this computer's name and are marked "In the app". Opening one shows the same shell, not a copy. Its size follows whoever typed last. Closing it there only lets go of it.

## Machines

A machine is this computer, an SSH host, or another computer running Tron. Each gets a colour that stays the same for as long as the machine is known, and that people can change. This computer is green. Anything named like production is red. The rest take the next free colour from blue, pink, orange, teal, sky and slate.

Browser pages and editors belong to the machine they were opened from. Pages opened on their own sit in a neutral "Pages" group.

## Type and motion

**Geist** for people, **Geist Mono** for machines: commands, paths in output, keys, code. Weights 400, 500 and 600. Both are under the SIL Open Font License, see [`src/assets/fonts`](../../src/assets/fonts).

Critically damped springs, 0.3 to 0.4 s, always interruptible. Only transform and opacity move, apart from the box itself, which is small and isolated. Nothing animates because it is on screen; things move when someone does something. Reduced motion swaps movement for a short fade.

Values for every token are in [`src/styles/tokens.css`](../../src/styles/tokens.css).
