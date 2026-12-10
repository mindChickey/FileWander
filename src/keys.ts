import * as vscode from 'vscode';
import { keyActions, type KeyMap } from './protocol';

export function readKeyMap(): KeyMap {
  const config = vscode.workspace.getConfiguration('filewander');
  const keys = {} as KeyMap;
  for (const action of keyActions) {
    const value = config.get<unknown>(`keys.${action}`);
    keys[action] = Array.isArray(value)
      ? value.filter((item): item is string => typeof item === 'string' && item.length > 0)
      : [];
  }
  return keys;
}
