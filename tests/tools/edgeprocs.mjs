// Lista (e com "kill" encerra) só os Edge headless dos perfis de teste yasmin-edge-shots*. Saída: tests/edgeprocs.txt
import { execSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const file = path.join(here, '..', 'edgeprocs.txt');
const ps = `Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | Where-Object { $_.CommandLine -like '*yasmin-edge-shots*' } | ForEach-Object { '' + $_.ProcessId + ' ' + (($_.CommandLine -split 'user-data-dir=')[1] -split ' ')[0] }`;
let out = '';
try { out = execSync(`powershell -NoProfile -Command "${ps.replace(/"/g, '\\"')}"`, { encoding: 'utf8' }); } catch (e) { out = 'ERRO ' + e.message; }
const lines = out.split(/\r?\n/).filter(Boolean);
let msg = `processos: ${lines.length}\n${lines.join('\n')}\n`;
if (process.argv[2] === 'kill') {
  for (const l of lines) {
    const pid = Number(l.split(' ')[0]);
    if (pid > 0) { try { process.kill(pid); msg += `encerrado ${pid}\n`; } catch (e) { msg += `falhou ${pid}: ${e.message}\n`; } }
  }
}
fs.writeFileSync(file, msg);
