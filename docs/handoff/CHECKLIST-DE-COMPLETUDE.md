# Checklist de completude

| Item | Status |
|---|---|
| 00 a 12 salvos em `docs/handoff/` | Feito |
| P0.1 Auditoria dos arquivos reais | Feito |
| P0.2 Terreno uniforme (`uWorldHalf`, oceano `base - 3.6`) | Feito e testado |
| P0.3 19 overrides das árvores + trava anti-split | Feito e testado |
| P1.1 Otimizações (fbm, sync localizado, marcadores, sombras, proxy, água) | Feito e testado |
| P1.2 Proteção contra 0x0 | Feito e testado |
| P1.3 `scaleY`, favicon, píer/armazéns na costa | Feito e testado |
| Junções da rotatória (radial, meio-fio, dê a preferência, ilha) | Feito, testado e visto em screenshot |
| Cidade em grade, heightfield, lago/rio/pontes, placas, faixas, moto no chão | Feito, testado e visto em screenshot |
| Postes realistas com luz real à noite | Feito, testado e visto em screenshot |
| GPS + radar + mapa (M) + POIs com prompts | Feito, testado e visto em screenshot |
| Casas: porta no vão central, telhado assentado | Feito, testado e visto em screenshot |
| Prédios novos (pódio, torre, platibanda) | Feito, testado e visto em screenshot |
| Árvores da cidade com o GLB animado | Feito, testado e visto em screenshot |
| NPCs inteligentes (+ IA local opcional) | Feito e testado; IA com Ollama não testada |
| Armas estilo GTA, NPCs fogem | Feito e testado (lógica); falta jogar à mão |
| Contador de FPS | Feito e visto em screenshot |
| Loja real com atendente, balcão, caixa e compra | Feito, testado e visto em screenshot |
| `docs/MUDANCAS.md`, `docs/PROJETO-COMPLETO.md`, `docs/EXECUTAVEL.md` | Feito |
| Backup de `src/` em `src_backup/` | Feito |
| Testes automatizados (`tests/`) | 41/41 passando |
| Rodada 5: loading real, menu, modos gráficos, pausa com mapa/GPS, radar em veículos, mais NPCs, PARE | Feito, testado e visto em screenshot |
| Rodada 6: tela de personagem, nascer no chão, sem memórias, PARE reta, loja AURA, ARSENAL | Feito, testado e visto em screenshot |
| Rodada 6: 8 armas, dano em todos (NPC, coelho, cachorro, dragão), vida GTA IV, morte | Feito e testado; visto em screenshot (anel, roda, tiro) |
| Rodada 6: câmera no ombro, roda TAB câmera lenta P&B, calibração F8, Blender | Feito e testado; câmera conferida no navegador |
| Rodada 6: velocidades reais (andar 1,75 / correr 4,6 m/s) | Feito e testado |
| Roteiro 5 atos configurado (HUD, marcador, aba HISTÓRIA) | Feito; missões 1-1 e 1-2 jogáveis (1-3 em diante: roteiro, fora desta rodada) |
| Fase 3: veículos (trânsito, entrar/roubar/dirigir/sair), diálogos 2 respostas, gangues, missões 1-1/1-2 | Feito e testado; entrar/dirigir conferido no navegador |
| Fase 4: praia, casa do jogador (cama, TV, quadros, garagem), portas e garagens dos moradores, 2º personagem (rotina, segue, carona), celular, helicóptero | Feito e testado (73/73); ver `tests/shots9/` e `tests/shots10/` para o que foi conferido no navegador |
| Rodada 8: câmera do controle (eixo Y), RT/LT na moto e no carro, velocidade 2,6/7,0 m/s, queda livre real (pose de paraquedista, dano pela altura), parceiro(a) ao lado desde o início, celular na mão com a mesma tela, assalto/morte dos atendentes e caixa registradora, delegacias + viaturas (patrulha, perseguição, giroflex, sirene) + estrelas + prisão/cadeia (70% dinheiro, 90% munição), Casa de Gustavo e Yasmin como safe house | Feito e testado (80/80); ver `tests/shots11/` para o que foi conferido no navegador |
| Rodada 9: tela preta no boot (cache de módulos) → `servidor.py` sem cache + aviso de boot; 6 restaurantes (1 comida cada, balcão com E) + delivery pelo celular com motoboy saindo do restaurante até a posição exata do jogador | Feito e testado (84/84); ver `tests/shots13/` para o que foi conferido no navegador |
| Rodada 10: botão do celular, controle Xbox completo + `docs/CONTROLES.md`, roda-gigante aberta, morte nas portas da delegacia, tolerância da polícia, dragão fora da casa, sofá/cama, parceiro(a) com vida/pistola/combate e garupa, $100 mil | Feito e testado (90/90); no navegador conferidos só o botão do celular, o saldo e o sofá (`tests/shots14/`) |
| FPS real com GPU | Pendente (exige a máquina do usuário) |
| P2.1 Táxi IA | Não iniciado (aguarda o usuário) |
