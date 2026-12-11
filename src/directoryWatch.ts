import * as vscode from 'vscode';
import { directoryKey, isImmediateChild, trimSlash } from './paths';

const RefreshDelayMs = 120;

export function watchImmediateChildren(
  base: vscode.Uri,
  onChange: (changed: vscode.Uri) => void,
): vscode.Disposable {
  const disposables: vscode.Disposable[] = [];
  for (const pattern of ['*', '.*']) {
    const watcher = vscode.workspace.createFileSystemWatcher(
      new vscode.RelativePattern(base, pattern),
      false,
      true,
      false,
    );
    disposables.push(watcher, watcher.onDidCreate(onChange), watcher.onDidDelete(onChange));
  }
  return vscode.Disposable.from(...disposables);
}

export interface ListingWatchHooks {
  isBusy(): boolean;
  isDisposed(): boolean;
  hasView(): boolean;
  onRefresh(): void;
}

export class ListingWatcher {
  constructor(private readonly hooks: ListingWatchHooks) {}

  private watcher: vscode.Disposable | undefined;
  private watchedKey: string | undefined;
  private watchedUri: vscode.Uri | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private fsDirty = false;

  watch(uri: vscode.Uri): void {
    if (this.hooks.isDisposed() || !this.hooks.hasView()) {
      return;
    }
    const key = directoryKey(uri);
    if (this.watcher && this.watchedKey === key) {
      return;
    }
    this.watcher?.dispose();
    this.watcher = undefined;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
    this.fsDirty = false;
    const base = uri.with({ path: trimSlash(uri.path) });
    this.watchedKey = key;
    this.watchedUri = base;
    this.watcher = watchImmediateChildren(base, (changed) => {
      this.noteListingEvent(changed);
    });
  }

  dispose(): void {
    this.watcher?.dispose();
    this.watcher = undefined;
    this.watchedKey = undefined;
    this.watchedUri = undefined;
    this.fsDirty = false;
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
      this.refreshTimer = undefined;
    }
  }

  flushIfDirty(): void {
    if (!this.fsDirty || this.hooks.isDisposed()) {
      return;
    }
    this.fsDirty = false;
    this.scheduleRefresh();
  }

  private noteListingEvent(target: vscode.Uri): void {
    if (!this.watchedUri || !isImmediateChild(this.watchedUri, target)) {
      return;
    }
    if (this.hooks.isBusy()) {
      this.fsDirty = true;
      return;
    }
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    if (this.hooks.isDisposed() || !this.hooks.hasView()) {
      return;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      this.refresh();
    }, RefreshDelayMs);
  }

  private refresh(): void {
    if (this.hooks.isDisposed() || !this.hooks.hasView() || !this.watcher) {
      return;
    }
    if (this.hooks.isBusy()) {
      this.fsDirty = true;
      return;
    }
    this.hooks.onRefresh();
  }
}
