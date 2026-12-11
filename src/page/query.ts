import { isDirKind } from '../listing';
import type { PageToHost } from '../protocol';
import { clearChord } from './chords';
import { findVisible, visibleRows } from './list';
import { calls, els, post, session } from './session';

export function filterReady(): boolean {
  return !els().queryInput.value || session.appliedSeq === session.querySeq;
}

export function clearQueryState(): boolean {
  const queryInput = els().queryInput;
  const dirty = session.queryMode || queryInput.value.length > 0 || session.activeMatches !== null;
  session.queryMode = false;
  session.armEnter = false;
  queryInput.value = '';
  session.activeMatches = null;
  return dirty;
}

export function leaveQuery(): void {
  const dirty = clearQueryState();
  if (dirty) {
    post({ type: 'query', text: '', seq: ++session.querySeq });
    calls.render();
  }
  const list = els().list;
  if (document.activeElement !== list) {
    list.focus();
  }
}

export function submitQuery(index?: number): void {
  const queryInput = els().queryInput;
  const matches = session.activeMatches;
  if (queryInput.value && Array.isArray(matches) && matches.length === 0) {
    return;
  }
  const entry = session.state.entries[typeof index === 'number' ? index : session.state.index];
  const openingDir = !!(entry && isDirKind(entry.kind));
  queryInput.value = '';
  session.activeMatches = null;
  session.armEnter = false;
  const seq = ++session.querySeq;
  session.queryMode = openingDir;
  calls.render();
  const message: Extract<PageToHost, { type: 'activate' }> = { type: 'activate', fromQuery: true, seq };
  if (typeof index === 'number') {
    message.index = index;
  }
  post(message);
  if (openingDir) {
    queryInput.focus();
  }
}

export function moveVisible(delta: number): void {
  const rows = visibleRows();
  if (!rows.length) {
    return;
  }
  const current = findVisible(rows);
  const next = current < 0
    ? (delta > 0 ? 0 : rows.length - 1)
    : Math.max(0, Math.min(rows.length - 1, current + delta));
  const row = rows[next];
  if (!row) {
    return;
  }
  post({ type: 'select', index: row.index });
}

export function queryCaretStuck(key: string): boolean {
  const queryInput = els().queryInput;
  const start = queryInput.selectionStart;
  const end = queryInput.selectionEnd;
  if (start === null || end === null || start !== end) {
    return false;
  }
  if (key === 'ArrowLeft') {
    return start === 0;
  }
  if (key === 'ArrowRight') {
    return start === queryInput.value.length;
  }
  return false;
}

export function nudgeQuery(side: 'left' | 'right'): void {
  const queryInput = els().queryInput;
  const name = side === 'left' ? 'edge-left' : 'edge-right';
  queryInput.classList.remove('edge-left', 'edge-right');
  void queryInput.offsetWidth;
  queryInput.classList.add(name);
  clearTimeout(session.queryNudgeTimer);
  session.queryNudgeTimer = window.setTimeout(() => {
    session.queryNudgeTimer = 0;
    queryInput.classList.remove(name);
  }, 260);
}

export function bindQuery(): void {
  const { list, queryInput } = els();
  list.addEventListener('focus', () => {
    if (session.queryMode || queryInput.value || session.activeMatches) {
      leaveQuery();
    }
  });
  queryInput.addEventListener('mousedown', () => {
    session.retainQuery = true;
    setTimeout(() => {
      session.retainQuery = false;
    }, 0);
  });
  queryInput.addEventListener('focus', () => {
    clearChord();
    session.queryMode = true;
    document.body.classList.add('focused');
    post({ type: 'focus' });
  });
  queryInput.addEventListener('input', () => {
    session.queryMode = true;
    session.armEnter = false;
    post({ type: 'query', text: queryInput.value, seq: ++session.querySeq });
  });
}

calls.submitQuery = submitQuery;
