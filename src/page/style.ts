export const pageStyle = `    html, body {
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
      border-bottom: 2px solid var(--vscode-sideBarSectionHeader-border, transparent);
    }
    body.focused:has(#list:focus) #header {
      border-bottom-color: var(--vscode-focusBorder);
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
`;
