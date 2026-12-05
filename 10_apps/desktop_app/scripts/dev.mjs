import { spawn, execFileSync } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const DEV_URL = 'http://127.0.0.1:5173';
const rootDir = process.cwd();
const tscBin = path.join(rootDir, 'node_modules/typescript/bin/tsc');
const viteBin = path.join(rootDir, 'node_modules/vite/bin/vite.js');

function waitForServer(url, timeoutMs = 30000) {
  const started = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        if (res.statusCode && res.statusCode < 500) {
          resolve();
        } else {
          retry();
        }
      });
      req.on('error', retry);
      req.setTimeout(1500, () => {
        req.destroy();
        retry();
      });
    };
    const retry = () => {
      if (Date.now() - started > timeoutMs) {
        reject(new Error(`Timed out waiting for Vite dev server at ${url}`));
      } else {
        setTimeout(check, 300);
      }
    };
    check();
  });
}

// Initial build of Electron main + preload
execFileSync(process.execPath, [tscBin, '-p', 'tsconfig.main.json'], {
  cwd: rootDir,
  stdio: 'inherit',
});

const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const tscWatch = spawn(
  process.execPath,
  [tscBin, '-p', 'tsconfig.main.json', '--watch', '--preserveWatchOutput'],
  { cwd: rootDir, env: cleanEnv, stdio: 'inherit' }
);

const viteProc = spawn(
  process.execPath,
  [viteBin, '--host', '127.0.0.1', '--port', '5173', '--strictPort'],
  { cwd: rootDir, env: cleanEnv, stdio: 'inherit' }
);

let electronProc = null;

function shutdown(code = 0) {
  if (electronProc && !electronProc.killed) electronProc.kill();
  if (viteProc && !viteProc.killed) viteProc.kill();
  if (tscWatch && !tscWatch.killed) tscWatch.kill();
  process.exit(code);
}

process.on('SIGINT', () => shutdown(0));
process.on('SIGTERM', () => shutdown(0));

try {
  await waitForServer(DEV_URL);
  electronProc = spawn(electronPath, [path.join(rootDir, 'dist-electron/main/index.js')], {
    cwd: rootDir,
    env: { ...cleanEnv, VITE_DEV_SERVER_URL: DEV_URL },
    stdio: 'inherit',
  });
  electronProc.on('exit', (code) => shutdown(code ?? 0));
} catch (err) {
  console.error(err);
  shutdown(1);
}
