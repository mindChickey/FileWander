# FileWander

[中文](README.zh.md) · [Architecture](docs/architecture.zh.md) · [Design](docs/design.zh.md)

A sidebar for the current directory. Keys are close to [ranger](https://github.com/ranger/ranger). The editor shows the preview. Focus stays in the sidebar until a file is opened for editing, or a terminal is opened.

Open the FileWander icon in the activity bar, or press `Alt+E`. The first time the view appears, it selects the file in the active editor and does not open that file again.

## Keys

Each action is a list of `KeyboardEvent.key` values under `filewander.keys.*`. A value longer than one character that is not a named key, such as `gg`, is a sequence. A sequence waits 200ms for the next key. `Ctrl`, `Alt`, and `Meta` are ignored. Change the lists in Settings; actions with an empty default have a header button and no key until one is set.

| Action | Default | What it does |
| --- | --- | --- |
| Up | `↑` `k` `w` | Previous entry. A file opens in a preview tab. A directory opens as a directory listing in the editor. Focus stays in the sidebar. |
| Down | `↓` `j` `s` | Next entry. Same preview rule as Up. |
| Parent | `←` `h` `a` | Open the parent and select the directory just left. Does nothing when the current directory is a workspace root. |
| Open | `→` `l` `d` `Enter` | Enter a directory. On a file, open it in a normal tab and move focus to the editor. On `..`, go to the parent even at a workspace root. |
| Page up / down | `PageUp` `K` / `PageDown` `J` | Move by one page. |
| Home / end | `Home` `gg` / `End` `G` | First or last entry. |
| Hidden | `.` | Show or hide names that start with `.`. The path shows `.*` while they are visible. |
| Terminal | `t` | Open a terminal in the editor area, in the current directory, and move focus there. |
| Filter | `i` | Focus the box at the bottom. It fuzzy-matches names in the current directory with the same scorer as Quick Open (`Ctrl+P`). `↑` `↓` move through matches. `Enter` on a file opens it and moves focus to the editor. `Enter` on a directory clears the box and leaves focus there. `Enter` with no matches does nothing. `Esc` returns to the list. |
| Create | `n` | Ask for a name in the current directory. `/` separates nested directories. A name ending in `/` creates a directory. A file is opened and focus moves to the editor. |
| Follow | none | Move this sidebar to the active editor file. Does not open a new preview. |
| Go to path | none | Ask for an absolute path. `~` is the home directory. A directory is entered. A file is selected in its parent. |

Click an entry to select it. Double-click does the same thing as Open.

The first row is `..`, except at the filesystem root. Directories come before files. A directory is `name/`, a directory symlink is `name/@`, and a file symlink is `name@`.

## How the editor follows the list

Moving onto a file reuses one preview tab:

1. A tab that is already kept open for that file is shown as it is.
2. An existing preview tab is reused for the new file.
3. Otherwise a new preview tab is created.

This does not change `workbench.editor.enablePreview`. When that setting is off, FileWander still uses one transient preview tab.

Leaving the sidebar closes that browsing preview. A tab already kept open, and a file opened for editing, stay open.

Moving onto a directory shows that directory’s names in the editor. The text updates when a file or directory is created or deleted directly inside it.

The sidebar list refreshes the same way for the current directory. Refresh keeps the current selection when that name is still there, and does not open a new preview.

## How the selection follows the editor

Changing the active editor by hand does not change the current directory.

- The file is in this directory: that file is selected.
- The file is inside a child directory: that first child is selected.
- Otherwise `..` is selected.

That update does not open a preview. The Follow button still moves the directory to the active file, also without a new preview.

Only `file`, `vscode-remote`, and `vscode-vfs` documents are followed. A directory listing opened by FileWander is not.

## Header

The path is relative to the workspace folder when the directory is inside one. Otherwise it is the filesystem path.

The line under the path is the focus color while the list has focus.

| Control | Action |
| --- | --- |
| `+` | Create. |
| `>_` | Terminal. |
| `⌖` | Follow. |
| `/` | Go to path. |

While the filter box is focused, `←` at the start of the text or `→` at the end nudges the box.

Leaving the sidebar clears the filter. Opening a preview does not.

## Run from source

```bash
npm install
npm run compile
```

Press F5 and choose **Run Extension**. The extension activates when the FileWander view is opened.
