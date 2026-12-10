import * as os from 'os';
import * as vscode from 'vscode';
import { DirectoryListingProvider, directoryPreviewUri } from './directoryPreview';
import { fuzzyMatch } from './fuzzy';
import {
  Listed,
  baseName,
  buildEntries,
  followEntryName,
  indexForName,
  isDirKind,
  isFileKind,
  isFsRoot,
  isPreviewDir,
  parentPath,
} from './listing';
import { readKeyMap } from './keys';
import { messages } from './messages';
import type { PageToHost, QueryMatch, ViewState } from './protocol';
import { getWebviewHtml } from './page/html';

const PreviewDelayMs = 80;
const RefreshDelayMs = 120;

export class RangerProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'filewander.ranger';

  constructor(private readonly listings: DirectoryListingProvider) {}

  private view: vscode.WebviewView | undefined;
  private ready = false;
  private initialFocusClaimed = false;
  private revealQueued = false;
  private loadToken = 0;
  private previewToken = 0;
  private previewHoldToken: number | undefined;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private previewQueue: Promise<void> = Promise.resolve();
  private pendingState: ViewState | undefined;
  private cwd: vscode.Uri = vscode.Uri.file(os.homedir());
  private entries: Listed[] = [];
  private index = 0;
  private showHidden = false;
  private error: string | undefined;
  private readonly memory = new Map<string, string>();
  private readonly subscriptions: vscode.Disposable[] = [];
  private suppressFollowUri: string | undefined;
  private watcher: vscode.Disposable | undefined;
  private watchedKey: string | undefined;
  private watchedUri: vscode.Uri | undefined;
  private refreshTimer: ReturnType<typeof setTimeout> | undefined;
  private loadingDepth = 0;
  private fsDirty = false;
  private disposed = false;
  private prefetched: { key: string; showHidden: boolean; read: Promise<[string, vscode.FileType][]> } | undefined;
  private query = '';
  private querySeq = 0;
  private queryMiss = false;
  private matches: QueryMatch[] | null = null;

  prefetch(): void {
    const located = this.activeFileLocation();
    const uri = located?.dir ?? this.defaultDirectory();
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
    webviewView.webview.html = getWebviewHtml(nonce(), this.openingPath(), readKeyMap());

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
          this.disposeWatcher();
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
    this.disposeSubscriptions();
  }

  private disposeSubscriptions(): void {
    this.disposeWatcher();
    for (const subscription of this.subscriptions) {
      subscription.dispose();
    }
    this.subscriptions.length = 0;
  }

  private disposeWatcher(): void {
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
    const located = this.activeFileLocation();
    if (located) {
      if (sameDirectory(this.cwd, located.dir) && this.entries[this.index]?.name === located.name) {
        return;
      }
      this.cancelPreview();
      await this.load(located.dir, located.name, { revealHidden: true });
      return;
    }
    if (options?.fallback === false) {
      return;
    }
    this.cancelPreview();
    await this.load(this.defaultDirectory());
  }

  private activeFileLocation(): { dir: vscode.Uri; name: string } | undefined {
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

  private async onActiveEditorChanged(editor: vscode.TextEditor | undefined): Promise<void> {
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
      this.cancelPreview();
      await this.load(this.cwd, name, { revealHidden: true, selectOnlyIfPresent: true });
      return;
    }
    const index = this.entries.findIndex((entry) => entry.name === name);
    if (index < 0) {
      return;
    }
    this.loadToken++;
    this.cancelPreview();
    this.setIndex(index, false);
  }

  private defaultDirectory(): vscode.Uri {
    return vscode.workspace.workspaceFolders?.[0]?.uri ?? vscode.Uri.file(os.homedir());
  }

  private openingPath(): string {
    const located = this.activeFileLocation();
    return displayPath(located?.dir ?? this.defaultDirectory());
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
      case 'blur':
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
    const ranked: { index: number; positions: number[]; score: number }[] = [];
    for (let index = 0; index < this.entries.length; index++) {
      const hit = fuzzyMatch(text, this.entries[index].name);
      if (!hit) {
        continue;
      }
      ranked.push({ index, positions: hit.positions, score: hit.score });
    }
    ranked.sort((a, b) => b.score - a.score || a.index - b.index);
    return ranked.map(({ index, positions }) => ({ index, positions }));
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
      await this.focusList();
      return;
    }
    const parsed = parseNewName(value);
    if (!parsed) {
      await this.focusList();
      return;
    }
    const { segments, directory } = parsed;
    const leaf = segments[segments.length - 1];
    const relative = segments.join('/');
    let parent = this.cwd;
    for (const part of segments.slice(0, -1)) {
      parent = vscode.Uri.joinPath(parent, part);
    }
    const target = vscode.Uri.joinPath(parent, leaf);
    try {
      await vscode.workspace.fs.stat(target);
      void vscode.window.showErrorMessage(messages.alreadyExists(relative));
      await this.focusList();
      return;
    } catch (error) {
      if (!isNotFound(error)) {
        void vscode.window.showErrorMessage(messages.cannotCreate(relative));
        await this.focusList();
        return;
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
      await this.focusList();
      return;
    }
    const opened = await this.load(parent, leaf, {
      revealHidden: leaf.startsWith('.'),
      preview: directory,
    });
    if (!directory && opened) {
      const entry = this.entries[this.index];
      if (entry?.name === leaf && isFileKind(entry.kind)) {
        await this.openFile(entry);
        return;
      }
    }
    await this.focusList();
  }

  private openTerminal(): void {
    this.cancelPreview();
    const terminal = vscode.window.createTerminal({
      cwd: this.cwd,
      location: vscode.TerminalLocation.Editor,
    });
    terminal.show(false);
    this.focusTerminal(terminal);
  }

  private focusTerminal(terminal: vscode.Terminal): void {
    const focus = () => {
      void vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup').then(() => {
        return vscode.commands.executeCommand('workbench.action.terminal.focus');
      });
    };
    if (vscode.window.activeTerminal === terminal) {
      setTimeout(focus, 0);
      return;
    }
    const subscription = vscode.window.onDidChangeActiveTerminal((active) => {
      if (active !== terminal) {
        return;
      }
      subscription.dispose();
      setTimeout(focus, 0);
    });
    this.subscriptions.push(subscription);
  }

  private async goToPath(): Promise<void> {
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
      await this.focusList();
      return;
    }
    const expanded = expandHome(value.trim());
    if (!expanded || !isAbsolutePath(expanded)) {
      void vscode.window.showErrorMessage(messages.pathNotAbsolute);
      await this.focusList();
      return;
    }
    const uri = this.uriForPath(expanded);
    let stat: vscode.FileStat;
    try {
      stat = await vscode.workspace.fs.stat(uri);
    } catch {
      void vscode.window.showErrorMessage(messages.pathNotFound(expanded));
      await this.focusList();
      return;
    }
    if ((stat.type & vscode.FileType.Directory) !== 0) {
      const directory = withoutTrailingSlash(uri);
      await this.load(directory, this.memory.get(directory.toString()), { revealHidden: true, preview: true });
      await this.focusList();
      return;
    }
    if ((stat.type & vscode.FileType.File) !== 0) {
      const parent = parentPath(uri.path);
      const name = baseName(uri.path);
      if (!parent || !name) {
        void vscode.window.showErrorMessage(messages.pathNotFound(expanded));
        await this.focusList();
        return;
      }
      await this.load(uri.with({ path: parent }), name, { revealHidden: true, preview: true });
      await this.focusList();
      return;
    }
    void vscode.window.showErrorMessage(messages.pathNotFound(expanded));
    await this.focusList();
  }

  private uriForPath(absolutePath: string): vscode.Uri {
    if (this.cwd.scheme === 'file') {
      return vscode.Uri.file(absolutePath);
    }
    const normalized = absolutePath.replace(/\\/g, '/');
    const path = normalized.startsWith('/') ? normalized : `/${normalized}`;
    return this.cwd.with({ path });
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
    await this.openFile(entry);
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

  private watchCwd(uri: vscode.Uri): void {
    if (this.disposed || !this.view) {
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
    const listen = (changed: vscode.Uri) => {
      this.noteListingEvent(changed);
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
    this.watcher = vscode.Disposable.from(...disposables);
  }

  private noteListingEvent(target: vscode.Uri): void {
    if (!this.watchedUri || !isImmediateChild(this.watchedUri, target)) {
      return;
    }
    if (this.loadingDepth > 0) {
      this.fsDirty = true;
      return;
    }
    this.scheduleRefresh();
  }

  private scheduleRefresh(): void {
    if (this.disposed || !this.view) {
      return;
    }
    if (this.refreshTimer) {
      clearTimeout(this.refreshTimer);
    }
    this.refreshTimer = setTimeout(() => {
      this.refreshTimer = undefined;
      void this.refreshFromWatcher();
    }, RefreshDelayMs);
  }

  private async refreshFromWatcher(): Promise<void> {
    if (this.disposed || !this.view || !this.watcher) {
      return;
    }
    if (this.loadingDepth > 0) {
      this.fsDirty = true;
      return;
    }
    const selectName = this.entries[this.index]?.name;
    await this.load(this.cwd, selectName, { quiet: true });
  }

  private async load(
    uri: vscode.Uri,
    selectName?: string,
    options?: { revealHidden?: boolean; preview?: boolean; selectOnlyIfPresent?: boolean; quiet?: boolean },
  ): Promise<boolean> {
    const quiet = options?.quiet === true;
    if (!quiet && !options?.selectOnlyIfPresent) {
      this.cancelPreview();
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
        listed = buildEntries(
          raw.map(([name, type]) => ({ name, type })),
          { showHidden, includeParent: !isFsRoot(uri.path) },
        );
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
        this.cancelPreview();
      }
      this.showHidden = showHidden;
      this.cwd = uri;
      this.entries = listed;
      this.error = error;
      this.index = nextIndex;
      this.remember();
      this.applyQueryToListing();
      this.postState();
      this.watchCwd(uri);
      if (options?.preview) {
        this.schedulePreview();
      }
      return true;
    } finally {
      this.loadingDepth--;
      if (this.loadingDepth === 0 && this.fsDirty && !this.disposed) {
        this.fsDirty = false;
        this.scheduleRefresh();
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
    this.cancelPreview();
    const entry = this.entries[this.index];
    const uri = entry ? this.previewUri(entry) : undefined;
    if (!uri) {
      return;
    }
    const token = this.previewToken;
    this.setPreviewHold(token);
    this.previewTimer = setTimeout(() => {
      this.previewQueue = this.previewQueue.then(() => this.previewFile(uri, token)).catch(() => undefined);
    }, PreviewDelayMs);
  }

  private cancelPreview(): void {
    if (this.previewTimer) {
      clearTimeout(this.previewTimer);
      this.previewTimer = undefined;
    }
    this.previewToken++;
    this.releasePreviewHold();
  }

  private tabResource(tab: vscode.Tab): vscode.Uri | undefined {
    const input = tab.input;
    if (
      input instanceof vscode.TabInputText ||
      input instanceof vscode.TabInputCustom ||
      input instanceof vscode.TabInputNotebook
    ) {
      return input.uri;
    }
    return undefined;
  }

  private sameResource(resource: vscode.Uri | undefined, uri: vscode.Uri): boolean {
    return Boolean(resource && this.resourceKey(resource) === this.resourceKey(uri));
  }

  private resourceKey(uri: vscode.Uri): string {
    return `${uri.scheme}\0${uri.authority}\0${uri.path}`;
  }

  private findTab(uri: vscode.Uri): vscode.Tab | undefined {
    let preview: vscode.Tab | undefined;
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (!this.sameResource(this.tabResource(tab), uri)) {
          continue;
        }
        if (this.isFixedTab(tab)) {
          return tab;
        }
        preview ??= tab;
      }
    }
    return preview;
  }

  private findFixedTab(uri: vscode.Uri): vscode.Tab | undefined {
    const tab = this.findTab(uri);
    return tab && this.isFixedTab(tab) ? tab : undefined;
  }

  // A kept-open tab stays fixed. The pin icon counts too, even if the tab is still italic.
  private isFixedTab(tab: vscode.Tab): boolean {
    return !tab.isPreview || tab.isPinned;
  }

  private findPreviewTab(): vscode.Tab | undefined {
    const active = vscode.window.tabGroups.activeTabGroup.tabs.find((tab) => tab.isPreview);
    if (active) {
      return active;
    }
    for (const group of vscode.window.tabGroups.all) {
      const found = group.tabs.find((tab) => tab.isPreview);
      if (found) {
        return found;
      }
    }
    return undefined;
  }

  private groupOf(tab: vscode.Tab | undefined): vscode.TabGroup | undefined {
    if (!tab) {
      return undefined;
    }
    return vscode.window.tabGroups.all.find((group) => group.tabs.includes(tab));
  }

  private isShowing(tab: vscode.Tab): boolean {
    return Boolean(this.groupOf(tab)?.isActive && tab.isActive);
  }

  // `_workbench.open` counts columns from 0. `TabGroup.viewColumn` is a `ViewColumn`, which starts at 1.
  private workbenchColumn(group: vscode.TabGroup | undefined): number {
    if (!group || group.isActive) {
      return vscode.ViewColumn.Active;
    }
    const column = group.viewColumn;
    if (column >= vscode.ViewColumn.One) {
      return column - 1;
    }
    return vscode.ViewColumn.Active;
  }

  private viewColumn(group: vscode.TabGroup | undefined): vscode.ViewColumn {
    if (!group || group.isActive) {
      return vscode.ViewColumn.Active;
    }
    return group.viewColumn;
  }

  private previewEnabled(): boolean {
    return vscode.workspace.getConfiguration('workbench.editor').get<boolean>('enablePreview') !== false;
  }

  private async showDocument(
    uri: vscode.Uri,
    group: vscode.TabGroup | undefined,
    preview: boolean,
  ): Promise<boolean> {
    this.suppressFollowUri = uri.toString();
    try {
      await vscode.window.showTextDocument(uri, {
        preview,
        preserveFocus: true,
        viewColumn: this.viewColumn(group),
      });
      return true;
    } catch {
      if (this.suppressFollowUri === uri.toString()) {
        this.suppressFollowUri = undefined;
      }
      return false;
    }
  }

  // Public `preview: true` is ignored when the user has disabled preview editors.
  private async openTransient(uri: vscode.Uri, group: vscode.TabGroup | undefined): Promise<boolean> {
    this.suppressFollowUri = uri.toString();
    try {
      await vscode.commands.executeCommand('_workbench.open', uri, [
        this.workbenchColumn(group),
        { pinned: false, preserveFocus: true, transient: true },
      ]);
      return true;
    } catch {
      if (this.suppressFollowUri === uri.toString()) {
        this.suppressFollowUri = undefined;
      }
      return false;
    }
  }

  private async showPreview(uri: vscode.Uri): Promise<boolean> {
    const fixedTab = this.findFixedTab(uri);
    if (fixedTab) {
      return this.isShowing(fixedTab) || this.showDocument(uri, this.groupOf(fixedTab), false);
    }
    const group = this.groupOf(this.findPreviewTab());
    if (this.previewEnabled()) {
      return this.showDocument(uri, group, true);
    }
    return this.openTransient(uri, group);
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
    const claim = () => {
      if (this.view !== view || !view.visible) {
        return;
      }
      void view.webview.postMessage({ type: 'claimFocus' });
    };
    claim();
    setTimeout(claim, 50);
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
    const claim = () => {
      if (this.view !== view || !view.visible) {
        return;
      }
      void view.webview.postMessage({ type: 'claimFocus' });
    };
    claim();
    setTimeout(claim, 50);
  }

  private postPreviewHold(hold: boolean): void {
    if (this.ready && this.view) {
      void this.view.webview.postMessage({ type: 'previewHold', hold });
    }
  }

  private setPreviewHold(token: number): void {
    this.previewHoldToken = token;
    this.postPreviewHold(true);
  }

  private releasePreviewHold(token?: number): void {
    if (this.previewHoldToken === undefined) {
      return;
    }
    if (token !== undefined && this.previewHoldToken !== token) {
      return;
    }
    this.previewHoldToken = undefined;
    this.postPreviewHold(false);
  }

  private async previewFile(uri: vscode.Uri, token: number): Promise<void> {
    if (token !== this.previewToken) {
      return;
    }
    this.setPreviewHold(token);
    try {
      if (token !== this.previewToken) {
        return;
      }
      await this.showPreview(uri);
    } finally {
      this.releasePreviewHold(token);
    }
  }

  private async openFile(entry: Listed): Promise<void> {
    this.cancelPreview();
    const uri = vscode.Uri.joinPath(this.cwd, entry.name);
    this.suppressFollowUri = uri.toString();
    try {
      await vscode.window.showTextDocument(uri, {
        preview: false,
        preserveFocus: false,
      });
      await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    } catch {
      if (this.suppressFollowUri === uri.toString()) {
        this.suppressFollowUri = undefined;
      }
      void vscode.window.showErrorMessage(messages.cannotOpen(entry.name));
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

function sameDirectory(a: vscode.Uri, b: vscode.Uri): boolean {
  return a.scheme === b.scheme && a.authority === b.authority && trimSlash(a.path) === trimSlash(b.path);
}

function directoryKey(uri: vscode.Uri): string {
  return `${uri.scheme}\0${uri.authority}\0${trimSlash(uri.path)}`;
}

function isImmediateChild(dir: vscode.Uri, target: vscode.Uri): boolean {
  if (target.scheme !== dir.scheme || target.authority !== dir.authority) {
    return false;
  }
  const parent = parentPath(target.path);
  return parent !== undefined && trimSlash(parent) === trimSlash(dir.path);
}

function sameListing(a: Listed[], b: Listed[]): boolean {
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

function expandHome(text: string): string {
  if (text === '~') {
    return os.homedir();
  }
  if (text.startsWith('~/') || text.startsWith('~\\')) {
    return os.homedir() + text.slice(1);
  }
  return text;
}

function isAbsolutePath(text: string): boolean {
  return text.startsWith('/') || text.startsWith('\\') || /^[a-zA-Z]:[\\/]/.test(text);
}

function withoutTrailingSlash(uri: vscode.Uri): vscode.Uri {
  const path = trimSlash(uri.path);
  return path === uri.path ? uri : uri.with({ path });
}

function trimSlash(path: string): string {
  return path.length > 1 ? path.replace(/\/+$/, '') : path;
}

function isLocatable(uri: vscode.Uri): boolean {
  return uri.scheme === 'file' || uri.scheme === 'vscode-remote' || uri.scheme === 'vscode-vfs';
}

function displayPath(uri: vscode.Uri): string {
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

function parseNewName(text: string): { segments: string[]; directory: boolean } | undefined {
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

function isNotFound(error: unknown): boolean {
  return error instanceof vscode.FileSystemError && error.code === 'FileNotFound';
}

function nonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let value = '';
  for (let i = 0; i < 32; i++) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}
