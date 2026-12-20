# The line

Tron's interface is one idea applied everywhere: **a machine is a line, and what happens on it are stops.**

A session is a thick coloured line that starts at a terminus beside its name, runs down the gutter of the terminal, turns the corner at the bottom and becomes the baseline you type on. Each command is a stop. When you ask in plain words, a branch leaves the line, does its work in the thread beside the terminal, and joins the baseline again when it is finished. The colour always says which machine you are on, so "am I on production?" is answered before you read anything.

Prototypes are in [`prototypes/`](prototypes). Built screens are compared with them, not the other way round.

| Prototype | Covers |
| --- | --- |
| `line-light`, `line-dark` | The workspace: sidebar, rail, branch, the Line |
| `approval` | A command waiting for permission, pane header |
| `connect` | Connect a machine |
| `settings` | Settings, with provider setup inline |
| `phones`, `duo` | Phone, iPhone Duo open and closed |
| `colour` | The Colour theme |
| `overview` | All machines at once |

## Rules

1. **Colour means machine. Shape means state.** A filled stop is current or done, a hollow one is idle, a larger hollow red one failed, a gap in the line means it is waiting for you. Never use colour alone for state, and never use a machine's colour for something that is not about that machine.
2. **One place to type.** Commands, questions, approvals and follow-ups all happen on the Line. The thread never grows a second input.
3. **The terminal never resizes for chrome.** The Line grows upward over a translated terminal. Opening the thread and dragging dividers resize once, at the end.
4. **Nothing shifts.** Slots have fixed sizes before their content arrives. Status text uses fixed-width or right-aligned slots.
5. **Quiet everywhere else.** Flat neutral surfaces, one hairline weight, no cards, shadows only on things that float. The line is the only loud thing on screen.

## Line anatomy

| Part | Desktop | Phone |
| --- | --- | --- |
| Line weight | 5 px | 5 px |
| Rail centre from the pane edge | 22.5 px | 16.5 px |
| Terminal text inset | 46 px | 34 px |
| Corner radius | 22 px | 18 px |
| Terminus | 20 px ring, 5 px stroke | same |
| Command stop | 12 px filled, 3 px gap above and below | 11 px |
| Failed stop | 16 px ring, 4 px stroke, red | same |
| Waiting stop | 16 px ring, 4 px stroke | same |

Splits under 520 px wide use the phone column.

## Machines

A machine is this computer, an SSH host, or another computer running Tron. Each gets a colour that stays the same for as long as the machine is known, and that people can change. This computer is green. Anything named like production is red. The rest take the next free colour from blue, pink, orange, teal, sky and slate.

Browser pages and editors belong to the machine they were opened from. Pages opened on their own sit in a neutral "Pages" group.

## Tokens

Defined in [`src/styles/tokens.css`](../../src/styles/tokens.css).

| Token | Light | Dark |
| --- | --- | --- |
| `--bg` | `#ffffff` | `#17181b` |
| `--side` | `#f3f4f6` | `#202225` |
| `--ink` | `#111417` | `#eceef0` |
| `--ink-2` | `#4a5057` | `#a9aeb5` |
| `--ink-3` | `#666c74` | `#8d939b` |
| `--hair` | ink at 10% | white at 10% |
| `--field` | `#f3f4f6` | `#24262a` |
| `--raised` | `#ffffff` | `#25272b` |

Line colours are set in OKLCH so every machine carries the same visual weight: lightness 0.62 on light, 0.71 on dark. Filled buttons use a darker step on light so white text keeps 4.5:1, and dark text on the line colour on dark.

**Type.** Recursive, in one family for both voices: proportional for people, monospaced for machines. Typed text slides from one to the other along Recursive's own axis the moment Tron recognises a command. Box drawing and Powerline glyphs come from JetBrains Mono so full-screen programs keep unbroken frames. Both fonts are under the SIL Open Font License.

**Motion.** Critically damped springs, 0.3 to 0.4 s, always interruptible. Only transform and opacity move. A branch draws itself once, when the work starts. Reduced motion swaps every movement for a short fade.

## Sizes

| Width | Layout |
| --- | --- |
| 900 and up | Sidebar, terminal, thread beside it |
| 640 to 899 | Terminal and thread, side by side when the pane is wide enough. Machines in a drawer |
| under 640 | One surface. Thread and terminal swap on the same rail. Machines in a drawer |

iPhone Duo: open landscape puts the fold between terminal and thread; open portrait stacks the terminal above the thread; the status column on the closed phone is respected through `safe-area-inset-right`.
