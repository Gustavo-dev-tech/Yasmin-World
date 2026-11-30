// Roda logic.test.mjs e grava o relatório em tests/result.txt (UTF-8). Uso: node run-tests.mjs
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const r = spawnSync(process.execPath, ['--import', './register.mjs', '--test', '--test-reporter=spec', 'logic.test.mjs'], {
  cwd: here, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024,
});
fs.writeFileSync(path.join(here, 'result.txt'), `${r.stdout || ''}\n${r.stderr || ''}\nEXIT ${r.status}\n`, 'utf8');
process.exit(r.status ?? 1);
