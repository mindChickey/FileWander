import type { Listed } from './listing';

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

export interface QueryMatch {
  index: number;
  positions: number[];
}

export interface ViewState {
  type: 'state';
  cwd: string;
  entries: Listed[];
  index: number;
  showHidden: boolean;
  query: string;
  matches: QueryMatch[] | null;
  error?: string;
}

export type HostToPage =
  | { type: 'keys'; keys: KeyMap }
  | { type: 'previewHold'; hold: boolean }
  | { type: 'claimFocus' }
  | { type: 'focusQuery' }
  | { type: 'cursor'; index: number }
  | { type: 'filter'; seq: number; query: string; matches: QueryMatch[] | null; index: number }
  | ViewState;

export type PageToHost =
  | { type: 'ready' }
  | { type: 'focus' }
  | { type: 'blur' }
  | { type: 'move'; delta: number }
  | { type: 'home' }
  | { type: 'end' }
  | { type: 'parent' }
  | { type: 'goto' }
  | { type: 'follow' }
  | { type: 'create' }
  | { type: 'terminal' }
  | { type: 'toggleHidden' }
  | { type: 'select'; index: number }
  | { type: 'query'; text: string; seq: number }
  | { type: 'activate'; index?: number; fromQuery?: boolean; seq?: number };
