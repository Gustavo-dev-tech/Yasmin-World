# 12 - Como continuar

## Passo a passo
1. Rodar o roteiro de `07-testes.md` no navegador e reportar erros do console.
2. Ajustar o que o teste visual mostrar (junções, costa, píer, aparência do asfalto com `cityFbm` de 2 oitavas).
3. Apoiar o Level Design (novas avenidas, bairros, POIs). Exportar com o botão do editor e colar no `main.js`.
4. Somente quando o usuário confirmar que o mapa está pronto: iniciar P2.1 (Táxi IA por voz).

## Perguntas a fazer antes de agir
- Auto-Save no `localStorage` ou só exportar manualmente? (Não existe AutoSave no disco hoje.)
- Os legados `GroundSystem.js` e `World.js` podem ir para um backup?

## Ações proibidas sem confirmação
- Apagar/sobrescrever estradas, árvores ou overrides aprovados no `main.js`.
- Alterar a seed `20240611` ou `_reseed` do `CityGenerator.js`.
- Introduzir `dispose()`/`remove()` em fluxos de edição.
- Apagar `GroundSystem.js`, `World.js`, `src_backup/` ou assets.
- Iniciar o `TaxiSystem.js` antes do aviso do usuário.

## Preferências de comunicação
Português do Brasil, direto, passo a passo, explicando o que mudou e por quê. O usuário valida visualmente (prints e logs do console) e valoriza realismo nas proporções.
