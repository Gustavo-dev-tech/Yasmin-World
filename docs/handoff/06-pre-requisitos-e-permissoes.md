# 06 - Pré-requisitos e permissões

## Stack
Three.js (ES Modules, GLTFLoader), cannon-es, lil-gui (import dinâmico). Servidor local: Live Server em `http://localhost:5500`. Versões exatas: ver `index.html` (import map).

## Navegador e hardware
- Teste com controle Xbox Bluetooth no **Microsoft Edge**. No Chrome do usuário a Gamepad API não detectou o controle.
- Clique na janela e aperte um botão (A ou D-Pad) para o controle "acordar".
- Não testar em Modo de Economia de Bateria (cai para ~10 FPS).
- Não carregar com a aba minimizada. O `main.js` agora ignora frames com janela 0x0, mas recarregar maximizada continua sendo o mais seguro.

## Permissões futuras
Microfone para o `TaxiSystem.js` (Web Speech API, `pt-BR`): exige contexto seguro (`https://` ou `http://localhost`) e permissão do usuário. Ainda não verificado no projeto.
