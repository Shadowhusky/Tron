# Prototypes for 1.13

Pages with sample content, drawn with the app's own stylesheets. Open them in a browser. The state follows the `#`, the look follows `?look=`: `changes.html?look=light#send`. What is new is in [`new.css`](new.css) and moves into `src/styles` with the screens.

| Page | States |
| --- | --- |
| `changes.html` | `read`, `mark`, `send`, `undo`, `undone`, `kept`, `copy`, `incopy` |
| `remote.html` | `list`, `none`, `add`, `added`, `here` |
| `signin.html` | `code`, `typed`, `wrong`, `gone`, `password` |
| `tools.html` | `list`, `empty`, `ask`, `add` |
| `box.html` | Six new states of the box, below each other |

## Changes

- The number at the right end of a terminal's head opens and closes the sheet. It is there while the folder has changes that are not committed, and its place is free otherwise, so nothing moves.
- The sheet takes the place and the width of the conversation. Going from one to the other never resizes the terminal. Close brings back what was there.
- What is new is bright on a field and has its number. What is gone is faint and has none. Colour is only in the sign.
- Up to three equal lines between two changes are shown. More are counted, and a press shows them.
- The title chooses what is compared: Not committed, Last request, Against main (with the real name of that branch).
- A press marks a line, dragging or Shift marks several. The same press or Esc takes the mark away. While something is marked, what is written in the box belongs to it, and the key says Add.
- While comments wait, the key says Send even when nothing is typed, because there is something to send. A request that is typed goes along. A command still runs, and the comments wait.
- A comment stays with its line when the file changes. When the line is gone, it moves to the head of the file and quotes the line.
- Keys while the sheet has the focus: up and down between lines, left and right between files, Enter marks.

## After a request

- One line under the answer. The files open the sheet for this request, Undo takes them back at once. There is no question, because Redo brings them back. Copy joins the line at its end.
- What could not be taken back is named in one sentence below.

## A copy

- The branch in the head opens the menu. A copy gets the name of the session with "copy", a branch with the same ending, and says what it is a copy of instead of its long path.
- "Throw this copy away" asks only when something would be lost.

## Remote access and signing in

- The sign-in page works like everything else: the text above, one box below, the key says what Enter does. On a phone the box sits above the keyboard.
- The field writes capitals and the gap by itself and takes a pasted code in any form. The eighth character signs in.
- When a device has signed in, the dialog changes in place from `add` to `added`, without changing its size.
- With several addresses the first line of the dialog chooses one: On your network, Over Tailscale.
- "Open on this computer" opens the browser here, already signed in.
- In a browser that is signed in, the page shows the devices without the switch, the reach and the port. A server without a screen lets in its next device this way.

## Tools

- State left, result right. A press on a name shows what the server offers.
- "Add a tool" has one field. The line below it says in plain words what will happen, before anything does.
- The question before a tool is used is made of the tool's own name and its server. Titles and descriptions come from the server, so they are never part of the question.

## The box

- An offer is the grey text that is there anyway, with Tab behind it. It comes when a command has failed and goes when somebody types or the next command runs.
- The offer names the model that would get the output.
