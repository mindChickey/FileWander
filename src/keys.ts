import * as vscode from 'vscode';

export const keyActions = [
  'up',
  'down',
  'parent',
  'open',
  'pageUp',
  'pageDown',
  'home',
  'end',
  'toggleHidden',
  'terminal',
  'filter',
  'create',
  'follow',
  'goto',
] as const;

export type KeyAction = (typeof keyActions)[number];
export type KeyMap = Record<KeyAction, string[]>;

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
