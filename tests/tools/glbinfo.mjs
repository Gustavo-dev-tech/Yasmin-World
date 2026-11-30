// Uso: node tools/glbinfo.mjs <arquivo.glb>  -> resumo em tests/glbinfo.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const file = path.join(root, process.argv[2]);
const buf = fs.readFileSync(file);
const len = buf.readUInt32LE(12);
const json = JSON.parse(buf.slice(20, 20 + len).toString('utf8'));
const out = [];
out.push(`arquivo: ${process.argv[2]} (${(buf.length / 1024).toFixed(0)} KB)`);
out.push(`nodes: ${json.nodes?.length} meshes: ${json.meshes?.length} skins: ${json.skins?.length || 0} materials: ${json.materials?.length}`);
(json.meshes || []).forEach((m, i) => {
  const prims = m.primitives.map((p) => {
    const acc = json.accessors[p.attributes.POSITION];
    return `${acc.count} verts, attrs=${Object.keys(p.attributes).join('/')}${p.targets ? ` morphs=${p.targets.length}` : ''}`;
  });
  out.push(`mesh ${i} "${m.name}": ${prims.join(' | ')}`);
});
(json.nodes || []).forEach((n, i) => out.push(`node ${i} "${n.name}" mesh=${n.mesh ?? '-'} skin=${n.skin ?? '-'} children=${(n.children || []).join(',')} t=${JSON.stringify(n.translation || [])} s=${JSON.stringify(n.scale || [])}`));
(json.animations || []).forEach((a, i) => {
  const paths = {};
  for (const c of a.channels) paths[c.target.path] = (paths[c.target.path] || 0) + 1;
  const sampler = a.samplers[0];
  const acc = json.accessors[sampler.input];
  out.push(`anim ${i} "${a.name}": canais=${JSON.stringify(paths)} duração=${acc.max?.[0]}s alvos=${[...new Set(a.channels.map((c) => c.target.node))].join(',')}`);
});
fs.writeFileSync(path.join(root, 'tests', 'glbinfo.txt'), out.join('\n'), 'utf8');
