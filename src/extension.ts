import * as vscode from 'vscode';
import { DirectoryListingProvider, directoryPreviewScheme } from './directoryPreview';
import { RangerProvider } from './rangerProvider';

export function activate(context: vscode.ExtensionContext): void {
  const listings = new DirectoryListingProvider();
  const provider = new RangerProvider(listings);
  provider.prefetch();
  context.subscriptions.push(
    listings,
    vscode.workspace.registerTextDocumentContentProvider(directoryPreviewScheme, listings),
    vscode.window.registerWebviewViewProvider(RangerProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
    provider,
  );
}

export function deactivate(): void {}
