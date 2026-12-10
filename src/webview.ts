import { readFileSync } from 'fs';
import { join } from 'path';
import { pageBody } from './page/markup';
import type { KeyMap } from './protocol';

export function getWebviewHtml(nonce: string, initialPath = '', keys: KeyMap): string {
  const keyJson = embedJson(keys);
  const pageStyle = readFileSync(join(__dirname, 'page', 'style.css'), 'utf8');
  const script = readFileSync(join(__dirname, 'page.js'), 'utf8').replace(/<\/script/gi, '<\\/script');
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
