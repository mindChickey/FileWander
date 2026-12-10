import * as vscode from 'vscode';
import { buildEntries, formatListing, parentPath } from './listing';
import { messages } from './messages';

export const directoryPreviewScheme = 'filewander';

const RefreshDelayMs = 120;

export function directoryPreviewUri(dir: vscode.Uri, showHidden: boolean): vscode.Uri {
  const params = new URLSearchParams({ scheme: dir.scheme });
  if (showHidden) {
    params.set('hidden', '1');
  }
  return vscode.Uri.from({
    scheme: directoryPreviewScheme,
    authority: dir.authority,
    path: dir.path,
    query: params.toString(),
  });
}

function directoryFromPreview(uri: vscode.Uri): { dir: vscode.Uri; showHidden: boolean } {
  const params = new URLSearchParams(uri.query);
  return {
    dir: vscode.Uri.from({
      scheme: params.get('scheme') || 'file',
      authority: uri.authority,
      path: uri.path,
    }),
    showHidden: params.get('hidden') === '1',
  };
}

interface PreviewWatch {
  uri: vscode.Uri;
  dir: vscode.Uri;
  watcher: vscode.Disposable;
  timer: ReturnType<typeof setTimeout> | undefined;
  refreshToken: number;
  lastText: string | undefined;
}

export class DirectoryListingProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changes.event;
  private readonly watches = new Map<string, PreviewWatch>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private disposed = false;

  constructor() {
    this.subscriptions.push(
      vscode.workspace.onDidCloseTextDocument((document) => {
        this.onDocumentClosed(document);
      }),
    );
  }

  dispose(): void {
    this.disposed = true;
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.subscriptions.length = 0;
    for (const key of [...this.watches.keys()]) {
      this.disposeWatch(key);
    }
    this.changes.dispose();
  }

  invalidate(uri: vscode.Uri): void {
    this.changes.fire(uri);
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    this.ensureWatch(uri);
    const text = await this.readListing(uri);
    const watch = this.watches.get(previewKey(uri));
    if (watch) {
      watch.lastText = text;
    }
    return text;
  }

  private async readListing(uri: vscode.Uri): Promise<string> {
    const { dir, showHidden } = directoryFromPreview(uri);
    try {
      const raw = await vscode.workspace.fs.readDirectory(dir);
      const entries = buildEntries(
        raw.map(([name, type]) => ({ name, type })),
        { showHidden, includeParent: false },
      );
      return formatListing(entries);
    } catch {
      return messages.cannotReadDirectory + '\n';
    }
  }

  private ensureWatch(uri: vscode.Uri): void {
    if (this.disposed || this.watches.has(previewKey(uri))) {
      return;
    }
    const { dir } = directoryFromPreview(uri);
    const base = dir.with({ path: trimSlash(dir.path) });
    const listen = (changed: vscode.Uri) => {
      this.noteChange(uri, changed);
    };
    const disposables: vscode.Disposable[] = [];
    for (const pattern of ['*', '.*']) {
      const watcher = vscode.workspace.createFileSystemWatcher(
        new vscode.RelativePattern(base, pattern),
        false,
        true,
        false,
      );
      disposables.push(watcher, watcher.onDidCreate(listen), watcher.onDidDelete(listen));
    }
    this.watches.set(previewKey(uri), {
      uri,
      dir: base,
      watcher: vscode.Disposable.from(...disposables),
      timer: undefined,
      refreshToken: 0,
      lastText: undefined,
    });
  }

  private noteChange(uri: vscode.Uri, target: vscode.Uri): void {
    const watch = this.watches.get(previewKey(uri));
    if (!watch || !isImmediateChild(watch.dir, target)) {
      return;
    }
    this.scheduleRefresh(watch);
  }

  private scheduleRefresh(watch: PreviewWatch): void {
    if (this.disposed) {
      return;
    }
    if (watch.timer) {
      clearTimeout(watch.timer);
    }
    watch.timer = setTimeout(() => {
      watch.timer = undefined;
      void this.refresh(watch);
    }, RefreshDelayMs);
  }

  private async refresh(watch: PreviewWatch): Promise<void> {
    const key = previewKey(watch.uri);
    if (this.disposed || this.watches.get(key) !== watch) {
      return;
    }
    const token = ++watch.refreshToken;
    const text = await this.readListing(watch.uri);
    if (this.disposed || this.watches.get(key) !== watch || token !== watch.refreshToken) {
      return;
    }
    if (text === watch.lastText) {
      return;
    }
    watch.lastText = text;
    this.changes.fire(watch.uri);
  }

  private onDocumentClosed(document: vscode.TextDocument): void {
    if (document.uri.scheme !== directoryPreviewScheme) {
      return;
    }
    const key = previewKey(document.uri);
    const stillOpen = vscode.workspace.textDocuments.some(
      (open) => open !== document && open.uri.scheme === directoryPreviewScheme && previewKey(open.uri) === key,
    );
    if (!stillOpen) {
      this.disposeWatch(key);
    }
  }

  private disposeWatch(key: string): void {
    const watch = this.watches.get(key);
    if (!watch) {
      return;
    }
    this.watches.delete(key);
    watch.watcher.dispose();
    if (watch.timer) {
      clearTimeout(watch.timer);
      watch.timer = undefined;
    }
  }
}

function previewKey(uri: vscode.Uri): string {
  return uri.toString();
}

function isImmediateChild(dir: vscode.Uri, target: vscode.Uri): boolean {
  if (target.scheme !== dir.scheme || target.authority !== dir.authority) {
    return false;
  }
  const parent = parentPath(target.path);
  return parent !== undefined && trimSlash(parent) === trimSlash(dir.path);
}

function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}
