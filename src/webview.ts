import { type KeyMap } from './keys';
import { messages } from './messages';

export function getWebviewHtml(nonce: string, initialPath = '', keys: KeyMap): string {
  const copy = embedJson({
    noMatches: messages.noMatches,
    emptyDirectory: messages.emptyDirectory,
  });
  const labels = embedJson({
    create: messages.create,
    terminal: messages.terminal,
    follow: messages.follow,
    goto: messages.goto,
  });
  const keyJson = embedJson(keys);
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FileWander</title>
  <style>
    html, body {
      height: 100%;
      margin: 0;
      padding: 0;
    }
    body {
      display: flex;
      flex-direction: column;
      background: var(--vscode-sideBar-background);
      color: var(--vscode-sideBar-foreground);
      font-family: var(--vscode-font-family);
      font-size: var(--vscode-font-size);
      user-select: none;
    }
    #header {
      flex: none;
      display: flex;
      align-items: center;
      gap: 4px;
      padding: 4px 6px 4px 10px;
      border-bottom: 1px solid var(--vscode-sideBarSectionHeader-border, transparent);
    }
    #path {
      flex: 1;
      min-width: 0;
      font-size: 11px;
      opacity: 0.8;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
    }
    #header button {
      flex: none;
      width: 22px;
      height: 22px;
      padding: 0;
      border: none;
      border-radius: 4px;
      background: transparent;
      color: inherit;
      font: inherit;
      line-height: 22px;
      cursor: pointer;
    }
    #header button:hover:not(:disabled) {
      background: var(--vscode-toolbar-hoverBackground);
    }
    #header button:disabled {
      opacity: 0.35;
      cursor: default;
    }
    #list-focus {
      flex: none;
      width: 12px;
      height: 12px;
      border-radius: 2px;
      background: var(--vscode-foreground);
      opacity: 0.28;
    }
    body.focused:has(#list:focus) #list-focus {
      background: var(--vscode-focusBorder);
      opacity: 1;
    }
    #terminal {
      font-size: 10px;
      letter-spacing: -0.5px;
    }
    #note {
      flex: none;
      padding: 6px 10px;
      opacity: 0.7;
    }
    #list {
      position: relative;
      flex: 1;
      min-height: 0;
      margin: 0;
      overflow: auto;
      outline: none;
    }
    #row-probe {
      position: absolute;
      top: 0;
      left: 0;
      width: 0;
      height: calc(var(--vscode-editor-font-size, 14px) * 1.5);
      overflow: hidden;
      visibility: hidden;
      pointer-events: none;
    }
    #list-spacer {
      width: 100%;
    }
    #list-window {
      position: absolute;
      left: 0;
      right: 0;
      top: 0;
    }
    .row {
      box-sizing: border-box;
      padding: 0 10px;
      font-size: var(--vscode-editor-font-size);
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .row.dir:not(.selected) {
      color: var(--vscode-textLink-foreground);
    }
    .row.selected {
      background: var(--vscode-list-inactiveSelectionBackground);
      color: var(--vscode-list-inactiveSelectionForeground);
    }
    body.focused #list:focus .row.selected {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
    }
    .match {
      font-weight: 700;
      color: var(--vscode-list-highlightForeground);
    }
    .row.selected .match {
      color: inherit;
    }
    body.focused #list:focus .row.selected .match {
      color: var(--vscode-list-focusHighlightForeground);
    }
    #query {
      flex: none;
      box-sizing: border-box;
      width: calc(100% - 12px);
      margin: 0 6px 6px;
      padding: 3px 6px;
      border: 1px solid var(--vscode-input-border, transparent);
      border-radius: 2px;
      background: var(--vscode-input-background);
      color: var(--vscode-input-foreground);
      font: inherit;
      user-select: text;
    }
    #query::placeholder {
      color: var(--vscode-input-placeholderForeground);
    }
    body.focused #query:focus {
      border-color: var(--vscode-focusBorder);
      outline: 2px solid var(--vscode-focusBorder);
      outline-offset: 1px;
    }
    #query.edge-left {
      animation: query-nudge-left 240ms ease-out;
    }
    #query.edge-right {
      animation: query-nudge-right 240ms ease-out;
    }
    @keyframes query-nudge-left {
      0%, 100% { transform: translateX(0); }
      35% {
        transform: translateX(-6px);
        background: var(--vscode-focusBorder);
        color: var(--vscode-button-foreground);
        border-color: var(--vscode-focusBorder);
        outline: 3px solid var(--vscode-focusBorder);
        outline-offset: 2px;
      }
    }
    @keyframes query-nudge-right {
      0%, 100% { transform: translateX(0); }
      35% {
        transform: translateX(6px);
        background: var(--vscode-focusBorder);
        color: var(--vscode-button-foreground);
        border-color: var(--vscode-focusBorder);
        outline: 3px solid var(--vscode-focusBorder);
        outline-offset: 2px;
      }
    }
    @media (prefers-reduced-motion: reduce) {
      #query.edge-left,
      #query.edge-right {
        animation: query-nudge-flash 240ms ease-out;
      }
    }
    @keyframes query-nudge-flash {
      0%, 100% { transform: none; }
      35% {
        background: var(--vscode-focusBorder);
        color: var(--vscode-button-foreground);
        border-color: var(--vscode-focusBorder);
        outline: 3px solid var(--vscode-focusBorder);
        outline-offset: 2px;
      }
    }
  </style>
</head>
<body>
  <div id="header">
    <div id="path" title="${escapeHtml(initialPath)}">${escapeHtml(initialPath)}</div>
    <div id="list-focus" aria-hidden="true"></div>
    <button id="create" type="button" title="${escapeHtml(messages.create)}">+</button>
    <button id="terminal" type="button" title="${escapeHtml(messages.terminal)}">&gt;_</button>
    <button id="follow" type="button" title="${escapeHtml(messages.follow)}">⌖</button>
    <button id="goto" type="button" title="${escapeHtml(messages.goto)}">/</button>
  </div>
  <div id="note" hidden></div>
  <div id="list" tabindex="0">
    <div id="row-probe" aria-hidden="true"></div>
    <div id="list-spacer"></div>
    <div id="list-window"></div>
  </div>
  <input id="query" type="text" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(messages.filter)}" aria-label="${escapeHtml(messages.filter)}" />
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const copy = ${copy};
    const labels = ${labels};
    const keyActions = ['up', 'down', 'parent', 'open', 'pageUp', 'pageDown', 'home', 'end', 'toggleHidden', 'terminal', 'filter', 'create', 'follow', 'goto'];
    let keys = normalizeKeys(${keyJson});
    const pathEl = document.getElementById('path');
    const createButton = document.getElementById('create');
    const terminalButton = document.getElementById('terminal');
    const followButton = document.getElementById('follow');
    const gotoButton = document.getElementById('goto');
    const noteEl = document.getElementById('note');
    const list = document.getElementById('list');
    const rowProbe = document.getElementById('row-probe');
    const listSpacer = document.getElementById('list-spacer');
    const listWindow = document.getElementById('list-window');
    const queryInput = document.getElementById('query');
    const listPad = 4;
    const overscan = 8;

    let state = { cwd: '', entries: [], index: 0, showHidden: false, error: '', query: '', matches: null };
    let rowHeightPx = 0;
    let paintedStart = -1;
    let paintedEnd = -1;
    let paintedHeight = 0;
    let suppressScroll = false;
    let scrollScheduled = false;
    let layingOut = false;
    let activeMatches = null;
    let queryMode = false;
    let retainQuery = false;
    let querySeq = 0;
    let appliedSeq = 0;
    let armEnter = false;
    let blurTimer = 0;
    let previewHold = false;
    let chord = [];
    let chordTimer = 0;

    function label(entry) {
      if (entry.kind === 'parent') return '..';
      if (entry.kind === 'dir') return entry.name + '/';
      if (entry.kind === 'symlinkDir') return entry.name + '/@';
      if (entry.kind === 'symlinkFile') return entry.name + '@';
      return entry.name;
    }

    function isDir(kind) {
      return kind === 'parent' || kind === 'dir' || kind === 'symlinkDir';
    }

    function suffix(entry) {
      if (entry.kind === 'dir') return '/';
      if (entry.kind === 'symlinkDir') return '/@';
      if (entry.kind === 'symlinkFile') return '@';
      return '';
    }

    function fillRow(row, entry, positions) {
      if (!positions || positions.length === 0) {
        row.textContent = label(entry);
        return;
      }
      const marked = Object.create(null);
      for (let i = 0; i < positions.length; i++) {
        marked[positions[i]] = true;
      }
      const name = entry.name;
      for (let i = 0; i < name.length; i++) {
        const ch = name.charAt(i);
        if (marked[i]) {
          const mark = document.createElement('span');
          mark.className = 'match';
          mark.textContent = ch;
          row.appendChild(mark);
        } else {
          row.appendChild(document.createTextNode(ch));
        }
      }
      const extra = suffix(entry);
      if (extra) {
        row.appendChild(document.createTextNode(extra));
      }
    }

    function visibleRows() {
      if (!activeMatches) {
        return state.entries.map(function (entry, index) {
          return { entry: entry, index: index, positions: null };
        });
      }
      const rows = [];
      for (let i = 0; i < activeMatches.length; i++) {
        const item = activeMatches[i];
        const entry = state.entries[item.index];
        if (entry) {
          rows.push({ entry: entry, index: item.index, positions: item.positions });
        }
      }
      return rows;
    }

    function findVisible(rows) {
      for (let i = 0; i < rows.length; i++) {
        if (rows[i].index === state.index) {
          return i;
        }
      }
      return -1;
    }

    function measureRowHeight() {
      const height = rowProbe.offsetHeight;
      if (height > 0) {
        rowHeightPx = height;
        return height;
      }
      const font = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--vscode-editor-font-size'));
      if (font > 0) {
        rowHeightPx = Math.round(font * 1.5);
        return rowHeightPx;
      }
      if (rowHeightPx > 0) {
        return rowHeightPx;
      }
      rowHeightPx = 21;
      return rowHeightPx;
    }

    function setScrollTop(value) {
      const next = value < 0 ? 0 : value;
      if (list.scrollTop === next) {
        return;
      }
      suppressScroll = true;
      list.scrollTop = next;
      suppressScroll = false;
    }

    function rowTop(index, height) {
      return listPad + index * height;
    }

    function ensureSelectionVisible(rows, height) {
      const index = findVisible(rows);
      if (index < 0 || height <= 0 || list.clientHeight <= 0) {
        return;
      }
      const top = rowTop(index, height);
      const bottom = top + height;
      if (top < list.scrollTop) {
        setScrollTop(top);
      } else if (bottom > list.scrollTop + list.clientHeight) {
        setScrollTop(bottom - list.clientHeight);
      }
    }

    function selectionOutside(rows, height) {
      const index = findVisible(rows);
      if (index < 0 || height <= 0 || list.clientHeight <= 0) {
        return false;
      }
      const top = rowTop(index, height);
      const bottom = top + height;
      return top < list.scrollTop || bottom > list.scrollTop + list.clientHeight;
    }

    function windowRange(count, height) {
      if (count === 0 || height <= 0) {
        return { start: 0, end: 0 };
      }
      const viewTop = list.scrollTop - listPad;
      const viewBottom = list.scrollTop + list.clientHeight - listPad;
      let start = Math.floor(viewTop / height) - overscan;
      let end = Math.ceil(viewBottom / height) + overscan;
      if (start < 0) {
        start = 0;
      }
      if (end > count) {
        end = count;
      }
      if (end < start) {
        end = start;
      }
      return { start: start, end: end };
    }

    function paintSelectionClasses() {
      const nodes = listWindow.children;
      for (let i = 0; i < nodes.length; i++) {
        nodes[i].classList.toggle('selected', Number(nodes[i].dataset.index) === state.index);
      }
    }

    function createRow(item, height) {
      const row = document.createElement('div');
      row.className = 'row' + (isDir(item.entry.kind) ? ' dir' : '') + (item.index === state.index ? ' selected' : '');
      row.dataset.index = String(item.index);
      row.title = item.entry.name;
      row.style.height = height + 'px';
      row.style.lineHeight = height + 'px';
      fillRow(row, item.entry, item.positions);
      row.addEventListener('mousedown', function (event) {
        if (document.activeElement === queryInput) {
          event.preventDefault();
        }
      });
      row.addEventListener('click', function () {
        vscode.postMessage({ type: 'select', index: item.index });
      });
      row.addEventListener('dblclick', function () {
        if (queryMode) {
          submitQuery(item.index);
          return;
        }
        vscode.postMessage({ type: 'activate', index: item.index });
      });
      return row;
    }

    function layoutList(force, pinSelection) {
      if (layingOut) {
        return;
      }
      layingOut = true;
      try {
        const height = measureRowHeight();
        const rows = visibleRows();
        const contentHeight = listPad * 2 + rows.length * height;
        listSpacer.style.height = contentHeight + 'px';
        if (pinSelection) {
          ensureSelectionVisible(rows, height);
        }
        const maxScroll = Math.max(0, contentHeight - list.clientHeight);
        if (list.scrollTop > maxScroll) {
          setScrollTop(maxScroll);
        }
        const range = windowRange(rows.length, height);
        if (!force && range.start === paintedStart && range.end === paintedEnd && height === paintedHeight) {
          paintSelectionClasses();
          return;
        }
        paintedStart = range.start;
        paintedEnd = range.end;
        paintedHeight = height;
        listWindow.style.top = (listPad + range.start * height) + 'px';
        const fragment = document.createDocumentFragment();
        for (let i = range.start; i < range.end; i++) {
          fragment.appendChild(createRow(rows[i], height));
        }
        listWindow.replaceChildren(fragment);
      } finally {
        layingOut = false;
      }
    }

    function render() {
      const hiddenMark = state.showHidden ? '  .*' : '';
      pathEl.textContent = (state.cwd || '') + hiddenMark;
      pathEl.title = state.cwd || '';

      const filtering = Array.isArray(activeMatches);
      if (state.error) {
        noteEl.hidden = false;
        noteEl.textContent = state.error;
      } else if (filtering && activeMatches.length === 0) {
        noteEl.hidden = false;
        noteEl.textContent = copy.noMatches;
      } else if (state.entries.length === 0 || (state.entries.length === 1 && state.entries[0].kind === 'parent')) {
        noteEl.hidden = false;
        noteEl.textContent = copy.emptyDirectory;
      } else {
        noteEl.hidden = true;
        noteEl.textContent = '';
      }

      layoutList(true, true);
    }

    function filterReady() {
      return !queryInput.value || appliedSeq === querySeq;
    }

    function leaveQuery() {
      const dirty = queryMode || queryInput.value || activeMatches;
      queryMode = false;
      armEnter = false;
      queryInput.value = '';
      activeMatches = null;
      if (dirty) {
        vscode.postMessage({ type: 'query', text: '', seq: ++querySeq });
        render();
      }
      if (document.activeElement !== list) {
        list.focus();
      }
    }

    function submitQuery(index) {
      if (queryInput.value && Array.isArray(activeMatches) && activeMatches.length === 0) {
        return;
      }
      const entry = state.entries[typeof index === 'number' ? index : state.index];
      const openingDir = !!(entry && isDir(entry.kind));
      queryInput.value = '';
      activeMatches = null;
      armEnter = false;
      const seq = ++querySeq;
      queryMode = openingDir;
      render();
      const message = { type: 'activate', fromQuery: true, seq: seq };
      if (typeof index === 'number') {
        message.index = index;
      }
      vscode.postMessage(message);
      if (openingDir) {
        queryInput.focus();
      }
    }

    function moveVisible(delta) {
      const rows = visibleRows();
      if (!rows.length) {
        return;
      }
      const current = findVisible(rows);
      const next = current < 0
        ? (delta > 0 ? 0 : rows.length - 1)
        : Math.max(0, Math.min(rows.length - 1, current + delta));
      vscode.postMessage({ type: 'select', index: rows[next].index });
    }

    function pageSize() {
      const height = measureRowHeight();
      if (height <= 0) {
        return 1;
      }
      return Math.max(1, Math.floor(list.clientHeight / height) - 1);
    }

    function clearChord() {
      clearTimeout(chordTimer);
      chordTimer = 0;
      chord = [];
    }

    function normalizeKeys(value) {
      const next = {};
      for (let i = 0; i < keyActions.length; i++) {
        const action = keyActions[i];
        const items = value && value[action];
        const clean = [];
        if (Array.isArray(items)) {
          for (let j = 0; j < items.length; j++) {
            if (typeof items[j] === 'string' && items[j].length > 0) {
              clean.push(items[j]);
            }
          }
        }
        next[action] = clean;
      }
      return next;
    }

    function applyKeyTitles() {
      createButton.title = labels.create + keyHint('create');
      terminalButton.title = labels.terminal + keyHint('terminal');
      followButton.title = labels.follow + keyHint('follow');
      gotoButton.title = labels.goto + keyHint('goto');
    }

    function keyHint(action) {
      const values = keys[action] || [];
      if (!values.length) {
        return '';
      }
      return ' (' + values.join(', ') + ')';
    }

    function isNamedKey(binding) {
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

    function bindingSteps(binding) {
      if (isNamedKey(binding) || Array.from(binding).length <= 1) {
        return [binding];
      }
      return Array.from(binding);
    }

    function listedBindings() {
      const list = [];
      for (let i = 0; i < keyActions.length; i++) {
        const action = keyActions[i];
        const values = keys[action] || [];
        for (let j = 0; j < values.length; j++) {
          list.push({ action: action, steps: bindingSteps(values[j]) });
        }
      }
      return list;
    }

    function sameSteps(left, right) {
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

    function startsWithSteps(steps, prefix) {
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

    function findExact(steps) {
      const list = listedBindings();
      for (let i = 0; i < list.length; i++) {
        if (sameSteps(list[i].steps, steps)) {
          return list[i].action;
        }
      }
      return '';
    }

    function hasPrefix(steps) {
      const list = listedBindings();
      for (let i = 0; i < list.length; i++) {
        if (list[i].steps.length > steps.length && startsWithSteps(list[i].steps, steps)) {
          return true;
        }
      }
      return false;
    }

    function runAction(action) {
      clearChord();
      if (action === 'up') {
        vscode.postMessage({ type: 'move', delta: -1 });
        return;
      }
      if (action === 'down') {
        vscode.postMessage({ type: 'move', delta: 1 });
        return;
      }
      if (action === 'parent') {
        vscode.postMessage({ type: 'parent' });
        return;
      }
      if (action === 'open') {
        vscode.postMessage({ type: 'activate' });
        return;
      }
      if (action === 'pageUp') {
        vscode.postMessage({ type: 'move', delta: -pageSize() });
        return;
      }
      if (action === 'pageDown') {
        vscode.postMessage({ type: 'move', delta: pageSize() });
        return;
      }
      if (action === 'home') {
        vscode.postMessage({ type: 'home' });
        return;
      }
      if (action === 'end') {
        vscode.postMessage({ type: 'end' });
        return;
      }
      if (action === 'toggleHidden') {
        vscode.postMessage({ type: 'toggleHidden' });
        return;
      }
      if (action === 'terminal') {
        vscode.postMessage({ type: 'terminal' });
        return;
      }
      if (action === 'filter') {
        queryMode = true;
        queryInput.focus();
        return;
      }
      if (action === 'create') {
        vscode.postMessage({ type: 'create' });
        return;
      }
      if (action === 'follow') {
        vscode.postMessage({ type: 'follow' });
        return;
      }
      if (action === 'goto') {
        vscode.postMessage({ type: 'goto' });
      }
    }

    function expireChord() {
      const pending = chord.slice();
      clearChord();
      const action = findExact(pending);
      if (action) {
        runAction(action);
      }
    }

    function armChord(steps) {
      clearTimeout(chordTimer);
      chord = steps;
      chordTimer = setTimeout(expireChord, 200);
    }

    function handleKey(key) {
      const next = chord.concat([key]);
      const exact = findExact(next);
      const prefix = hasPrefix(next);
      if (chord.length) {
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

    function claimFocus() {
      if (!document.hasFocus()) {
        return;
      }
      document.body.classList.add('focused');
      if (queryMode || retainQuery) {
        retainQuery = false;
        queryMode = true;
        queryInput.focus();
        vscode.postMessage({ type: 'focus' });
        return;
      }
      leaveQuery();
      vscode.postMessage({ type: 'focus' });
    }

    function applyHostMatches(matches, index) {
      activeMatches = matches || null;
      if (typeof index === 'number') {
        state.index = index;
      }
      render();
      if (armEnter && filterReady()) {
        armEnter = false;
        submitQuery();
      }
    }

    window.addEventListener('message', function (event) {
      const message = event.data;
      if (!message) {
        return;
      }
      if (message.type === 'keys') {
        keys = normalizeKeys(message.keys);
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
        queryMode = true;
        queryInput.value = '';
        activeMatches = null;
        armEnter = false;
        render();
        queryInput.focus();
        return;
      }
      if (message.type === 'cursor') {
        state.index = message.index;
        layoutList(false, true);
        return;
      }
      if (message.type === 'filter') {
        if (message.seq !== querySeq) {
          return;
        }
        appliedSeq = message.seq;
        applyHostMatches(message.matches, message.index);
        return;
      }
      if (message.type === 'state' && message.entries) {
        const typingAhead = document.activeElement === queryInput && queryInput.value !== (message.query || '');
        state = message;
        if (typingAhead) {
          activeMatches = null;
          vscode.postMessage({ type: 'query', text: queryInput.value, seq: ++querySeq });
        } else {
          if (document.activeElement !== queryInput) {
            queryInput.value = message.query || '';
          }
          activeMatches = message.matches || null;
          if (!queryInput.value) {
            appliedSeq = querySeq;
          }
        }
        render();
      }
    });

    window.addEventListener('focus', function () {
      clearTimeout(blurTimer);
      blurTimer = 0;
      claimFocus();
    });
    function clearQueryFromBlur() {
      clearTimeout(blurTimer);
      blurTimer = setTimeout(function () {
        blurTimer = 0;
        if (previewHold || document.hasFocus()) {
          return;
        }
        if (!queryMode && !queryInput.value && !activeMatches) {
          return;
        }
        queryMode = false;
        armEnter = false;
        queryInput.value = '';
        activeMatches = null;
        vscode.postMessage({ type: 'query', text: '', seq: ++querySeq });
        render();
      }, 400);
    }

    function setPreviewHold(hold) {
      previewHold = hold;
      if (hold) {
        clearTimeout(blurTimer);
        blurTimer = 0;
        return;
      }
      if (!document.hasFocus()) {
        clearQueryFromBlur();
      }
    }

    window.addEventListener('blur', function () {
      document.body.classList.remove('focused');
      vscode.postMessage({ type: 'blur' });
      if (previewHold) {
        clearTimeout(blurTimer);
        blurTimer = 0;
        return;
      }
      clearQueryFromBlur();
    });

    list.addEventListener('focus', function () {
      if (queryMode || queryInput.value || activeMatches) {
        leaveQuery();
      }
    });

    queryInput.addEventListener('mousedown', function () {
      retainQuery = true;
      setTimeout(function () {
        retainQuery = false;
      }, 0);
    });

    queryInput.addEventListener('focus', function () {
      clearChord();
      queryMode = true;
      document.body.classList.add('focused');
      vscode.postMessage({ type: 'focus' });
    });

    queryInput.addEventListener('input', function () {
      queryMode = true;
      armEnter = false;
      vscode.postMessage({ type: 'query', text: queryInput.value, seq: ++querySeq });
    });

    let queryNudgeTimer = 0;

    function queryCaretStuck(key) {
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

    function nudgeQuery(side) {
      const name = side === 'left' ? 'edge-left' : 'edge-right';
      queryInput.classList.remove('edge-left', 'edge-right');
      void queryInput.offsetWidth;
      queryInput.classList.add(name);
      clearTimeout(queryNudgeTimer);
      queryNudgeTimer = setTimeout(function () {
        queryNudgeTimer = 0;
        queryInput.classList.remove(name);
      }, 260);
    }

    document.addEventListener('keydown', function (event) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
        return;
      }
      const key = event.key;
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
            armEnter = true;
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
    });

    createButton.addEventListener('click', function () {
      vscode.postMessage({ type: 'create' });
    });

    terminalButton.addEventListener('click', function () {
      vscode.postMessage({ type: 'terminal' });
    });

    followButton.addEventListener('click', function () {
      vscode.postMessage({ type: 'follow' });
    });

    gotoButton.addEventListener('click', function () {
      vscode.postMessage({ type: 'goto' });
    });

    list.addEventListener('scroll', function () {
      if (suppressScroll || scrollScheduled) {
        return;
      }
      scrollScheduled = true;
      requestAnimationFrame(function () {
        scrollScheduled = false;
        layoutList(false, false);
      });
    });

    const rowObserver = new ResizeObserver(function () {
      const next = rowProbe.offsetHeight;
      if (next > 0 && next !== paintedHeight) {
        layoutList(true, true);
      }
    });
    rowObserver.observe(rowProbe);

    const listObserver = new ResizeObserver(function () {
      layoutList(false, selectionOutside(visibleRows(), measureRowHeight()));
    });
    listObserver.observe(list);

    applyKeyTitles();
    vscode.postMessage({ type: 'ready' });
    claimFocus();
  </script>
</body>
</html>`;
}

function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
