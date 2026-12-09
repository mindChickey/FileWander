import * as vscode from 'vscode';
import { buildEntries, formatListing } from './listing';

export const directoryPreviewScheme = 'filewander';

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

export class DirectoryListingProvider implements vscode.TextDocumentContentProvider, vscode.Disposable {
  private readonly changes = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.changes.event;

  dispose(): void {
    this.changes.dispose();
  }

  invalidate(uri: vscode.Uri): void {
    this.changes.fire(uri);
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const { dir, showHidden } = directoryFromPreview(uri);
    try {
      const raw = await vscode.workspace.fs.readDirectory(dir);
      const entries = buildEntries(
        raw.map(([name, type]) => ({ name, type })),
        { showHidden, includeParent: false },
      );
      return formatListing(entries);
    } catch {
      return '无法读取此目录\n';
    }
  }
}
