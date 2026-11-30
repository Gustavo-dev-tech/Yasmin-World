// Mede a velocidade real do corpo do jogador (mesma física do jogo) e lista as animações dos GLB.
// Saída: tests/speed.txt
import fs from 'node:fs';
import path from 'node:path';
import * as CANNON from 'cannon-es';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../..');
const out = [];

function measure(speed, fps) {
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  const mat = new CANNON.Material('d');
  world.defaultContactMaterial = new CANNON.ContactMaterial(mat, mat, { friction: 0.2, restitution: 0.05 });
  const ground = new CANNON.Body({ mass: 0, material: mat });
  ground.addShape(new CANNON.Plane());
  ground.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  world.addBody(ground);
  const r = 0.48, h = 1.75 - r * 2;
  const body = new CANNON.Body({ mass: 70, fixedRotation: true, linearDamping: 0.9, material: mat, position: new CANNON.Vec3(0, 1.75 / 2, 0) });
  body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(0, h / 2, 0));
  body.addShape(new CANNON.Cylinder(r, r, h, 16));
  body.addShape(new CANNON.Sphere(r), new CANNON.Vec3(0, -h / 2, 0));
  world.addBody(body);
  const dt = 1 / fps;
  for (let i = 0; i < fps * 3; i++) { world.step(1 / 60, dt, 10); body.velocity.x = speed; body.velocity.z = 0; }
  const x0 = body.position.x;
  for (let i = 0; i < fps * 2; i++) { world.step(1 / 60, dt, 10); body.velocity.x = speed; body.velocity.z = 0; }
  return (body.position.x - x0) / 2;
}
for (const fps of [60, 30, 9]) {
  out.push(`fps ${fps}: andar (90) = ${measure(90, fps).toFixed(1)} m/s · correr (162) = ${measure(162, fps).toFixed(1)} m/s`);
}

// animações dentro de GLBs (lê só o JSON do glTF)
function clips(file) {
  const buf = fs.readFileSync(path.join(root, file));
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
  return (json.animations || []).map((a) => {
    let maxT = 0;
    for (const ch of a.channels) {
      const acc = json.accessors[a.samplers[ch.sampler].input];
      if (acc.max) maxT = Math.max(maxT, acc.max[0]);
    }
    return `${a.name} (${maxT.toFixed(2)} s, ${a.channels.length} canais)`;
  });
}
for (const f of ['assets/models/personagens/garota_animada.glb', 'assets/animacoes/locomocao/anim_run.glb',
  'assets/animacoes/locomocao/anim_dwarf.glb', 'assets/animacoes/locomocao/anim_dwarf2.glb', 'assets/animacoes/locomocao/anim_dwarf4.glb',
  'assets/models/personagens/garota.glb', 'assets/models/personagens/gustavo.glb']) {
  try { out.push(`${f}: ${clips(f).join(' | ') || '(sem animações)'}`); } catch (e) { out.push(`${f}: erro ${e.message}`); }
}
// nomes dos ossos do braço (garota.glb)
try {
  const buf = fs.readFileSync(path.join(root, 'assets/models/personagens/garota.glb'));
  const len = buf.readUInt32LE(12);
  const json = JSON.parse(buf.subarray(20, 20 + len).toString('utf8'));
  const names = (json.nodes || []).map((n) => n.name || '').filter((n) => /arm|hand|spine|shoulder|neck|head|hips/i.test(n));
  out.push('ossos garota: ' + names.join(', '));
} catch (e) { out.push('ossos: erro ' + e.message); }
fs.writeFileSync(path.join(root, 'tests/speed.txt'), out.join('\n') + '\n');
