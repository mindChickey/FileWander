import * as os from 'os';
import * as vscode from 'vscode';
import { Listed, baseName, parentPath } from './listing';

export function sameDirectory(a: vscode.Uri, b: vscode.Uri): boolean {
  return a.scheme === b.scheme && a.authority === b.authority && trimSlash(a.path) === trimSlash(b.path);
}

export function directoryKey(uri: vscode.Uri): string {
  return `${uri.scheme}\0${uri.authority}\0${trimSlash(uri.path)}`;
}

export function isImmediateChild(dir: vscode.Uri, target: vscode.Uri): boolean {
  if (target.scheme !== dir.scheme || target.authority !== dir.authority) {
    return false;
  }
  const parent = parentPath(target.path);
  return parent !== undefined && trimSlash(parent) === trimSlash(dir.path);
}

export function sameListing(a: Listed[], b: Listed[]): boolean {
  if (a.length !== b.length) {
    return false;
  }
  for (let i = 0; i < a.length; i++) {
    if (a[i].name !== b[i].name || a[i].kind !== b[i].kind) {
      return false;
    }
  }
  return true;
}

export function expandHome(text: string): string {
  if (text === '~') {
    return os.homedir();
  }
  if (text.startsWith('~/') || text.startsWith('~\\')) {
    return os.homedir() + text.slice(1);
  }
  return text;
}

export function isAbsolutePath(text: string): boolean {
  return text.startsWith('/') || text.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(text);
}

export function withoutTrailingSlash(uri: vscode.Uri): vscode.Uri {
  const path = trimSlash(uri.path);
  return path === uri.path ? uri : uri.with({ path });
}

export function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

export function isLocatable(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' || uri.scheme === 'vscode-remote' || uri.scheme === 'vscode-vfs';
}

export function activeFileLocation(): { dir: vscode.Uri; name: string } | undefined {
  const uri = vscode.window.activeTextEditor?.document.uri;
  if (!uri || !isLocatable(uri)) {
    return undefined;
  }
  const dirPath = parentPath(uri.path);
  if (!dirPath) {
    return undefined;
  }
  return { dir: uri.with({ path: dirPath }), name: baseName(uri.path) };
}

export function defaultDirectory(): vscode.Uri {
  return vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
}

export function displayPath(uri: vscode.Uri): string {
  const folder = vscode.workspace.getWorkspaceFolder(uri);
  if (folder) {
    const root = folder.uri.path.replace(/\/+$/, '');
    const full = uri.path.replace(/\/+$/, '');
    if (full === root) {
      return folder.name;
    }
    if (full.startsWith(root + '/')) {
      return full.slice(root.length + 1);
    }
  }
  return uri.scheme === 'file' ? uri.fsPath : uri.path;
}

export function parseNewName(text: string): { segments: string[]; directory: boolean } | undefined {
  const trimmed = text.trim().replace(/\\/g, '/');
  if (!trimmed || isAbsolutePath(trimmed)) {
    return undefined;
  }
  const directory = trimmed.endsWith('/');
  const body = directory ? trimmed.replace(/\/+$/, '') : trimmed;
  if (!body) {
    return undefined;
  }
  const segments = body.split('/');
  if (segments.some((part) => !part || part === '.' || part === '..')) {
    return undefined;
  }
  return { segments, directory };
}

export function isNotFound(error: unknown): boolean {
  return error instanceof vscode.FileSystemError && error.code === 'FileNotFound';
}
