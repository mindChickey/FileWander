import * as vscode from 'vscode';
import { baseName, parentPath } from './listing';
import { messages } from './messages';
import { expandHome, isAbsolutePath, isNotFound, parseNewName, withoutTrailingSlash } from './paths';

export interface CreatedEntry {
  parent: vscode.Uri;
  leaf: string;
  directory: boolean;
}

export type GotoTarget =
  | { kind: 'directory'; uri: vscode.Uri }
  | { kind: 'file'; dir: vscode.Uri; name: string };

export async function promptNewEntry(cwd: vscode.Uri): Promise<CreatedEntry | undefined> {
  const value = await vscode.window.showInputBox({
    title: messages.newTitle,
    prompt: messages.newPrompt,
    placeHolder: messages.newPlaceholder,
    validateInput: (text) => {
      const trimmed = text.trim();
      if (!trimmed) {
        return undefined;
      }
      return parseNewName(trimmed) ? undefined : messages.invalidName;
    },
  });
  if (value === undefined) {
    return undefined;
  }
  const parsed = parseNewName(value);
  if (!parsed) {
    return undefined;
  }
  const { segments, directory } = parsed;
  const leaf = segments[segments.length - 1];
  const relative = segments.join('/');
  let parent = cwd;
  for (const part of segments.slice(0, -1)) {
    parent = vscode.Uri.joinPath(parent, part);
  }
  const target = vscode.Uri.joinPath(parent, leaf);
  try {
    await vscode.workspace.fs.stat(target);
    void vscode.window.showErrorMessage(messages.alreadyExists(relative));
    return undefined;
  } catch (error) {
    if (!isNotFound(error)) {
      void vscode.window.showErrorMessage(messages.cannotCreate(relative));
      return undefined;
    }
  }
  try {
    if (directory) {
      await vscode.workspace.fs.createDirectory(target);
    } else {
      if (segments.length > 1) {
        await vscode.workspace.fs.createDirectory(parent);
      }
      await vscode.workspace.fs.writeFile(target, new Uint8Array());
    }
  } catch {
    void vscode.window.showErrorMessage(messages.cannotCreate(relative));
    return undefined;
  }
  return { parent, leaf, directory };
}

export async function promptGoto(cwd: vscode.Uri): Promise<GotoTarget | undefined> {
  const value = await vscode.window.showInputBox({
    title: messages.gotoTitle,
    prompt: messages.gotoPrompt,
    placeHolder: messages.gotoPlaceholder,
    validateInput: (text) => {
      const trimmed = text.trim();
      if (!trimmed || isAbsolutePath(expandHome(trimmed))) {
        return undefined;
      }
      return messages.pathNotAbsolute;
    },
  });
  if (value === undefined) {
    return undefined;
  }
  const expanded = expandHome(value.trim());
  if (!expanded || !isAbsolutePath(expanded)) {
    void vscode.window.showErrorMessage(messages.pathNotAbsolute);
    return undefined;
  }
  const uri = uriForPath(cwd, expanded);
  let stat: vscode.FileStat;
  try {
    stat = await vscode.workspace.fs.stat(uri);
  } catch {
    void vscode.window.showErrorMessage(messages.pathNotFound(expanded));
    return undefined;
  }
  if ((stat.type & vscode.FileType.Directory) !== 0) {
    return { kind: 'directory', uri: withoutTrailingSlash(uri) };
  }
  if ((stat.type & vscode.FileType.File) !== 0) {
    const parent = parentPath(uri.path);
    const name = baseName(uri.path);
    if (!parent || !name) {
      void vscode.window.showErrorMessage(messages.pathNotFound(expanded));
      return undefined;
    }
    return { kind: 'file', dir: uri.with({ path: parent }), name };
  }
  void vscode.window.showErrorMessage(messages.pathNotFound(expanded));
  return undefined;
}

export function openDirectoryTerminal(cwd: vscode.Uri): vscode.Disposable | undefined {
  const terminal = vscode.window.createTerminal({
    cwd,
    location: vscode.TerminalLocation.Editor,
  });
  terminal.show(false);
  const focus = () => {
    void vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup').then(() => {
      return vscode.commands.executeCommand('workbench.action.terminal.focus');
    });
  };
  if (vscode.window.activeTerminal === terminal) {
    setTimeout(focus, 0);
    return undefined;
  }
  const subscription = vscode.window.onDidChangeActiveTerminal((active) => {
    if (active !== terminal) {
      return;
    }
    subscription.dispose();
    setTimeout(focus, 0);
  });
  return subscription;
}

function uriForPath(cwd: vscode.Uri, absolutePath: string): vscode.Uri {
  if (cwd.scheme === 'file') {
    return vscode.Uri.file(absolutePath);
  }
  const normalized = absolutePath.replace(/\\/g, '/');
  const path = normalized.startsWith('/') ? normalized : `/${normalized}`;
  return cwd.with({ path });
}
