import { spawn } from 'node:child_process';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');

const cleanEnv = { ...process.env };
delete cleanEnv.ELECTRON_RUN_AS_NODE;

const proc = spawn(electronPath, [path.join(process.cwd(), 'dist-electron/main/index.js')], {
  cwd: process.cwd(),
  env: cleanEnv,
  stdio: 'inherit',
});

proc.on('exit', (code) => process.exit(code ?? 0));
