import * as vscode from 'vscode';
import { baseName } from './listing';
import { messages } from './messages';

const PreviewDelayMs = 80;

export interface PreviewHooks {
  suppressFollow(uri: string | undefined): void;
  suppressedUri(): string | undefined;
  suppressNextFollow(): void;
  releaseNextFollow(): void;
  postHold(hold: boolean): void;
}

interface OwnedPreview {
  key: string;
  viewColumn: vscode.ViewColumn;
}

export class EditorPreview {
  constructor(private readonly hooks: PreviewHooks) {}

  private previewToken = 0;
  private previewHoldToken: number | undefined;
  private previewTimer: ReturnType<typeof setTimeout> | undefined;
  private previewQueue: Promise<void> = Promise.resolve();
  private ownedPreview: OwnedPreview | undefined;
  private ownedGeneration = 0;

  schedule(uri: vscode.Uri | undefined): void {
    this.cancel();
    if (!uri) {
      return;
    }
    const token = this.previewToken;
    this.setPreviewHold(token);
    this.previewTimer = setTimeout(() => {
      this.previewQueue = this.previewQueue.then(() => this.previewFile(uri, token)).catch(() => undefined);
    }, PreviewDelayMs);
  }

  cancel(): void {
    if (this.previewTimer) {
      clearTimeout(this.previewTimer);
      this.previewTimer = undefined;
    }
    this.previewToken++;
    this.releasePreviewHold();
  }

  async open(uri: vscode.Uri): Promise<void> {
    this.releaseOwnedPreview();
    this.cancel();
    const key = uri.toString();
    this.hooks.suppressFollow(key);
    try {
      await vscode.window.showTextDocument(uri, {
        preview: false,
        preserveFocus: false,
      });
      await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
    } catch {
      if (this.hooks.suppressedUri() === key) {
        this.hooks.suppressFollow(undefined);
      }
      void vscode.window.showErrorMessage(messages.cannotOpen(baseName(uri.path)));
    }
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
    const key = uri.toString();
    this.hooks.suppressFollow(key);
    try {
      await vscode.window.showTextDocument(uri, {
        preview,
        preserveFocus: true,
        viewColumn: this.viewColumn(group),
      });
      return true;
    } catch {
      if (this.hooks.suppressedUri() === key) {
        this.hooks.suppressFollow(undefined);
      }
      return false;
    }
  }

  // Public `preview: true` is ignored when the user has disabled preview editors.
  private async openTransient(uri: vscode.Uri, group: vscode.TabGroup | undefined): Promise<boolean> {
    const key = uri.toString();
    this.hooks.suppressFollow(key);
    try {
      await vscode.commands.executeCommand('_workbench.open', uri, [
        this.workbenchColumn(group),
        { pinned: false, preserveFocus: true, transient: true },
      ]);
      return true;
    } catch {
      if (this.hooks.suppressedUri() === key) {
        this.hooks.suppressFollow(undefined);
      }
      return false;
    }
  }

  private async showPreview(uri: vscode.Uri): Promise<boolean> {
    const fixedTab = this.findFixedTab(uri);
    if (fixedTab) {
      if (this.ownedPreview?.key === this.resourceKey(uri)) {
        this.releaseOwnedPreview();
      }
      return this.isShowing(fixedTab) || this.showDocument(uri, this.groupOf(fixedTab), false);
    }
    const group = this.groupOf(this.findPreviewTab());
    const opened = this.previewEnabled()
      ? await this.showDocument(uri, group, true)
      : await this.openTransient(uri, group);
    if (opened) {
      this.rememberOwned(uri, group);
    }
    return opened;
  }

  // Drop the browsing preview before an explicit edit open, so a later blur cannot close it.
  private releaseOwnedPreview(): void {
    this.ownedPreview = undefined;
    this.ownedGeneration++;
  }

  private rememberOwned(uri: vscode.Uri, preferred: vscode.TabGroup | undefined): void {
    const key = this.resourceKey(uri);
    for (const group of this.groupsPreferring(preferred)) {
      const tab = group.tabs.find(
        (item) => this.sameResource(this.tabResource(item), uri) && !this.isFixedTab(item),
      );
      if (tab) {
        this.ownedPreview = { key, viewColumn: group.viewColumn };
        return;
      }
    }
    const group = this.groupMatching(preferred) ?? vscode.window.tabGroups.activeTabGroup;
    const opened = group.tabs.find((item) => this.sameResource(this.tabResource(item), uri));
    if (opened) {
      this.ownedPreview = { key, viewColumn: group.viewColumn };
    }
  }

  private groupsPreferring(preferred: vscode.TabGroup | undefined): readonly vscode.TabGroup[] {
    const all = vscode.window.tabGroups.all;
    const first = this.groupMatching(preferred) ?? vscode.window.tabGroups.activeTabGroup;
    return [first, ...all.filter((group) => group !== first)];
  }

  private groupMatching(preferred: vscode.TabGroup | undefined): vscode.TabGroup | undefined {
    if (!preferred) {
      return undefined;
    }
    return (
      vscode.window.tabGroups.all.find((group) => group === preferred) ??
      vscode.window.tabGroups.all.find((group) => group.viewColumn === preferred.viewColumn)
    );
  }

  private findOwnedTab(owned: OwnedPreview): vscode.Tab | undefined {
    const group = vscode.window.tabGroups.all.find((item) => item.viewColumn === owned.viewColumn);
    if (!group) {
      return undefined;
    }
    return group.tabs.find((tab) => {
      const resource = this.tabResource(tab);
      return Boolean(resource && this.resourceKey(resource) === owned.key);
    });
  }

  // Close the preview this browse opened. A dirty tab, or one released for editing, stays open.
  async closeOwnedPreview(): Promise<boolean> {
    const generation = this.ownedGeneration;
    const owned = this.ownedPreview;
    if (!owned) {
      return false;
    }
    const tab = this.findOwnedTab(owned);
    if (this.ownedPreview !== owned || generation !== this.ownedGeneration) {
      return false;
    }
    if (!tab || tab.isDirty) {
      this.ownedPreview = undefined;
      return false;
    }
    const active = Boolean(tab.isActive && this.groupOf(tab)?.isActive);
    this.ownedPreview = undefined;
    if (active) {
      this.hooks.suppressNextFollow();
    }
    try {
      const closed = await vscode.window.tabGroups.close(tab, true);
      if (!closed && active) {
        this.hooks.releaseNextFollow();
      }
      return closed;
    } catch {
      if (active) {
        this.hooks.releaseNextFollow();
      }
      return false;
    }
  }

  private setPreviewHold(token: number): void {
    this.previewHoldToken = token;
    this.hooks.postHold(true);
  }

  private releasePreviewHold(token?: number): void {
    if (this.previewHoldToken === undefined) {
      return;
    }
    if (token !== undefined && this.previewHoldToken !== token) {
      return;
    }
    this.previewHoldToken = undefined;
    this.hooks.postHold(false);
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
}
