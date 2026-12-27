<!-- 1.22.0 -->
Claude Code and Codex on a server read like those on your own computer: what they say, and what they have changed. On your phone they are a chat.

## New

- **Agents on a server, as text.** Start Claude Code or Codex in a session over SSH, and what they say stands beside the terminal: step by step, with pictures, tables and code. On your phone you write to them like in a chat. `/` lists the commands and skills that they have on the server, and `@` finds the files there.
- **What has changed there.** The number of changed lines stands in the head of a session on a server too. Press it, and you read every change line by line. Mark lines, write what should be different, and the agent there gets all of it at once. This also works on your phone.
- **And everything that belongs to it.** The list of sessions and the notifications have the last words of an agent on a server. Beside its name stands how full its context is. When the limit of your plan has stopped it, "Go on then" works there too.
- **It keeps up over a slow line.** When the connection breaks, the words stay, and what was said meanwhile comes in once it is back. After a restart of Tron the conversation is found again.
- **What you have skipped.** After an update, "What is new" goes back to the version you had, and no longer tells only of the last one. Settings → Updates keeps the news of the last versions.

A small Python program reads all this there, through your SSH connection and for as long as you are connected. It leaves your projects and the files of the agents as they are. That needs Python 3 on the server, and a shell that goes on without a connection, as Tron starts them. Undo and copies are only for folders on your own computer.

## Repairs

- When an agent was started together with another command, like `cd shop && claude`, the box said "What you type goes to the program". Now it says which agent that is.
- When an agent went to another branch, the head of its session still showed the old one until the agent ended.
- A session that you left right after a `cd` kept the old folder, in the list and after a restart. So did one where Tron was closed in the next second or two.

<!-- 1.21.0 -->
# Tron 1.21
Push, and Tron follows the checks on GitHub. When one fails, press Enter, and your agent gets the log. Or let it go on by itself until they pass.

## New

- **After a push Tron follows the checks.** It doesn't matter whether you or an agent has pushed. Beside the branch you see how they go: a turning ring, a check mark, or a red dot. Press the branch for the whole list, with what has failed first. When they are through and you are somewhere else, you hear of it, also on your phone. This works with GitHub's own program, `gh`, as the account that you have signed in there. You can turn it off in the settings, under Agent.
- **Fix.** When a check has failed, the box says which one, and the key says Fix. Claude Code or Codex gets the names, the logs as files and the end of the first. If none is running there, the one you used last in this project starts with it. Tron's own agent can do it too.
- **Fix and push until they pass.** This switch is in the menu of the branch and behind the small arrow of the key. Whatever fails goes to your agent by itself, up to three times. You hear when everything has passed, or when that did not help. Tron waits while the agent asks you something, and while you are typing to it.
- **Run failed checks again.** For a test that fails only now and then, or a check that was cancelled because no machine was free, the menu of the branch starts just those again. Tron also notices when somebody does that on GitHub.
- **Changes show while an agent works.** The number of changed lines at the top and the list of changes follow Claude Code and Codex every few seconds. Until now they were only read again when a turn was over.

## Repairs

- The short messages at the bottom covered the box when there was a card, a picture or a question in it. Now they stand above it, and on a phone above the keyboard.
- When two agents had tried something and you kept neither, one of the two copies could stay for good instead of for a week.
- On Windows a command of Tron's agent could get lost in a shell that was started inside of another one. The agent then waited for two minutes.

<!-- 1.20.0 -->
# Tron 1.20
Let Claude Code and Codex try the same and keep the better one, point at what you mean in your web page, start an agent in any project with two presses, and see at once what is done since you looked.

## New

- **Let two try.** Choose it in the menu of the key and say what you want. Claude Code and Codex both work on it, each in a copy of your project, with everything you have not committed yet. Your own folder stays as it is, and you go on in it. Two cards show what each of them does, and when one has a question, you answer it right there. When both are done, press Compare: their answers, files and lines stand side by side, on your phone one behind the other. Keep one and its changes come into your folder, or neither. Undo takes them back, and both copies stay for a week. With only one of the two installed, it tries twice.
- **Point at a page.** Open the page of your dev server in Tron, press the pointer in its head and click what you mean. Say what should change, point at more, and send all of it at once. Your agent gets your words, a picture with a number at each place, the selector, the size and the looks, and with React, Vue or Svelte in development the component and its file. This works on your phone too, for the pages that Tron opens there.
- **Start an agent in a project.** Press +, then "Start an agent", and choose. Tron lists the folders where you have worked with Claude Code or Codex, the last one first, and starts the agent there. That also works on your phone, without a line to type. In the search (⌘P) the first letters of a project are enough.
- **What is done since you looked.** A session in which something has ended has a dot until you have seen it, at the computer or on your phone. It is still there after a restart. ⌘⇧U takes you to the next session that waits for you, and then to those with a dot.
- **Sessions wait for their drive.** When Tron starts and the drive of a session is not connected, the session says so, keeps what it showed, and goes on with its agent as soon as the drive is back. Until now it moved to your home folder for good, without a word, and Claude Code and Codex did not come back. The same goes for a folder that is gone or that Tron may not open, and for saved sessions. Your phone shows it too.
- **A copy is ready to work in.** The packages of your project, like `node_modules` and what Composer or Cargo have put there, are in a copy at once and take no more room, on every drive that can clone files, like that of any current Mac. An agent there can run the tests right away.
- **When the disk is full, Tron says so.** Nothing new could be kept then, and you did not hear of it. Tron goes on trying, and the line goes once there is room.
- The middle button of the mouse closes a session in the list.

## Repairs

- After a crash or a power cut all of your sessions are back. Those opened in the last minutes before it were missing, with the agents in them.
- A phone that lost its connection while it was loading could lose sessions it had open, begin a new one on your computer, or show a shell that never started. Now it waits for the connection, says so, and goes on where it was.
- One font that did not arrive was enough, and Tron stayed at "Loading Tron" in a browser. Now it starts without it and fetches it a little later. When loading hangs, there is a button to try again.
- A browser that keeps nothing for a page, or has no room left for it, shows Tron all the same. It said "Tron ran into a problem", and reloading did not help.
- Two tabs of one browser share their settings now. What you changed in one was undone by the next change in the other, a new key for a model too.
- A terminal fills its room again after the window has moved to another display. Until you changed its size, there could be an empty strip beside it, or columns were cut off.
- When you write Chinese, Japanese or Korean, Enter takes the word, wherever you write. In the search it ran the first hit, and a session was renamed to what was half written.
- A shell that cannot start says why, with "Try again". It was an empty terminal that took what you typed and did nothing.
- One shell that takes long no longer holds up the whole window when Tron starts, and a new session is there at once, also when its shell is not.
- Past conversations, projects and saved sessions that cannot be read no longer look as if there were none. They say so and have another try.
- What went wrong with a saved session could not be seen. It stood under the buttons of the window.
- What goes wrong is said in words. Some messages were for programmers, like "Error invoking remote method" or "Start the server with: npm run dev:web".
- On a phone, the line that says what is the matter with a session ended in dots. All of its words are there now.
- A question to Tron's own agent goes on when a part of what it knows about the terminal cannot be read. It failed, or waited forever.
- In the light look, the overview showed pale colours of programs that nobody could read.
- An agent that takes long to start is found again after a crash. Tron looked for its conversation once, and on a busy computer that was too early.
- The name of a long file keeps its end, so `Order.test.tsx` cannot be taken for `Order.tsx`.
- In the list of changes, new lines have the same room on both sides, also beside the scrollbar.

<!-- 1.18.0 -->
# Tron 1.18
Agents that go on when the limit of your plan is over, a phone that tells you what they said last and keeps up on a slow connection, and a window that you can close on a Mac.

## New

- **Agents go on when the limit is over.** When Claude Code stops at a limit of your plan, Tron says until when, and keeps the computer awake for up to eight hours before that. After the 5-hour limit Claude Code usually goes on by itself, and the list of sessions shows the time. Where it does not, because the weekly limit is days away, Tron was restarted or Remote Control is on, press "Go on then" once for all agents that have stopped. That works while no window or page is open, and on your phone the box says the same.
- **What you send stands there at once.** A request to Claude Code or Codex appears in the conversation the moment you send it. While the agent is busy it says "Waits". Until now there was no sign of it before the agent had written it down, which can take minutes. If nothing comes of it, because a menu is open in the terminal for example, Tron says that too, and one press shows you the terminal.
- **Your phone says what an agent said last.** The list of sessions shows it under each name, like a messenger, or what an agent needs you for, or the last command of a shell. When an agent has finished, the notification brings its words too, on the phone and at the computer.
- **Made for the road.** On a slow connection your phone shows the words of an agent in about half the time. A new session is there with the press, and what you type waits for its shell. While an agent works the phone loads about 2 MB an hour. It was up to 170 MB. And after an update of Tron it loads only half of the page again.
- **Your saved machines on your phone.** "Connect a machine" on a phone or another computer now lists the machines that are saved in the app, with their names and colours. One press connects, with the password that your computer has. The phone never gets to see it. The session is one of the app: it goes on when you put the phone away, and stands in the list at your computer. What was saved on the phone before moves to the app.
- **On a Mac you can close the window, and everything goes on.** Sessions, agents and your phone stay connected. Click Tron in the Dock, and the window is back as it was. ⌘Q quits.
- **How full the context is.** The number stands beside Claude Code or Codex in the box, wherever you read its words. A press shows more, with "Shorten it now", and for Codex how much of its limits is used.
- **Your phone gets new versions by itself.** From now on a page that is open while Tron is updated loads the new one as soon as you are not busy with it. What you have typed is still there. For this version, reload it once.

## Repairs

- On a slow connection your phone gave up on the words of an agent after four seconds. It showed the terminal instead, and made it narrow at your computer too. Now it waits for them.
- What you sent right after opening a page on a slow connection could go to Tron's own agent instead of Claude Code.
- When the connection broke while a new session was made, there could be two of them.
- When the connection broke in the second after you had scanned the code, the phone asked for another one.
- A session with an agent on another computer opens on your phone at once. It took four seconds.
- A phone that is opened in the second after an agent has begun shows its words right away. It showed the terminal first, and made it narrow at your computer.
- A part of the page that could not be loaded no longer takes the whole window with it.
- On a phone, a button no longer looks touched after you have tapped it.
- Long names stay in their place. The name of a model could cover the word beside it, a machine the buttons of a question, and some menus scrolled sideways.
- What is new in a version is there at once, also without a connection. It was loaded from GitHub, which sometimes refused.
- The wheel that turns while Tron is busy is round. In four places it was only a line.
- Where the system uses a proxy, web pages open in Tron and the agent can search the web. Both went around it.
- The question before a project starts a tool of its own shows the whole command. The end of a long one was cut off.
- Where devices, machines or tools cannot be read, "Try again" stands beside it.
