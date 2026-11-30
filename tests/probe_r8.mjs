// Sonda da Rodada 8 (queda curta): grava tests/probe_r8.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as CANNON from 'cannon-es';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_r8.txt'), out.join('\n')); };
try {
  const { Freefall } = await import('../src/player/Freefall.js');
  const world = new CANNON.World({ gravity: new CANNON.Vec3(0, -9.82, 0) });
  const ground = new CANNON.Body({ mass: 0 });
  ground.addShape(new CANNON.Plane());
  ground.quaternion.setFromAxisAngle(new CANNON.Vec3(1, 0, 0), -Math.PI / 2);
  world.addBody(ground);
  const body = new CANNON.Body({ mass: 70, fixedRotation: true, linearDamping: 0.9 });
  body.addShape(new CANNON.Sphere(0.48), new CANNON.Vec3(0, -0.395, 0));
  body.addShape(new CANNON.Sphere(0.48), new CANNON.Vec3(0, 0.395, 0));
  body.position.set(0, 1.2 + 0.875, 0);
  world.addBody(body);
  const c = {
    body, physics: { world }, height: 1.75, group: new THREE.Group(), model: new THREE.Group(), velocity: new THREE.Vector3(),
    _wantVel: { active: true }, fell: 0, triggerFall() { this.fell++; },
    animator: { actions: {}, fadeTo() {}, update() {}, resumeState() {}, isSpecialActionPlaying: false, isStunned: false },
  };
  c.fall = new Freefall(c);
  log('h0', c.fall.heightAboveGround(40).toFixed(3));
  for (let i = 0; i < 90; i++) {
    world.step(1 / 60);
    const on0 = c.fall.on;
    c.fall.update(1 / 60);
    if (i % 3 === 0 || c.fall.on !== on0) log(i, 'y', body.position.y.toFixed(3), 'vy', body.velocity.y.toFixed(2), 'h', c.fall.heightAboveGround(40).toFixed(3), 'on', c.fall.on, 'falls', c.fall.stats.falls);
  }
} catch (e) { log('ERRO', e.stack); }
log('FIM');
