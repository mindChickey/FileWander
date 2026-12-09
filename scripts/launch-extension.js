const { spawn } = require('child_process');
const path = require('path');

const root = path.resolve(__dirname, '..');
const env = { ...process.env };
for (const key of Object.keys(env)) {
  if (key.startsWith('NODE_') || key.startsWith('VSCODE_INSPECT') || key === 'ELECTRON_RUN_AS_NODE') {
    delete env[key];
  }
}

const child = spawn(
  'cursor',
  ['--new-window', `--extensionDevelopmentPath=${root}`, root],
  { detached: true, stdio: 'ignore', env },
);
child.unref();
