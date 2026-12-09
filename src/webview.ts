export function getWebviewHtml(nonce: string, initialPath = ''): string {
  return `<!DOCTYPE html>
<html lang="zh-CN">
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
      margin: 0;
      padding: 4px 0;
      overflow: auto;
      outline: none;
    }
    .row {
      padding: 0 10px;
      line-height: 22px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      cursor: pointer;
    }
    .row.dir {
      color: var(--vscode-textLink-foreground);
    }
    .row.selected {
      background: var(--vscode-list-inactiveSelectionBackground);
      color: var(--vscode-list-inactiveSelectionForeground);
    }
    body.focused .row.selected {
      background: var(--vscode-list-activeSelectionBackground);
      color: var(--vscode-list-activeSelectionForeground);
    }
  </style>
</head>
<body>
  <div id="header">
    <div id="path" title="${escapeHtml(initialPath)}">${escapeHtml(initialPath)}</div>
    <button id="create" type="button" title="新建文件或目录">+</button>
    <button id="terminal" type="button" title="在当前目录新建终端 (u)">&gt;_</button>
    <button id="follow" type="button" title="跟随当前文件">⌖</button>
    <button id="root" type="button" title="回到项目主目录" disabled>⌂</button>
  </div>
  <div id="note" hidden></div>
  <div id="list" tabindex="0"></div>
  <script nonce="${nonce}">
    const vscode = acquireVsCodeApi();
    const pathEl = document.getElementById('path');
    const createButton = document.getElementById('create');
    const terminalButton = document.getElementById('terminal');
    const followButton = document.getElementById('follow');
    const rootButton = document.getElementById('root');
    const noteEl = document.getElementById('note');
    const list = document.getElementById('list');
    const rowHeight = 22;

    let state = { cwd: '', entries: [], index: 0, showHidden: false, error: '', canGoRoot: false };
    let prefix = '';
    let prefixTimer = 0;
    let prefixArmed = false;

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

    function paintSelection() {
      const rows = list.children;
      for (let i = 0; i < rows.length; i++) {
        rows[i].classList.toggle('selected', i === state.index);
      }
      const selected = rows[state.index];
      if (!selected) {
        return;
      }
      const top = selected.offsetTop;
      const bottom = top + selected.offsetHeight;
      if (top < list.scrollTop) {
        list.scrollTop = top;
      } else if (bottom > list.scrollTop + list.clientHeight) {
        list.scrollTop = bottom - list.clientHeight;
      }
    }

    function render() {
      const hiddenMark = state.showHidden ? '  .*' : '';
      pathEl.textContent = (state.cwd || '') + hiddenMark;
      pathEl.title = state.cwd || '';
      rootButton.disabled = !state.canGoRoot;

      if (state.error) {
        noteEl.hidden = false;
        noteEl.textContent = state.error;
      } else if (state.entries.length === 0 || (state.entries.length === 1 && state.entries[0].kind === 'parent')) {
        noteEl.hidden = false;
        noteEl.textContent = '空目录';
      } else {
        noteEl.hidden = true;
        noteEl.textContent = '';
      }

      const fragment = document.createDocumentFragment();
      state.entries.forEach(function (entry, index) {
        const row = document.createElement('div');
        row.className = 'row' + (isDir(entry.kind) ? ' dir' : '') + (index === state.index ? ' selected' : '');
        row.textContent = label(entry);
        row.title = entry.name;
        row.addEventListener('click', function () {
          vscode.postMessage({ type: 'select', index: index });
        });
        row.addEventListener('dblclick', function () {
          vscode.postMessage({ type: 'activate', index: index });
        });
        fragment.appendChild(row);
      });
      list.replaceChildren(fragment);
      list.scrollTop = state.index * rowHeight;
    }

    function pageSize() {
      return Math.max(1, Math.floor(list.clientHeight / rowHeight) - 1);
    }

    function clearPrefix() {
      prefix = '';
      prefixArmed = false;
      clearTimeout(prefixTimer);
    }

    function sendJump() {
      const pending = prefix;
      prefixArmed = false;
      prefix = '';
      clearTimeout(prefixTimer);
      if (pending) {
        vscode.postMessage({ type: 'jump', prefix: pending });
      }
    }

    function armPrefix(text) {
      prefix += text;
      prefixArmed = true;
      clearTimeout(prefixTimer);
      if (prefix === 'g') {
        prefixTimer = setTimeout(sendJump, 200);
        return;
      }
      vscode.postMessage({ type: 'jump', prefix: prefix });
      prefixTimer = setTimeout(function () {
        prefix = '';
        prefixArmed = false;
      }, 500);
    }

    function claimFocus() {
      if (!document.hasFocus()) {
        return;
      }
      document.body.classList.add('focused');
      list.focus();
      vscode.postMessage({ type: 'focus' });
    }

    window.addEventListener('message', function (event) {
      const message = event.data;
      if (!message) {
        return;
      }
      if (message.type === 'claimFocus') {
        claimFocus();
        return;
      }
      if (message.type === 'cursor') {
        state.index = message.index;
        paintSelection();
        return;
      }
      if (message.type === 'state' && message.entries) {
        state = message;
        render();
      }
    });

    window.addEventListener('focus', function () {
      claimFocus();
    });
    window.addEventListener('blur', function () {
      document.body.classList.remove('focused');
      vscode.postMessage({ type: 'blur' });
    });

    document.addEventListener('keydown', function (event) {
      if (event.metaKey || event.ctrlKey || event.altKey || event.isComposing) {
        return;
      }
      const key = event.key;
      if (key === 'ArrowUp' || key === 'k') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'move', delta: -1 });
        return;
      }
      if (key === 'ArrowDown' || key === 'j') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'move', delta: 1 });
        return;
      }
      if (key === 'ArrowLeft' || key === 'h') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'parent' });
        return;
      }
      if (key === 'ArrowRight' || key === 'l' || key === 'Enter') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'activate' });
        return;
      }
      if (key === '.') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'toggleHidden' });
        return;
      }
      if (key === 'PageUp' || key === 'K') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'move', delta: -pageSize() });
        return;
      }
      if (key === 'PageDown' || key === 'J') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'move', delta: pageSize() });
        return;
      }
      if (key === 'Home') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'home' });
        return;
      }
      if (key === 'End' || key === 'G') {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'end' });
        return;
      }
      if (key === 'g') {
        event.preventDefault();
        if (prefix === 'g' && prefixArmed) {
          clearPrefix();
          vscode.postMessage({ type: 'home' });
          return;
        }
        armPrefix('g');
        return;
      }
      if (key === 'u' && !prefix) {
        event.preventDefault();
        clearPrefix();
        vscode.postMessage({ type: 'terminal' });
        return;
      }
      if (key.length === 1 && key !== ' ') {
        event.preventDefault();
        if (prefixArmed) {
          clearTimeout(prefixTimer);
          prefixArmed = false;
        }
        armPrefix(key);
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

    rootButton.addEventListener('click', function () {
      if (rootButton.disabled) {
        return;
      }
      vscode.postMessage({ type: 'workspaceRoot' });
    });

    vscode.postMessage({ type: 'ready' });
    claimFocus();
  </script>
</body>
</html>`;
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}
