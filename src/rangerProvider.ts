import * as os from 'os';
import * as vscode from 'vscode';
import { openDirectoryTerminal, promptGoto, promptNewEntry } from './actions';
import { DirectoryListingProvider, directoryPreviewUri } from './directoryPreview';
import { ListingWatcher } from './directoryWatch';
import { EditorPreview } from './editorPreview';
import { rankNames } from './fuzzy';
import {
  Listed,
  baseName,
  entriesFromRaw,
  followEntryName,
  indexForName,
  isDirKind,
  isFileKind,
  isFsRoot,
  isPreviewDir,
  parentPath,
  sameListing,
} from './listing';
import { readKeyMap } from './keys';
import { messages } from './messages';
import {
  activeFileLocation,
  defaultDirectory,
  directoryKey,
  displayPath,
  isLocatable,
  sameDirectory,
} from './paths';
import type { PageToHost, QueryMatch, ViewState } from './protocol';
import { getWebviewHtml } from './page/html';

const BlurCloseDelayMs = 400;

export class RangerProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'filewander.ranger';

  constructor(private readonly listings: DirectoryListingProvider) {}

  private view: vscode.WebviewView | undefined;
  private ready = false;
  private initialFocusClaimed = false;
  private focusClaimTimer: ReturnType<typeof setTimeout> | undefined;
  private revealQueued = false;
  private loadToken = 0;
  private pendingState: ViewState | undefined;
  private cwd: vscode.Uri = vscode.Uri.file(os.homedir());
  private entries: Listed[] = [];
  private index = 0;
  private showHidden = false;
  private error: string | undefined;
  private readonly memory = new Map<string, string>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private suppressFollowUri: string | undefined;
  private suppressNextActive = false;
  private sidebarFocused = false;
  private previewHolding = false;
  private reopenPreviewOnFocus = false;
  private blurCloseTimer: ReturnType<typeof setTimeout> | undefined;
  private loadingDepth = 0;
  private disposed = false;
  private readonly editorPreview = new EditorPreview({
    suppressFollow: (uri) => {
      this.suppressFollowUri = uri;
    },
    suppressedUri: () => this.suppressFollowUri,
    suppressNextFollow: () => {
      this.suppressNextActive = true;
    },
    releaseNextFollow: () => {
      this.suppressNextActive = false;
    },
    postHold: (hold) => {
      this.onPreviewHold(hold);
    },
  });
  private readonly listingWatcher = new ListingWatcher({
    isBusy: () => this.loadingDepth > 0,
    isDisposed: () => this.disposed,
    hasView: () => this.view !== undefined,
    onRefresh: () => {
      const selectName = this.entries[this.index]?.name;
      void this.load(this.cwd, selectName, { quiet: true });
    },
  });
  private prefetched: { key: string; showHidden: boolean; read: Promise<[string, vscode.FileType][]> } | undefined;
  private query = '';
  private querySeq = 0;
  private queryMiss = false;
  private matches: QueryMatch[] | null = null;

  prefetch(): void {
    const located = activeFileLocation();
    const uri = located?.dir ?? defaultDirectory();
    const read = Promise.resolve(vscode.workspace.fs.readDirectory(uri));
    read.catch(() => undefined);
    this.prefetched = {
      key: directoryKey(uri),
      showHidden: Boolean(located?.name.startsWith('.')),
      read,
    };
  }

  resolveWebviewView(webviewView: vscode.WebviewView): void {
    this.view = webviewView;
    this.ready = false;
    this.initialFocusClaimed = false;
    this.disposeSubscriptions();

    webviewView.webview.options = { enableScripts: true };
    webviewView.webview.html = getWebviewHtml(this.openingPath(), readKeyMap());

    this.subscriptions.push(
      webviewView.webview.onDidReceiveMessage((message: PageToHost) => {
        void this.onMessage(message);
      }),
      webviewView.onDidChangeVisibility(() => {
        if (webviewView.visible) {
          this.queueReveal();
        }
      }),
      webviewView.onDidDispose(() => {
        if (this.view === webviewView) {
          this.view = undefined;
          this.ready = false;
          this.clearFocusClaim();
          this.listingWatcher.dispose();
        }
      }),
      vscode.window.onDidChangeActiveTextEditor((editor) => {
        void this.onActiveEditorChanged(editor);
      }),
      vscode.workspace.onDidChangeConfiguration((event) => {
        if (!event.affectsConfiguration('filewander.keys') || !this.view) {
          return;
        }
        void this.view.webview.postMessage({ type: 'keys', keys: readKeyMap() });
      }),
    );

    if (webviewView.visible) {
      this.queueReveal();
    }
  }

  dispose(): void {
    this.disposed = true;
    this.clearBlurClose();
    this.editorPreview.cancel();
    this.disposeSubscriptions();
  }

  private disposeSubscriptions(): void {
    this.clearFocusClaim();
    this.clearBlurClose();
    this.listingWatcher.dispose();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.subscriptions.length = 0;
  }

  private queueReveal(): void {
    if (this.revealQueued) {
      return;
    }
    this.revealQueued = true;
    queueMicrotask(() => {
      this.revealQueued = false;
      void this.revealActiveFile();
    });
  }

  private async revealActiveFile(options?: { fallback?: boolean }): Promise<void> {
    const located = activeFileLocation();
    if (located) {
      if (sameDirectory(this.cwd, located.dir) && this.entries[this.index]?.name === located.name) {
        return;
      }
      this.editorPreview.cancel();
      await this.load(located.dir, located.name, { revealHidden: true });
      return;
    }
    if (options?.fallback === false) {
      return;
    }
    this.editorPreview.cancel();
    await this.load(defaultDirectory());
  }

  private async onActiveEditorChanged(editor: vscode.TextEditor | undefined): Promise<void> {
    if (this.suppressNextActive) {
      this.suppressNextActive = false;
      this.suppressFollowUri = undefined;
      return;
    }
    const uri = editor?.document.uri;
    if (uri && uri.toString() === this.suppressFollowUri) {
      this.suppressFollowUri = undefined;
      return;
    }
    this.suppressFollowUri = undefined;
    if (!uri || !isLocatable(uri)) {
      return;
    }
    await this.followActiveFile(uri);
  }

  private async followActiveFile(uri: vscode.Uri): Promise<void> {
    const name =
      uri.scheme === this.cwd.scheme && uri.authority === this.cwd.authority
        ? followEntryName(this.cwd.path, uri.path)
        : '..';
    if (name === '..' && isFsRoot(this.cwd.path)) {
      return;
    }
    if (this.entries[this.index]?.name === name) {
      return;
    }
    const hidden = name !== '..' && name.startsWith('.') && !this.showHidden;
    if (hidden) {
      this.editorPreview.cancel();
      await this.load(this.cwd, name, { revealHidden: true, selectOnlyIfPresent: true });
      return;
    }
    const index = this.entries.findIndex((entry) => entry.name === name);
    if (index < 0) {
      return;
    }
    this.loadToken++;
    this.editorPreview.cancel();
    this.setIndex(index, false);
  }

  private openingPath(): string {
    return displayPath(activeFileLocation()?.dir ?? defaultDirectory());
  }

  private takePrefetch(uri: vscode.Uri, showHidden: boolean): Promise<[string, vscode.FileType][]> | undefined {
    const pending = this.prefetched;
    if (!pending) {
      return undefined;
    }
    this.prefetched = undefined;
    if (pending.key === directoryKey(uri) && pending.showHidden === showHidden) {
      return pending.read;
    }
    return undefined;
  }

  private async onMessage(message: PageToHost): Promise<void> {
    switch (message.type) {
      case 'focus':
        this.onSidebarFocus();
        break;
      case 'blur':
        this.onSidebarBlur();
        break;
      case 'ready':
        this.ready = true;
        if (this.view) {
          void this.view.webview.postMessage({ type: 'keys', keys: readKeyMap() });
        }
        if (this.pendingState && this.view) {
          void this.view.webview.postMessage(this.pendingState);
        }
        this.claimInitialFocus();
        break;
      case 'move':
        this.setIndex(this.index + (message.delta ?? 0), true);
        break;
      case 'home':
        this.setIndex(0, true);
        break;
      case 'end':
        this.setIndex(this.entries.length - 1, true);
        break;
      case 'parent':
        if (!this.atProjectRoot()) {
          await this.goParent();
        }
        break;
      case 'goto':
        await this.goToPath();
        break;
      case 'follow':
        await this.revealActiveFile({ fallback: false });
        break;
      case 'create':
        await this.createEntry();
        break;
      case 'terminal':
        this.openTerminal();
        break;
      case 'select':
        if (typeof message.index === 'number') {
          this.setIndex(message.index, true);
        }
        break;
      case 'toggleHidden':
        await this.toggleHidden();
        break;
      case 'query':
        this.onQuery(message.text ?? '', message.seq ?? 0);
        break;
      case 'activate': {
        if (typeof message.index === 'number') {
          this.setIndex(message.index, false);
        }
        if (message.fromQuery && this.query && this.queryMiss) {
          break;
        }
        const entry = this.entries[this.index];
        if (message.fromQuery) {
          this.query = '';
          this.queryMiss = false;
          this.matches = null;
          if (typeof message.seq === 'number') {
            this.querySeq = message.seq;
          }
          if (this.pendingState) {
            this.pendingState = { ...this.pendingState, query: '', matches: null };
          }
        }
        await this.activate();
        if (message.fromQuery && entry && isDirKind(entry.kind)) {
          this.postFocusQuery();
        }
        break;
      }
      default:
        break;
    }
  }

  private onQuery(text: string, seq: number): void {
    this.query = text;
    this.querySeq = seq;
    if (!text) {
      this.queryMiss = false;
      this.matches = null;
      this.postFilter();
      return;
    }
    const ranked = this.rank(text);
    this.matches = ranked;
    this.queryMiss = ranked.length === 0;
    if (ranked.length > 0) {
      this.setIndex(ranked[0].index, true);
    }
    this.postFilter();
  }

  private rank(text: string): QueryMatch[] {
    return rankNames(
      this.entries.map((entry) => entry.name),
      text,
    );
  }

  private applyQueryToListing(): void {
    if (!this.query) {
      this.queryMiss = false;
      this.matches = null;
      return;
    }
    const ranked = this.rank(this.query);
    this.matches = ranked;
    this.queryMiss = ranked.length === 0;
    if (ranked.length > 0 && !ranked.some((item) => item.index === this.index)) {
      this.index = ranked[0].index;
      this.remember();
    }
  }

  private postFilter(): void {
    if (this.pendingState) {
      this.pendingState = {
        ...this.pendingState,
        query: this.query,
        matches: this.matches,
        index: this.index,
      };
    }
    if (this.ready && this.view) {
      void this.view.webview.postMessage({
        type: 'filter',
        seq: this.querySeq,
        query: this.query,
        matches: this.matches,
        index: this.index,
      });
    }
  }

  private postFocusQuery(): void {
    if (this.ready && this.view) {
      void this.view.webview.postMessage({ type: 'focusQuery' });
    }
  }

  private setIndex(index: number, preview: boolean): void {
    if (this.entries.length === 0) {
      return;
    }
    const next = Math.max(0, Math.min(this.entries.length - 1, index));
    this.index = next;
    this.remember();
    this.postCursor();
    if (preview) {
      this.schedulePreview();
    }
  }

  private async createEntry(): Promise<void> {
    const created = await promptNewEntry(this.cwd);
    if (!created) {
      await this.focusList();
      return;
    }
    const { parent, leaf, directory } = created;
    const opened = await this.load(parent, leaf, {
      revealHidden: leaf.startsWith('.'),
      preview: directory,
    });
    if (!directory && opened) {
      const entry = this.entries[this.index];
      if (entry?.name === leaf && isFileKind(entry.kind)) {
        await this.editorPreview.open(vscode.Uri.joinPath(this.cwd, entry.name));
        return;
      }
    }
    await this.focusList();
  }

  private openTerminal(): void {
    this.editorPreview.cancel();
    const subscription = openDirectoryTerminal(this.cwd);
    if (subscription) {
      this.subscriptions.push(subscription);
    }
  }

  private async goToPath(): Promise<void> {
    const target = await promptGoto(this.cwd);
    if (!target) {
      await this.focusList();
      return;
    }
    if (target.kind === 'directory') {
      await this.load(target.uri, this.memory.get(target.uri.toString()), { revealHidden: true, preview: true });
    } else {
      await this.load(target.dir, target.name, { revealHidden: true, preview: true });
    }
    await this.focusList();
  }

  private atProjectRoot(): boolean {
    const folder = vscode.workspace.getWorkspaceFolder(this.cwd);
    return folder !== undefined && sameDirectory(this.cwd, folder.uri);
  }

  private async goParent(): Promise<void> {
    const parent = parentPath(this.cwd.path);
    if (!parent) {
      return;
    }
    const child = baseName(this.cwd.path);
    const parentUri = this.cwd.with({ path: parent });
    this.memory.set(parentUri.toString(), child);
    await this.load(parentUri, child, { revealHidden: true, preview: true });
  }

  private async activate(): Promise<void> {
    const entry = this.entries[this.index];
    if (!entry) {
      return;
    }
    if (entry.kind === 'parent') {
      await this.goParent();
      return;
    }
    if (isDirKind(entry.kind)) {
      await this.enter(entry);
      return;
    }
    await this.editorPreview.open(vscode.Uri.joinPath(this.cwd, entry.name));
  }

  private async enter(entry: Listed): Promise<void> {
    this.memory.set(this.cwd.toString(), entry.name);
    const next = vscode.Uri.joinPath(this.cwd, entry.name);
    await this.load(next, this.memory.get(next.toString()), { revealHidden: true, preview: true });
  }

  private async toggleHidden(): Promise<void> {
    this.showHidden = !this.showHidden;
    const current = this.entries[this.index];
    const selectName = current && current.kind !== 'parent' ? current.name : undefined;
    await this.load(this.cwd, selectName, { preview: true });
  }

  private async load(
    uri: vscode.Uri,
    selectName?: string,
    options?: { revealHidden?: boolean; preview?: boolean; selectOnlyIfPresent?: boolean; quiet?: boolean },
  ): Promise<boolean> {
    const quiet = options?.quiet === true;
    if (!quiet && !options?.selectOnlyIfPresent) {
      this.editorPreview.cancel();
    }
    this.loadingDepth++;
    try {
      if (this.disposed) {
        return false;
      }
      const showHidden = this.showHidden || Boolean(options?.revealHidden && selectName?.startsWith('.'));
      const token = ++this.loadToken;
      let listed: Listed[] = [];
      let error: string | undefined;
      try {
        const raw = await (this.takePrefetch(uri, showHidden) ?? vscode.workspace.fs.readDirectory(uri));
        if (this.disposed || token !== this.loadToken) {
          return false;
        }
        listed = entriesFromRaw(raw, { showHidden, includeParent: !isFsRoot(uri.path) });
      } catch {
        if (this.disposed || token !== this.loadToken) {
          return false;
        }
        error = messages.cannotReadDirectory;
        listed = isFsRoot(uri.path) ? [] : [{ name: '..', kind: 'parent' }];
      }
      if (this.disposed || token !== this.loadToken) {
        return false;
      }
      if (
        options?.selectOnlyIfPresent &&
        (!selectName || !listed.some((entry) => entry.name === selectName))
      ) {
        return false;
      }
      const applyName =
        quiet && sameDirectory(this.cwd, uri) ? (this.entries[this.index]?.name ?? selectName) : selectName;
      const nextIndex = indexForName(listed, applyName);
      const unchanged =
        sameDirectory(this.cwd, uri) &&
        this.showHidden === showHidden &&
        this.error === error &&
        this.index === nextIndex &&
        sameListing(this.entries, listed);
      if (quiet && unchanged) {
        return true;
      }
      const selectionKept = applyName !== undefined && listed[nextIndex]?.name === applyName;
      if (!quiet || !selectionKept) {
        this.editorPreview.cancel();
      }
      this.showHidden = showHidden;
      this.cwd = uri;
      this.entries = listed;
      this.error = error;
      this.index = nextIndex;
      this.remember();
      this.applyQueryToListing();
      this.postState();
      this.listingWatcher.watch(uri);
      if (options?.preview) {
        this.schedulePreview();
      }
      return true;
    } finally {
      this.loadingDepth--;
      if (this.loadingDepth === 0) {
        this.listingWatcher.flushIfDirty();
      }
    }
  }

  private remember(): void {
    const entry = this.entries[this.index];
    if (!entry || entry.kind === 'parent') {
      return;
    }
    this.memory.set(this.cwd.toString(), entry.name);
  }

  private previewUri(entry: Listed): vscode.Uri | undefined {
    const target = vscode.Uri.joinPath(this.cwd, entry.name);
    if (isFileKind(entry.kind)) {
      return target;
    }
    if (isPreviewDir(entry.kind)) {
      const uri = directoryPreviewUri(target, this.showHidden);
      this.listings.invalidate(uri);
      return uri;
    }
    return undefined;
  }

  private schedulePreview(): void {
    const entry = this.entries[this.index];
    this.editorPreview.schedule(entry ? this.previewUri(entry) : undefined);
  }

  private claimInitialFocus(): void {
    if (this.initialFocusClaimed) {
      return;
    }
    const view = this.view;
    if (!view?.visible) {
      return;
    }
    this.initialFocusClaimed = true;
    view.show(false);
    this.claimFocus(view);
  }

  private claimFocus(view: vscode.WebviewView): void {
    if (this.view !== view || !view.visible) {
      return;
    }
    const claim = () => {
      if (this.disposed || this.view !== view || !view.visible) {
        return;
      }
      void view.webview.postMessage({ type: 'claimFocus' });
    };
    claim();
    this.clearFocusClaim();
    this.focusClaimTimer = setTimeout(() => {
      this.focusClaimTimer = undefined;
      claim();
    }, 50);
  }

  private clearFocusClaim(): void {
    if (this.focusClaimTimer) {
      clearTimeout(this.focusClaimTimer);
      this.focusClaimTimer = undefined;
    }
  }

  private async focusSidebar(): Promise<void> {
    try {
      await vscode.commands.executeCommand('filewander.ranger.focus');
    } catch {
      return;
    }
  }

  private async focusList(): Promise<void> {
    const view = this.view;
    if (!view?.visible) {
      return;
    }
    await this.focusSidebar();
    this.claimFocus(view);
  }

  private onSidebarFocus(): void {
    this.sidebarFocused = true;
    this.clearBlurClose();
    if (this.disposed || !this.reopenPreviewOnFocus) {
      return;
    }
    this.reopenPreviewOnFocus = false;
    this.schedulePreview();
  }

  private onSidebarBlur(): void {
    this.sidebarFocused = false;
    if (this.previewHolding) {
      return;
    }
    this.armBlurClose();
  }

  private onPreviewHold(hold: boolean): void {
    this.previewHolding = hold;
    if (hold || this.sidebarFocused) {
      this.clearBlurClose();
    } else {
      this.armBlurClose();
    }
    this.postPreviewHold(hold);
  }

  private armBlurClose(): void {
    if (this.disposed || this.blurCloseTimer) {
      return;
    }
    this.blurCloseTimer = setTimeout(() => {
      this.blurCloseTimer = undefined;
      void this.closePreviewForBlur();
    }, BlurCloseDelayMs);
  }

  private clearBlurClose(): void {
    if (!this.blurCloseTimer) {
      return;
    }
    clearTimeout(this.blurCloseTimer);
    this.blurCloseTimer = undefined;
  }

  private async closePreviewForBlur(): Promise<void> {
    if (this.disposed || this.sidebarFocused || this.previewHolding) {
      return;
    }
    const closed = await this.editorPreview.closeOwnedPreview();
    if (closed && !this.disposed) {
      this.reopenPreviewOnFocus = true;
    }
  }

  private postPreviewHold(hold: boolean): void {
    if (this.ready && this.view) {
      void this.view.webview.postMessage({ type: 'previewHold', hold });
    }
  }

  private postCursor(): void {
    if (this.pendingState) {
      this.pendingState = { ...this.pendingState, index: this.index };
    }
    if (this.ready && this.view) {
      void this.view.webview.postMessage({ type: 'cursor', index: this.index });
    }
  }

  private postState(): void {
    const state: ViewState = {
      type: 'state',
      cwd: displayPath(this.cwd),
      entries: this.entries,
      index: this.index,
      showHidden: this.showHidden,
      query: this.query,
      matches: this.matches,
      error: this.error,
    };
    this.pendingState = state;
    if (this.ready && this.view) {
      void this.view.webview.postMessage(state);
    }
  }
}
