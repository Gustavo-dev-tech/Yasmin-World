// Quem está rodando? (node/msedge de teste e portas 57xx/94xx) -> tests/who.txt
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
let out = '';
const run = (c) => { try { return execSync(c, { encoding: 'utf8' }); } catch (e) { return 'ERRO ' + e.message; } };
out += run('netstat -ano -p tcp | findstr /R ":57[0-9][0-9] :94[0-9][0-9]"');
out += '\n---\n' + run(`powershell -NoProfile -Command "Get-CimInstance Win32_Process -Filter \\"Name='node.exe'\\" | ForEach-Object { '' + $_.ProcessId + ' ' + $_.CommandLine }"`);
out += '\n---\n' + new Date().toISOString();
fs.writeFileSync(path.join(here, '..', 'who.txt'), out);
