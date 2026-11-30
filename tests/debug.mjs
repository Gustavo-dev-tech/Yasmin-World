import fs from 'node:fs';
const src = fs.readFileSync('node_modules/three/build/three.module.js', 'utf8').split('\n');
const out = [];
const i = src.findIndex((l) => l.startsWith('class InstancedMesh extends Mesh'));
out.push(src.slice(i, i + 40).join('\n'));
const j = src.findIndex((l, k) => k > 30300 && /morphtargets\.update/.test(l));
out.push('=====', src.slice(j - 12, j + 3).join('\n'));
fs.writeFileSync('debug.txt', out.join('\n'));
