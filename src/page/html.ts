import { readFileSync } from 'fs';
import { join } from 'path';
import type { KeyMap } from '../protocol';
import { pageBody } from './markup';

function createNonce(): string {
  const alphabet = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  let value = '';
  for (let i = 0; i < 32; i++) {
    value += alphabet[Math.floor(Math.random() * alphabet.length)];
  }
  return value;
}

export function getWebviewHtml(initialPath = '', keys: KeyMap): string {
  const nonce = createNonce();
  const keyJson = embedJson(keys);
  const pageStyle = readFileSync(join(__dirname, 'style.css'), 'utf8');
  const script = readFileSync(join(__dirname, '..', 'page.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}';" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>FileWander</title>
  <style>
${pageStyle}
  </style>
</head>
<body>
${pageBody(initialPath)}
  <script nonce="${nonce}">
    var filewanderKeys = ${keyJson};
${script}
  </script>
</body>
</html>`;
}

function embedJson(value: unknown): string {
  return JSON.stringify(value).replace(/</g, '\\u003c');
}
