// Sonda do helicóptero (sem cidade): decola, pára no ar, anda para a frente, pousa. Saída: tests/probe_heli.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';

const here = path.dirname(fileURLToPath(import.meta.url));
const out = [];
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, 'probe_heli.txt'), out.join('\n') + '\n'); };
try {
  const { VehicleSystem } = await import('../src/world/vehicles/VehicleSystem.js');
  const scene = new THREE.Scene();
  const player = { group: new THREE.Group(), body: null, height: 1.75, animator: null, model: null, ready: true };
  const input = { keys: { w: false, s: false, a: false, d: false, shift: false }, joystick: { x: 0, y: 0 }, getMovement: () => ({ forward: 0, right: 0 }), getGamepad: () => null };
  const orbitCamera = { yaw: Math.PI, distance: 8, facingYaw() { return Math.atan2(-Math.sin(this.yaw), -Math.cos(this.yaw)); } };
  const vs = new VehicleSystem({ scene, player, input, orbitCamera });
  vs.trafficTarget = 0; vs.parkedTarget = 0;
  const v = vs.spawn('heli', 0, 0, 0, { role: 'parked', keep: true });
  log('heli', v ? `ok tipo=${v.type} L=${v.T.L} rotores=${vs.renderer.types.heli.nWheels}` : 'NÃO NASCEU');
  vs.current = v; vs.state = 'driving'; vs.seq = { phase: 'drive', t: 0 };
  const step = (sec) => { for (let i = 0; i < sec * 30; i++) vs.update(1 / 30, {}); };
  step(1);
  log(`1 s parado: rotor=${v.rotorSpeed.toFixed(2)} y=${v.y.toFixed(2)}`);
  input.keys.w = true; step(5); input.keys.w = false;
  log(`5 s subindo: rotor=${v.rotorSpeed.toFixed(2)} y=${v.y.toFixed(2)} vy=${v.vy.toFixed(2)} landed=${v.landed}`);
  const y0 = v.y; step(3);
  log(`3 s pairando: y=${v.y.toFixed(2)} (variação ${(v.y - y0).toFixed(2)})`);
  input.keys.shift = true; step(4); input.keys.shift = false;
  log(`4 s para a frente: x=${v.x.toFixed(1)} z=${v.z.toFixed(1)} vel=${(Math.hypot(v.vx, v.vz) * 3.6).toFixed(0)} km/h yaw=${v.yaw.toFixed(2)} pitch=${v.pitch.toFixed(2)}`);
  orbitCamera.yaw = Math.PI / 2; step(3);
  log(`virou para a câmera: yaw=${v.yaw.toFixed(2)} (alvo ${orbitCamera.facingYaw().toFixed(2)})`);
  vs._keys.space = true; step(3); vs._keys.space = false;
  log(`freio no ar: vel=${(Math.hypot(v.vx, v.vz) * 3.6).toFixed(0)} km/h`);
  input.keys.s = true; let t = 0; while (!v.landed && t < 20) { step(0.5); t += 0.5; } input.keys.s = false;
  log(`desceu e pousou em ${t.toFixed(1)} s: y=${v.y.toFixed(2)} landed=${v.landed} vida=${v.health.hp.toFixed(0)} burnt=${v.burnt}`);
  log('exit fase:', vs.requestExit() ? vs.seq.phase : 'falhou');
  log('FIM');
} catch (e) { log('ERRO', e.stack); }
