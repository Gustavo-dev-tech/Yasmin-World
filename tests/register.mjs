// Faz os imports "nus" do jogo (three, cannon-es, lil-gui) resolverem para tests/node_modules,
// como o importmap do index.html faz no navegador. Uso: node --import ./register.mjs ...
import { registerHooks } from 'node:module';
import { pathToFileURL } from 'node:url';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const here = path.dirname(fileURLToPath(import.meta.url));
const nm = (p) => pathToFileURL(path.join(here, 'node_modules', p)).href;

registerHooks({
  resolve(specifier, context, nextResolve) {
    if (specifier === 'three') return { url: nm('three/build/three.module.js'), shortCircuit: true };
    if (specifier.startsWith('three/addons/')) {
      return { url: nm('three/examples/jsm/' + specifier.slice('three/addons/'.length)), shortCircuit: true };
    }
    if (specifier === 'cannon-es') return { url: nm('cannon-es/dist/cannon-es.js'), shortCircuit: true };
    if (specifier === 'lil-gui') return { url: nm('lil-gui/dist/lil-gui.esm.js'), shortCircuit: true };
    return nextResolve(specifier, context);
  },
});
