<!-- 1.22.0 -->
Claude Code and Codex on a server read like those on your own computer, and on your phone they are a chat.

## New

- **Agents on a server, as text.** Start Claude Code or Codex in a session over SSH, and what they say stands beside the terminal: step by step, with pictures, tables and code. On your phone you write to them like in a chat. `/` lists the commands and skills that they have on the server, and `@` finds the files there.
- **And everything that belongs to it.** The list of sessions and the notifications have the last words of an agent on a server. Beside its name stands how full its context is. When the limit of your plan has stopped it, "Go on then" works there too.
- **It keeps up over a slow line.** When the connection breaks, the words stay, and what was said meanwhile comes in once it is back. After a restart of Tron the conversation is found again.

A small Python program reads the files of the agents there, through your SSH connection and for as long as you are connected. It changes nothing on the server. That needs Python 3 there, and a shell that goes on without a connection, as Tron starts them.

## Repairs

- When an agent was started together with another command, like `cd shop && claude`, the box said "What you type goes to the program". Now it says which agent that is.
