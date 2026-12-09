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
import { getWebviewHtml } from './webview';

interface QueryMatch {
  index: number;
  positions: number[];
}

interface ViewState {
  type: 'state';
  cwd: string;
  entries: Listed[];
  index: number;
  showHidden: boolean;
  canGoRoot: boolean;
  query: string;
  matches: QueryMatch[] | null;
  error?: string;
}

interface InboundMessage {
  type: string;
  delta?: number;
  index?: number;
  text?: string;
  seq?: number;
  fromQuery?: boolean;
}

const PreviewDelayMs = 80;
const RefreshDelayMs = 120;

export class RangerProvider implements vscode.WebviewViewProvider {
  public static readonly viewType = 'filewander.ranger';

  constructor(private readonly listings: DirectoryListingProvider) {}

  private view: vscode.WebviewView | undefined;
  private ready = false;
  private initialFocusClaimed = false;
  private keepSidebarFocus = false;
  private sidebarFocused = false;
  private revealQueued = false;
  private loadToken = 0;
  private previewToken = 0;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private previewQueue: Promise<void> = Promise.resolve();
  private scheduledPreview: string | undefined;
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
    webviewView.webview.html = getWebviewHtml(nonce(), this.openingPath());

    this.subscriptions.push(
      webviewView.webview.onDidReceiveMessage((message: InboundMessage) => {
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

  private noteSidebarFocus(type: string): void {
    if (type === 'blur') {
      this.sidebarFocused = false;
      return;
    }
    if (
      type === 'focus' ||
      type === 'move' ||
      type === 'home' ||
      type === 'end' ||
      type === 'parent' ||
      type === 'select' ||
      type === 'activate' ||
      type === 'toggleHidden' ||
      type === 'workspaceRoot' ||
      type === 'follow' ||
      type === 'create' ||
      type === 'terminal' ||
      type === 'query'
    ) {
      this.sidebarFocused = true;
    }
  }

  private async onMessage(message: InboundMessage): Promise<void> {
    this.noteSidebarFocus(message.type);
    switch (message.type) {
      case 'focus':
      case 'blur':
        break;
      case 'ready':
        this.ready = true;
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
        await this.goParent();
        break;
      case 'workspaceRoot':
        await this.goWorkspaceRoot();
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

  private workspaceRoot(): vscode.Uri | undefined {
    return (
      vscode.workspace.getWorkspaceFolder(this.cwd)?.uri ?? vscode.workspace.workspaceFolders?.[0]?.uri
    );
  }

  private async createEntry(): Promise<void> {
    const value = await vscode.window.showInputBox({
      title: '新建',
      prompt: '在当前目录新建。名称以 / 结尾时创建目录。',
      placeHolder: '文件名 或 目录名/',
      validateInput: (text) => {
        const trimmed = text.trim();
        if (!trimmed) {
          return undefined;
        }
        return parseNewName(trimmed) ? undefined : '名称无效';
      },
    });
    if (value === undefined) {
      return;
    }
    const parsed = parseNewName(value);
    if (!parsed) {
      return;
    }
    const target = vscode.Uri.joinPath(this.cwd, parsed.name);
    try {
      await vscode.workspace.fs.stat(target);
      void vscode.window.showErrorMessage(`${parsed.name} 已存在`);
      return;
    } catch (error) {
      if (!isNotFound(error)) {
        void vscode.window.showErrorMessage(`无法创建 ${parsed.name}`);
        return;
      }
    }
    try {
      if (parsed.directory) {
        await vscode.workspace.fs.createDirectory(target);
      } else {
        await vscode.workspace.fs.writeFile(target, new Uint8Array());
      }
    } catch {
      void vscode.window.showErrorMessage(`无法创建 ${parsed.name}`);
      return;
    }
    const opened = await this.load(this.cwd, parsed.name, {
      revealHidden: parsed.name.startsWith('.'),
      preview: parsed.directory,
    });
    if (!parsed.directory && opened) {
      const entry = this.entries[this.index];
      if (entry?.name === parsed.name && isFileKind(entry.kind)) {
        await this.openFile(entry);
      }
    }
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

  private async goWorkspaceRoot(): Promise<void> {
    const root = this.workspaceRoot();
    if (!root || sameDirectory(this.cwd, root)) {
      return;
    }
    await this.load(root, this.memory.get(root.toString()), { revealHidden: true, preview: true });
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
        error = '无法读取此目录';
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
    this.scheduledPreview = uri.toString();
    this.keepSidebarFocus = true;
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
    this.keepSidebarFocus = false;
    this.scheduledPreview = undefined;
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

  private async openEditor(
    uri: vscode.Uri,
    group: vscode.TabGroup | undefined,
    options: { pinned: boolean; transient?: boolean; inactive?: boolean },
  ): Promise<boolean> {
    this.suppressFollowUri = uri.toString();
    try {
      await vscode.commands.executeCommand('_workbench.open', uri, [
        this.workbenchColumn(group),
        {
          pinned: options.pinned,
          preserveFocus: true,
          ...(options.inactive ? { inactive: true } : {}),
          ...(options.transient ? { transient: true } : {}),
        },
      ]);
      return true;
    } catch {
      if (this.suppressFollowUri === uri.toString()) {
        this.suppressFollowUri = undefined;
      }
      return false;
    }
  }

  private fixedTabUris(): vscode.Uri[] {
    const uris: vscode.Uri[] = [];
    const seen = new Set<string>();
    for (const group of vscode.window.tabGroups.all) {
      for (const tab of group.tabs) {
        if (!this.isFixedTab(tab)) {
          continue;
        }
        const resource = this.tabResource(tab);
        if (!resource) {
          continue;
        }
        const key = this.resourceKey(resource);
        if (seen.has(key)) {
          continue;
        }
        seen.add(key);
        uris.push(resource);
      }
    }
    return uris;
  }

  private async restoreFixedTabs(uris: readonly vscode.Uri[]): Promise<void> {
    for (const uri of uris) {
      const tab = this.findFixedTab(uri);
      if (tab && !tab.isPreview) {
        continue;
      }
      await this.openEditor(uri, tab ? this.groupOf(tab) : undefined, { pinned: true, inactive: true });
    }
  }

  private previewShows(uri: vscode.Uri): boolean {
    const preview = this.findPreviewTab();
    return Boolean(preview && this.sameResource(this.tabResource(preview), uri) && this.isShowing(preview));
  }

  private async showPreview(uri: vscode.Uri): Promise<boolean> {
    const fixed = this.fixedTabUris();
    const fixedTab = this.findFixedTab(uri);
    if (fixedTab) {
      if (!this.isShowing(fixedTab) && !(await this.openEditor(uri, this.groupOf(fixedTab), { pinned: true }))) {
        return false;
      }
      await this.restoreFixedTabs(fixed);
      this.suppressFollowUri = uri.toString();
      return true;
    }
    const openPreview = () => this.openEditor(uri, this.groupOf(this.findPreviewTab()), { pinned: false, transient: true });
    if (!(await openPreview())) {
      return false;
    }
    await this.restoreFixedTabs(fixed);
    if (!this.previewShows(uri)) {
      if (!(await openPreview())) {
        return false;
      }
      await this.restoreFixedTabs(fixed);
    }
    this.suppressFollowUri = uri.toString();
    return true;
  }

  private async reopenScheduledPreview(): Promise<void> {
    const wanted = this.scheduledPreview;
    if (!wanted) {
      return;
    }
    await this.showPreview(vscode.Uri.parse(wanted));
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

  private async previewFile(uri: vscode.Uri, token: number): Promise<void> {
    if (token !== this.previewToken || !this.keepSidebarFocus) {
      return;
    }
    if (!(await this.showPreview(uri))) {
      return;
    }
    if (token !== this.previewToken || !this.keepSidebarFocus) {
      await this.reopenScheduledPreview();
      return;
    }
    if (!this.sidebarFocused) {
      await this.focusSidebar();
    }
  }

  private sameResource(resource: vscode.Uri | undefined, uri: vscode.Uri): boolean {
    return Boolean(resource && this.resourceKey(resource) === this.resourceKey(uri));
  }

  private resourceKey(uri: vscode.Uri): string {
    return `${uri.scheme}\0${uri.authority}\0${uri.path}`;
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
      void vscode.window.showErrorMessage(`无法打开 ${entry.name}`);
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
    const root = this.workspaceRoot();
    const state: ViewState = {
      type: 'state',
      cwd: displayPath(this.cwd),
      entries: this.entries,
      index: this.index,
      showHidden: this.showHidden,
      canGoRoot: Boolean(root && !sameDirectory(this.cwd, root)),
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

function parseNewName(text: string): { name: string; directory: boolean } | undefined {
  const trimmed = text.trim();
  const directory = trimmed.endsWith('/');
  const name = directory ? trimmed.replace(/\/+$/, '') : trimmed;
  if (!name || name === '.' || name === '..' || name.includes('/') || name.includes('\\')) {
    return undefined;
  }
  return { name, directory };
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
