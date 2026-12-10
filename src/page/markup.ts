import { messages } from '../messages';

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function pageBody(initialPath: string): string {
  const path = escapeHtml(initialPath);
  return `  <div id="header">
    <div id="path" title="${path}">${path}</div>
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
  <input id="query" type="text" spellcheck="false" autocomplete="off" placeholder="${escapeHtml(messages.filter)}" aria-label="${escapeHtml(messages.filter)}" />`;
}
