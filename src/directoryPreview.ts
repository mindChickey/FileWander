import * as vscode from 'vscode';
import { watchImmediateChildren } from './directoryWatch';
import { entriesFromRaw, formatListing } from './listing';
import { messages } from './messages';
import { isImmediateChild, trimSlash } from './paths';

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
  lastToken: number;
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
    const key = previewKey(uri);
    const watch = this.watches.get(key);
    const token = watch ? ++watch.refreshToken : 0;
    const text = await this.readListing(uri);
    if (!watch || this.watches.get(key) !== watch || token !== watch.refreshToken) {
      if (watch && watch.lastToken > token && watch.lastText !== undefined) {
        return watch.lastText;
      }
      return text;
    }
    this.rememberText(watch, token, text);
    return text;
  }

  private async readListing(uri: vscode.Uri): Promise<string> {
    const { dir, showHidden } = directoryFromPreview(uri);
    try {
      const raw = await vscode.workspace.fs.readDirectory(dir);
      return formatListing(entriesFromRaw(raw, { showHidden, includeParent: false }));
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
    this.watches.set(previewKey(uri), {
      uri,
      dir: base,
      watcher: watchImmediateChildren(base, (changed) => {
        this.noteChange(uri, changed);
      }),
      timer: undefined,
      refreshToken: 0,
      lastText: undefined,
      lastToken: 0,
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
    this.rememberText(watch, token, text);
    this.changes.fire(watch.uri);
  }

  private rememberText(watch: PreviewWatch, token: number, text: string): void {
    watch.lastText = text;
    watch.lastToken = token;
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
