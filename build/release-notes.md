<!-- 1.21.0 -->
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
