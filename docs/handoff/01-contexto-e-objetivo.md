# 01 - Contexto e objetivo

## Papel do usuário e ambiente
Desenvolvedor indie, jogo rodando localmente via Live Server (`http://localhost:5500`) em Windows 11, testado no Microsoft Edge (suporte nativo a controle Xbox Bluetooth) e no Chrome. A manutenção passou de conversas com Gemini/Claude para o Kiro, com acesso direto à pasta do projeto.

## Visão geral do jogo
- Personagens jogáveis (`garota.glb`, `gustavo.glb`), roupas e capacetes (`WardrobeManager.js`), dragão (`Dragon.js`), moto (`Motorcycle.js`), cachorro (`Dogs.js`), animais, coletáveis, loja, castelo/escada, minimapa, ciclo dia/noite com chuva (`DayNightCycle.js`) e oceano Gerstner (`WaterSystem.js`).

## Objetivos
- **Curto prazo (Level Design):** suíte de edição in-game (F2) para desenhar a cidade: rotatórias com curvas suaves e pistas afuniladas, prédios/postes/árvores livres, terreno que cresce uniformemente sobre o mar, câmera livre em grande altitude, desfazer/refazer, exportação para colar no `main.js`.
- **Médio/longo prazo:** Táxi Autônomo com IA por voz (`TaxiSystem.js`), somente depois que o usuário avisar que a cidade está pronta.

## Requisitos e restrições
- Zero `dispose()` e zero recriação destrutiva de buffers na edição ao vivo.
- Reversibilidade total: Ctrl+Z / Ctrl+Y em qualquer ação do editor.
- Tempo congelado na edição (dia/noite, nuvens, chuva, ondas, física), com slider de hora funcional (vai para 12h se estiver escuro).
- Controle completo: editar rotas/rotatórias existentes, afunilar por waypoint, arrastar, duplicar (Ctrl+D), copiar/cortar/colar, separar (K).
- Expansão uniforme do terreno nos 4 lados.
- Câmera "Modo Deus" e painel de ajuda minimizável.
- Controle Xbox Bluetooth funcionando (Edge).
