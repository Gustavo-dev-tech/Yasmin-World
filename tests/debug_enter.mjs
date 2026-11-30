// Depuração: posição do jogador quadro a quadro ao entrar num carro (sem GPU).
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import * as CANNON from 'cannon-es';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'debug_enter.txt'), out.join('\n') + '\n'); };
try {
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const world = new CANNON.World();
  const body = new CANNON.Body({ mass: 70 }); body.addShape(new CANNON.Sphere(0.45)); world.addBody(body);
  const player = {
    group: new THREE.Group(), body, ready: true, height: 1.75, model: null, animator: null, _input: [0, 0, 0],
    setInput(f, r, cy) { this._input = [f, r, cy]; },
    placeAt(px, py, pz) { this.group.position.set(px, py, pz); body.position.set(px, py + 0.9, pz); },
    triggerFall() {},
  };
  const npcs = { npcs: [], adopt: () => ({}), reportThreat() {}, damageNPC() {} };
  const vs = new VehicleSystem({ scene: new THREE.Scene(), physics: { world }, city: null, player, npcs, orbitCamera: { yaw: 0, pitch: 0.3, distance: 8 } });
  vs.setDensity(0, 0);
  const v = vs.spawn('sedan', 0, 0, 0, { role: 'traffic', driver: true });
  const lane = vs.graph.roadLanes.find((l) => l.len > 40 && Math.hypot(l.pts[0][0], l.pts[0][1]) < 160);
  vs.ai.place(v, lane, 20, 0);
  player.placeAt(v.x + 3, 0, v.z + 3);
  vs.update(1 / 30, {});
  const start = new THREE.Vector3(v.T.entry[0] + 1.2, 0, v.T.entry[2] + 1.5).applyMatrix4(v.matrix);
  player.placeAt(start.x, 0, start.z);
  log('carro', v.x.toFixed(2), v.z.toFixed(2), 'yaw', v.yaw.toFixed(2), 'jogador', start.x.toFixed(2), start.z.toFixed(2));
  log('use', vs.handleUse({}));
  let prev = player.group.position.clone();
  for (let f = 0; f < 30 * 7 && vs.state !== 'driving'; f++) {
    if (vs.walkingToCar) {
      const [fw, r, cy] = player._input;
      const dx = -fw * Math.sin(cy) + r * Math.cos(cy), dz = -fw * Math.cos(cy) - r * Math.sin(cy);
      const l = Math.hypot(dx, dz);
      if (l > 1e-6) { player.group.position.x += (dx / l) * 1.75 / 30; player.group.position.z += (dz / l) * 1.75 / 30; }
    }
    vs.update(1 / 30, {});
    const p = player.group.position;
    const step = p.distanceTo(prev);
    log(f, vs.state, vs.seq && vs.seq.phase, 'p', p.x.toFixed(2), p.z.toFixed(2), 'passo', step.toFixed(3), 'carro', v.x.toFixed(2), v.z.toFixed(2), 'v', v.speed.toFixed(2));
    prev = p.clone();
  }
} catch (e) { log('ERRO', e.stack); }
