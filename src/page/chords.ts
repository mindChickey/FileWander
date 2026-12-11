import { messages } from '../messages';
import { keyActions, type KeyAction, type KeyMap } from '../protocol';
import { pageSize } from './list';
import { els, post, session } from './session';

export function normalizeKeys(value: Partial<KeyMap> | null | undefined): KeyMap {
  const next = {} as KeyMap;
  for (let i = 0; i < keyActions.length; i++) {
    const action = keyActions[i];
    const items = value && value[action];
    const clean: string[] = [];
    if (Array.isArray(items)) {
      for (let j = 0; j < items.length; j++) {
        const item = items[j];
        if (typeof item === 'string' && item.length > 0) {
          clean.push(item);
        }
      }
    }
    next[action] = clean;
  }
  return next;
}

function keyHint(action: KeyAction): string {
  const values = (session.keys && session.keys[action]) || [];
  if (!values.length) {
    return '';
  }
  return ' (' + values.join(', ') + ')';
}

export function applyKeyTitles(): void {
  const { createButton, terminalButton, followButton, gotoButton } = els();
  createButton.title = messages.create + keyHint('create');
  terminalButton.title = messages.terminal + keyHint('terminal');
  followButton.title = messages.follow + keyHint('follow');
  gotoButton.title = messages.goto + keyHint('goto');
}

export function clearChord(): void {
  clearTimeout(session.chordTimer);
  session.chordTimer = 0;
  session.chord = [];
}

function isNamedKey(binding: string): boolean {
  if (binding === 'ArrowUp' || binding === 'ArrowDown' || binding === 'ArrowLeft' || binding === 'ArrowRight') {
    return true;
  }
  if (binding === 'Enter' || binding === 'Home' || binding === 'End' || binding === 'PageUp' || binding === 'PageDown') {
    return true;
  }
  if (binding === 'Escape' || binding === 'Tab' || binding === 'Backspace' || binding === 'Delete' || binding === 'Insert') {
    return true;
  }
  return /^F([1-9]|1[0-2])$/.test(binding);
}

function bindingSteps(binding: string): string[] {
  if (isNamedKey(binding) || Array.from(binding).length <= 1) {
    return [binding];
  }
  return Array.from(binding);
}

interface ListedBinding {
  action: KeyAction;
  steps: string[];
}

let cachedBindings: ListedBinding[] | undefined;

function collectBindings(): ListedBinding[] {
  const list: ListedBinding[] = [];
  const keys = session.keys;
  for (let i = 0; i < keyActions.length; i++) {
    const action = keyActions[i];
    const values = (keys && keys[action]) || [];
    for (let j = 0; j < values.length; j++) {
      list.push({ action, steps: bindingSteps(values[j]) });
    }
  }
  return list;
}

function listedBindings(): ListedBinding[] {
  if (!cachedBindings) {
    cachedBindings = collectBindings();
  }
  return cachedBindings;
}

export function installKeys(value: Partial<KeyMap> | null | undefined): void {
  session.keys = normalizeKeys(value);
  cachedBindings = collectBindings();
}

function sameSteps(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  for (let i = 0; i < left.length; i++) {
    if (left[i] !== right[i]) {
      return false;
    }
  }
  return true;
}

function startsWithSteps(steps: string[], prefix: string[]): boolean {
  if (steps.length < prefix.length) {
    return false;
  }
  for (let i = 0; i < prefix.length; i++) {
    if (steps[i] !== prefix[i]) {
      return false;
    }
  }
  return true;
}

function findExact(steps: string[]): KeyAction | '' {
  const list = listedBindings();
  for (let i = 0; i < list.length; i++) {
    if (sameSteps(list[i].steps, steps)) {
      return list[i].action;
    }
  }
  return '';
}

function hasPrefix(steps: string[]): boolean {
  const list = listedBindings();
  for (let i = 0; i < list.length; i++) {
    if (list[i].steps.length > steps.length && startsWithSteps(list[i].steps, steps)) {
      return true;
    }
  }
  return false;
}

const directPosts = {
  parent: () => post({ type: 'parent' }),
  home: () => post({ type: 'home' }),
  end: () => post({ type: 'end' }),
  toggleHidden: () => post({ type: 'toggleHidden' }),
  terminal: () => post({ type: 'terminal' }),
  create: () => post({ type: 'create' }),
  follow: () => post({ type: 'follow' }),
  goto: () => post({ type: 'goto' }),
};

export function runAction(action: KeyAction): void {
  clearChord();
  if (action === 'up') {
    post({ type: 'move', delta: -1 });
    return;
  }
  if (action === 'down') {
    post({ type: 'move', delta: 1 });
    return;
  }
  if (action === 'pageUp') {
    post({ type: 'move', delta: -pageSize() });
    return;
  }
  if (action === 'pageDown') {
    post({ type: 'move', delta: pageSize() });
    return;
  }
  if (action === 'filter') {
    session.queryMode = true;
    els().queryInput.focus();
    return;
  }
  if (action === 'open') {
    post({ type: 'activate' });
    return;
  }
  directPosts[action]();
}

function expireChord(): void {
  const pending = session.chord.slice();
  clearChord();
  const action = findExact(pending);
  if (action) {
    runAction(action);
  }
}

function armChord(steps: string[]): void {
  clearTimeout(session.chordTimer);
  session.chord = steps;
  session.chordTimer = window.setTimeout(expireChord, 200);
}

export function handleKey(key: string): boolean {
  const next = session.chord.concat([key]);
  const exact = findExact(next);
  const prefix = hasPrefix(next);
  if (session.chord.length) {
    if (prefix) {
      armChord(next);
      return true;
    }
    if (exact) {
      runAction(exact);
      return true;
    }
    clearChord();
    return handleKey(key);
  }
  if (prefix) {
    armChord(next);
    return true;
  }
  if (exact) {
    runAction(exact);
    return true;
  }
  return false;
}
