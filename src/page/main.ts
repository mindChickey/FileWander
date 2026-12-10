import { messages } from '../messages';
import type { HostToPage, QueryMatch } from '../protocol';
import { applyKeyTitles, clearChord, handleKey, normalizeKeys } from './chords';
import { bindList, layoutList } from './list';
import {
  bindQuery,
  filterReady,
  leaveQuery,
  moveVisible,
  nudgeQuery,
  queryCaretStuck,
  submitQuery,
} from './query';
import { calls, els, post, session } from './session';

function render(): void {
  const { pathEl, noteEl } = els();
  const hiddenMark = session.state.showHidden ? '  .*' : '';
  pathEl.textContent = (session.state.cwd || '') + hiddenMark;
  pathEl.title = session.state.cwd || '';

  const matches = session.activeMatches;
  const only = session.state.entries[0];
  if (session.state.error) {
    noteEl.hidden = false;
    noteEl.textContent = session.state.error;
  } else if (matches && matches.length === 0) {
    noteEl.hidden = false;
    noteEl.textContent = messages.noMatches;
  } else if (session.state.entries.length === 0 || (session.state.entries.length === 1 && only && only.kind === 'parent')) {
    noteEl.hidden = false;
    noteEl.textContent = messages.emptyDirectory;
  } else {
    noteEl.hidden = true;
    noteEl.textContent = '';
  }

  layoutList(true, true);
}

calls.render = render;

function claimFocus(): void {
  if (!document.hasFocus()) {
    return;
  }
  document.body.classList.add('focused');
  if (session.queryMode || session.retainQuery) {
    session.retainQuery = false;
    session.queryMode = true;
    els().queryInput.focus();
    post({ type: 'focus' });
    return;
  }
  leaveQuery();
  post({ type: 'focus' });
}

function applyHostMatches(matches: QueryMatch[] | null, index?: number): void {
  session.activeMatches = matches || null;
  if (typeof index === 'number') {
    session.state.index = index;
  }
  render();
  if (session.armEnter && filterReady()) {
    session.armEnter = false;
    submitQuery();
  }
}

function onMessage(event: MessageEvent): void {
  const message = event.data as HostToPage | null;
  if (!message) {
    return;
  }
  if (message.type === 'keys') {
    session.keys = normalizeKeys(message.keys);
    clearChord();
    applyKeyTitles();
    return;
  }
  if (message.type === 'previewHold') {
    setPreviewHold(!!message.hold);
    return;
  }
  if (message.type === 'claimFocus') {
    claimFocus();
    return;
  }
  if (message.type === 'focusQuery') {
    const queryInput = els().queryInput;
    session.queryMode = true;
    queryInput.value = '';
    session.activeMatches = null;
    session.armEnter = false;
    render();
    queryInput.focus();
    return;
  }
  if (message.type === 'cursor') {
    session.state.index = message.index;
    layoutList(false, true);
    return;
  }
  if (message.type === 'filter') {
    if (message.seq !== session.querySeq) {
      return;
    }
    session.appliedSeq = message.seq;
    applyHostMatches(message.matches, message.index);
    return;
  }
  if (message.type === 'state' && message.entries) {
    const queryInput = els().queryInput;
    const typingAhead = document.activeElement === queryInput && queryInput.value !== (message.query || '');
    session.state = message;
    if (typingAhead) {
      session.activeMatches = null;
      post({ type: 'query', text: queryInput.value, seq: ++session.querySeq });
    } else {
      if (document.activeElement !== queryInput) {
        queryInput.value = message.query || '';
      }
      session.activeMatches = message.matches || null;
      if (!queryInput.value) {
        session.appliedSeq = session.querySeq;
      }
    }
    render();
  }
}

function clearQueryFromBlur(): void {
  clearTimeout(session.blurTimer);
  session.blurTimer = window.setTimeout(() => {
    session.blurTimer = 0;
    if (session.previewHold || document.hasFocus()) {
      return;
    }
    if (!session.queryMode && !els().queryInput.value && !session.activeMatches) {
      return;
    }
    session.queryMode = false;
    session.armEnter = false;
    els().queryInput.value = '';
    session.activeMatches = null;
    post({ type: 'query', text: '', seq: ++session.querySeq });
    render();
  }, 400);
}

function setPreviewHold(hold: boolean): void {
  session.previewHold = hold;
  if (hold) {
    clearTimeout(session.blurTimer);
    session.blurTimer = 0;
    return;
  }
  if (!document.hasFocus()) {
    clearQueryFromBlur();
  }
}

function onKeyDown(event: KeyboardEvent): void {
  if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
    return;
  }
  const key = event.key;
  const queryInput = els().queryInput;
  if (event.target === queryInput) {
    clearChord();
    if (key === 'Escape') {
      event.preventDefault();
      leaveQuery();
      return;
    }
    if (key === 'Enter') {
      event.preventDefault();
      if (!filterReady()) {
        session.armEnter = true;
        return;
      }
      submitQuery();
      return;
    }
    if (key === 'ArrowUp') {
      event.preventDefault();
      moveVisible(-1);
      return;
    }
    if (key === 'ArrowDown') {
      event.preventDefault();
      moveVisible(1);
      return;
    }
    if ((key === 'ArrowLeft' || key === 'ArrowRight') && queryCaretStuck(key)) {
      nudgeQuery(key === 'ArrowLeft' ? 'left' : 'right');
    }
    return;
  }
  if (handleKey(key)) {
    event.preventDefault();
  }
}

function bindChrome(): void {
  const { createButton, terminalButton, followButton, gotoButton } = els();
  createButton.addEventListener('click', () => {
    post({ type: 'create' });
  });
  terminalButton.addEventListener('click', () => {
    post({ type: 'terminal' });
  });
  followButton.addEventListener('click', () => {
    post({ type: 'follow' });
  });
  gotoButton.addEventListener('click', () => {
    post({ type: 'goto' });
  });
}

function required<T extends HTMLElement>(id: string): T {
  const node = document.getElementById(id);
  if (!node) {
    throw new Error('Missing #' + id);
  }
  return node as T;
}

function start(): void {
  session.vscode = acquireVsCodeApi();
  session.keys = normalizeKeys(filewanderKeys);
  session.elements = {
    pathEl: required('path'),
    createButton: required('create'),
    terminalButton: required('terminal'),
    followButton: required('follow'),
    gotoButton: required('goto'),
    noteEl: required('note'),
    list: required('list'),
    rowProbe: required('row-probe'),
    listSpacer: required('list-spacer'),
    listWindow: required('list-window'),
    queryInput: required('query'),
  };

  window.addEventListener('message', onMessage);
  window.addEventListener('focus', () => {
    clearTimeout(session.blurTimer);
    session.blurTimer = 0;
    claimFocus();
  });
  window.addEventListener('blur', () => {
    document.body.classList.remove('focused');
    post({ type: 'blur' });
    if (session.previewHold) {
      clearTimeout(session.blurTimer);
      session.blurTimer = 0;
      return;
    }
    clearQueryFromBlur();
  });
  document.addEventListener('keydown', onKeyDown);
  bindChrome();
  bindList();
  bindQuery();
  applyKeyTitles();
  post({ type: 'ready' });
  claimFocus();
}

start();
