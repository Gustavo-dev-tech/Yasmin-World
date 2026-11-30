// Testa TODAS as animações do projeto no esqueleto da Yasmin (garota.glb): carrega cada arquivo
// (GLB e FBX), redireciona para os ossos dela (CharacterAnimator) e mede a pose em vários
// instantes: em pé? cabeça acima do quadril? pés no chão? Grava tests/probe_anim.txt
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { FBXLoader } from 'three/addons/loaders/FBXLoader.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const out = [];
const OUT = process.argv[3] || 'probe_anim.txt';
const log = (...a) => { out.push(a.join(' ')); fs.writeFileSync(path.join(here, OUT), out.join('\n')); };
process.on('uncaughtException', (e) => { log('FALHA', e && e.stack); process.exit(1); });
process.on('unhandledRejection', (e) => { log('FALHA (promessa)', e && e.stack); process.exit(1); });
const origWarn = console.warn, origErr = console.error;
console.warn = () => {}; console.error = () => {};
const buf = (p) => { const b = fs.readFileSync(path.join(root, p)); return b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength); };
globalThis.self = globalThis;
// sem texturas no Node (só ossos e animações interessam)
const gltf = (p) => new Promise((res, rej) => {
  const L = new GLTFLoader();
  L.register(() => ({ name: 'sem_textura', loadTexture: () => Promise.resolve(null) }));
  L.parse(buf(p), '', res, rej);
});
const fbx = (p) => new FBXLoader().parse(buf(p), '');

try {
  const { CharacterAnimator, normalizeBoneName } = await import('../src/player/CharacterAnimator.js');
  const g = await gltf('assets/models/personagens/garota.glb');
  const model = g.scene;
  const bones = [];
  model.traverse((o) => { if (o.isBone) bones.push(o); });
  log(`Yasmin (garota.glb): ${bones.length} ossos · exemplo: ${bones.slice(0, 4).map((b) => b.name).join(', ')} · clipes embutidos: ${g.animations.length}`);
  const find = (k) => bones.find((b) => normalizeBoneName(b.name) === k);
  const B = { hips: find('hips'), head: find('head'), lf: find('leftfoot'), rf: find('rightfoot'), lh: find('lefthand'), rh: find('righthand') };
  log('ossos-chave: ' + Object.entries(B).map(([k, v]) => `${k}=${v ? v.name : 'FALTA'}`).join(' '));
  const group = new THREE.Group(); group.add(model);
  const anim = new CharacterAnimator(null);
  anim.bindModel(model);
  model.updateMatrixWorld(true);
  const W = (b) => b.getWorldPosition(new THREE.Vector3());
  const rest = { head: W(B.head), hips: W(B.hips), lf: W(B.lf) };
  const H = rest.head.y - Math.min(rest.lf.y, W(B.rf).y);
  log(`repouso: altura cabeça-pé ${H.toFixed(3)} (unidades do modelo) · quadril y ${rest.hips.y.toFixed(3)} · hipsLocal ${B.hips.position.toArray().map((v) => v.toFixed(3)).join(',')}`);

  const files = [];
  const walk = (d) => { for (const f of fs.readdirSync(path.join(root, d))) { const p = path.join(d, f); if (fs.statSync(path.join(root, p)).isDirectory()) walk(p); else if (/\.(glb|fbx)$/i.test(f)) files.push(p.replace(/\\/g, '/')); } };
  walk('assets/animacoes'); walk('assets/Animações FBX');
  files.push('assets/models/personagens/garota_animada.glb');
  const stairs = 'assets/animacoes/locomocao/stairs';
  if (fs.existsSync(path.join(root, stairs))) files.push(stairs);

  const only = process.argv[2] ? new RegExp(process.argv[2], 'i') : null;
  for (const f of files) {
    if (only && !only.test(f)) continue;
    let clips = [];
    let kind = '';
    try {
      const head4 = Buffer.from(buf(f).slice(0, 20)).toString('latin1');
      if (/^glTF/.test(head4)) { kind = 'GLB'; clips = (await gltf(f)).animations; }
      else if (/Kaydara FBX/.test(head4) || /\.fbx$/i.test(f)) { kind = 'FBX'; clips = fbx(f).animations; }
      else { log(`\n### ${f}\n  formato desconhecido (começa com "${head4.replace(/[^\x20-\x7e]/g, '.')}")`); continue; }
    } catch (e) { log(`\n### ${f}\n  ERRO ao abrir: ${e.message}`); continue; }
    log(`\n### ${f} [${kind}] · ${clips.length} clipe(s)`);
    for (const clip of clips) {
      const tracks = clip.tracks.length;
      const rc = anim._retargetClip(clip, anim.boneMap);
      const matched = rc.tracks.length;
      const hipPos = clip.tracks.find((t) => /hips/i.test(t.name) && t.name.endsWith('.position'));
      const unit = hipPos ? hipPos.values[1] / B.hips.position.y : null;
      const travel = hipPos ? Math.hypot(hipPos.values[hipPos.values.length - 3] - hipPos.values[0], hipPos.values[hipPos.values.length - 1] - hipPos.values[2]) : 0;
      // testa com e sem a correção de 90° do quadril
      const evalPose = (useCorr) => {
        const saved = anim._applyHipsRotationCorrection;
        if (!useCorr) anim._applyHipsRotationCorrection = (t) => t;
        const c2 = anim._retargetClip(clip, anim.boneMap);
        anim._applyHipsRotationCorrection = saved;
        const mixer = new THREE.AnimationMixer(model);
        const act = mixer.clipAction(c2); act.play();
        const res = [];
        for (const k of [0, 0.25, 0.5, 0.75, 0.98]) {
          mixer.setTime(clip.duration * k);
          model.updateMatrixWorld(true);
          const hd = W(B.head), hp = W(B.hips), lf = W(B.lf), rf = W(B.rf);
          const up = hd.clone().sub(hp).normalize().y;
          res.push({ up, headH: (hd.y - Math.min(lf.y, rf.y)) / H, feetBelow: (hp.y - Math.min(lf.y, rf.y)) / H });
        }
        act.stop(); mixer.uncacheRoot(model);
        // volta ao repouso
        for (const [b, q] of anim.bindPose) b.quaternion.copy(q);
        for (const [b, p] of anim.bindPositions) b.position.copy(p);
        return res;
      };
      const a = evalPose(true), b = evalPose(false);
      const fmt = (r) => r.map((x) => `up${x.up.toFixed(2)}/h${x.headH.toFixed(2)}`).join(' ');
      const score = (r) => r.reduce((s, x) => s + x.up, 0) / r.length;
      log(`  "${clip.name}" ${clip.duration.toFixed(2)} s · trilhas ${matched}/${tracks} casam com a Yasmin · unidade do quadril ×${unit ? unit.toFixed(2) : '?'} · deslocamento ${travel.toFixed(1)}`);
      log(`    com correção 90°: ${fmt(a)} (média up ${score(a).toFixed(2)})`);
      log(`    sem correção    : ${fmt(b)} (média up ${score(b).toFixed(2)})`);
      log(`    => ${score(a) > score(b) + 0.2 ? 'PRECISA da correção' : score(b) > score(a) + 0.2 ? 'NÃO deve ter correção' : 'tanto faz (pose deitada/girando?)'}`);
    }
  }
  log('\nFIM');
} catch (e) { log('ERRO', e.stack); }
console.warn = origWarn; console.error = origErr;
setTimeout(() => process.exit(0), 200);
