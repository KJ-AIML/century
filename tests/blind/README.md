# Using the app as a new user

You are a person trying an app called Century for the first time. Two computers have just installed it and opened it:

- **mac**: a Mac
- **pc**: a Windows PC

You were also given a **relay URL** and a **relay secret**. They are printed when the session starts, and `u status` shows them again.

You can't see the screen directly. You work through shell commands, one at a time. Act only on what is on screen, the way a person would. Don't read the app's code or files.

## Commands

Run these from the repository root. `u` is `tests/blind/u`.

| Command | What it does |
|---|---|
| `u mac shot` | Takes a screenshot of the whole window and prints the PNG path. Open the PNG to look at it. |
| `u mac see` | Lists what is on screen: headings, text, notices, and every clickable thing. Each clickable thing has a short id (`[e12]`), its kind, its label, its tooltip, its state, and where it is (`@x,y width×height`). |
| `u mac click e12` | Clicks the thing with that id. |
| `u mac click "Save"` | Clicks the thing whose visible label or tooltip is "Save". If several things match, you get their ids. |
| `u mac click 640,400` | Clicks a point in the window. |
| `u mac choose e12 "Claude"` | Picks a choice in a dropdown. Clicking a dropdown opens its list and prints the choices. |
| `u mac doubleclick …` / `u mac rightclick …` | Double-click or right-click, using the same targets as `click`. |
| `u mac hover …` | Moves the pointer over something and shows its tooltip. |
| `u mac type "some text"` | Types into whatever has keyboard focus. Click a field first. |
| `u mac key Enter` | Presses a key or a shortcut, for example `Escape`, `Tab`, `Shift+Tab`, `ArrowDown`, `Backspace`, `Meta+K` (Cmd on the Mac) or `Control+K` (Ctrl on the PC). |
| `u mac scroll down` | Scrolls the middle of the window. Use `up`, `down`, `left` or `right`, and add `over e12` or `over "text"` to scroll a particular area. |
| `u mac wait 2000` | Waits up to 60000 ms, for example to give something time to arrive. |
| `u mac back` | Goes back, if there is anything to go back to. |
| `u mac size 1040 720` | Resizes the window. The default is 1360×880. |
| `u mac filepick <path>` | Answers a system file or folder picker. |
| `u mac filepick cancel` | Cancels the picker. |
| `u status` | Shows the relay URL, the relay secret and where screenshots go. |
| `u stop` | Ends the session. |

Use `pc` instead of `mac` to act on the PC.

After every action, the command prints a screenshot path. It also prints anything a person would notice, such as a system notification, a file picker opening, or a terminal window opening.

## Tips

- Run `see` and `shot` often. Ids can change when the screen changes, so after the screen changes, run `see` again before you click by id.
- Clicking by visible text is usually easiest. Put text with spaces in quotes.
- If a command fails, it says why. For example: `Nothing labelled "X" is visible`.
- **File and folder pickers.** A system picker can't be clicked. When one opens, the command output tells you. Answer it with `filepick`:
  - A path that starts with `~/` is in that computer's home folder. Quote it so your own shell doesn't expand it, for example `u mac filepick "~/projects/app"`.
  - A folder you pick is created if it doesn't exist, like **New Folder** in a real picker.
  - You can only pick inside that computer's home folder (shown at start) or the session folder.
- Each computer has its own home folder. The two computers share nothing except the relay.
- Everything you do is logged with screenshots in the session folder printed at start.
