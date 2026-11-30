// Uso: node run-capture.mjs <script.mjs> [args...]  -> grava stdout/stderr em tests/capture.txt
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const [script, ...args] = process.argv.slice(2);
const r = spawnSync(process.execPath, [script, ...args], { cwd: here, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
fs.writeFileSync(path.join(here, 'capture.txt'), `${r.stdout || ''}\n${r.stderr || ''}\nEXIT ${r.status} ${r.error || ''}\n`, 'utf8');
