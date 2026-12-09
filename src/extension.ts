import * as vscode from 'vscode';
import { RangerProvider } from './rangerProvider';

export function activate(context: vscode.ExtensionContext): void {
  const provider = new RangerProvider();
  context.subscriptions.push(
    vscode.window.registerWebviewViewProvider(RangerProvider.viewType, provider, {
      webviewOptions: { retainContextWhenHidden: true },
    }),
  );
}

export function deactivate(): void {}
