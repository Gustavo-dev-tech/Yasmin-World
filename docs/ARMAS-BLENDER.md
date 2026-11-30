# Armas: modelos do Blender, pegada e mira

Este guia explica como trocar as armas procedurais (feitas de caixas) pelos seus modelos do Blender, e como deixar a pegada e a mira perfeitas.

## 1. Como o jogo usa as armas
- `src/world/WeaponModels.js` monta as 8 armas procedurais e carrega os GLB listados em `assets/models/armas/armas.json`.
- Quando um GLB existe, ele substitui o modelo procedural daquele tipo. Sem o arquivo, o jogo continua com o procedural e não dá erro.
- Os tipos aceitos são: `pistola`, `revolver`, `submetralhadora`, `fuzil`, `espingarda`, `sniper`, `taco` e `granada`.
- Os dados de cada arma (dano, pente, preço, cadência) ficam em `WEAPONS`, em `src/world/WeaponSystem.js`.

## 2. Modelar no Blender
1. Trabalhe em **metros**: em Scene > Units, deixe a escala 1. Uma pistola tem cerca de 0,2 m, um fuzil cerca de 0,9 m.
2. Oriente a arma assim:
   - O **cano aponta para −Y**. Na vista frontal (numpad 1), o cano aponta para você.
   - O **cima é +Z**, ou seja, mira e ferrolho para cima.
3. Crie três objetos vazios (Add > Empty), com estes nomes exatos:

   | Vazio | Onde fica |
   |---|---|
   | `grip` | Centro da palma da mão direita, no cabo. Vira a origem da arma. |
   | `muzzle` | Boca do cano. Dali saem o tiro, o clarão e o traçante. |
   | `foregrip` | Onde a mão esquerda segura: o guarda-mão ou a bomba. Na pistola, a lateral esquerda do cabo. |
   | `scope` (só no rifle de precisão, opcional) | Posição do olho na luneta. |

4. Se faltar algum vazio, o script cria os três com posições estimadas. Ajuste-os e exporte de novo.

## 3. Exportar com o script pronto
O script fica em `tools/blender/exportar_arma.py`.
1. No Blender, selecione as malhas da arma e os vazios.
2. Na aba Scripting, abra o script e ajuste `TIPO` (por exemplo `"fuzil"`) e `PASTA_DO_JOGO`. Depois clique em **Run Script**.
3. O script faz o resto:
   - Confere a escala.
   - Aplica rotação e escala.
   - Exporta `assets/models/armas/<tipo>.glb`.
   - Registra o arquivo em `armas.json`.
4. No jogo, aperte **Ctrl+F5**. A arma nova aparece na mão e na loja ARSENAL. Os modelos expostos na loja continuam procedurais.

### Exportar sem o script
- Use File > Export > glTF 2.0 com formato **GLB**, **Selected Objects**, **+Y Up**, **Apply Modifiers** e **Custom Properties**.
- Não marque câmeras, luzes nem animações.
- Inclua os vazios na seleção.
- Salve em `assets/models/armas/<tipo>.glb` e acrescente `"<tipo>": "<tipo>.glb"` em `armas.json`.

## 4. Calibrar a pegada e a mira (F8)
1. No jogo, a pé, saque a arma (TAB ou 1–8) e aperte **F8**.
2. No painel, escolha a **Arma** e o **Estado**:
   - **Segurando**: arma sacada, sem mirar.
   - **Mirando**: segurando o botão direito.
3. Os botões "Ver de frente", "Ver de lado" e "Ver de trás" giram a câmera. Arrastar o mouse também gira a câmera.
4. Ajuste o que precisar:

   | Grupo | O que ajusta |
   |---|---|
   | Arma na mão | Move, gira e escala o modelo dentro da mão. É o principal ajuste para um GLB novo. |
   | Mãos | Rotação extra da mão direita e da esquerda (a postura dos dedos e do punho). Também o ponto da mão esquerda e quando ela segura a arma (nunca, só mirando, ou sempre para armas de duas mãos). |
   | Segurando | Modo "segue a animação" (pistola baixa) ou "posição fixa" (fuzil à frente do corpo), posição da mão, inclinação e direção do cano. |
   | Mirando | Posição da mão em relação ao ombro (lado, altura e distância), desvio do cano e quanto a coluna acompanha o olhar. |
   | Cotovelos | Para onde cada cotovelo aponta. |

5. Tudo é salvo sozinho no navegador.
6. Para virar o padrão do jogo, clique em **Copiar JSON** e cole no lugar de `DEFAULT_WEAPON_POSES` em `src/config/weaponPoses.js`. O texto também aparece no console (F12).
7. **Restaurar padrão desta arma** desfaz o que foi calibrado para a arma escolhida.

### Como funciona por dentro
`src/player/WeaponPose.js` roda depois da animação, em quatro passos:
1. A coluna inclina com o olhar.
2. A mão direita gira para a pegada. A orientação da palma é medida no próprio esqueleto, então funciona com Yasmin, Gustavo ou modelos novos.
3. Um IK de 2 ossos leva a **palma** até o vazio `grip`.
4. Outro IK leva a mão esquerda até o `foregrip`.

Ao mirar, o cano aponta exatamente para a mira. A bala sai do `muzzle` e vai até o ponto que está no centro da tela.

## 5. Checklist de uma arma nova
- [ ] Arma em metros, cano em −Y, cima em +Z
- [ ] Vazios `grip`, `muzzle` e `foregrip` no lugar
- [ ] Exportada com o script (o GLB aparece em `armas.json`)
- [ ] No jogo: pegada e mira ajustadas no F8, e "Copiar JSON" colado em `weaponPoses.js`
- [ ] O tiro sai da boca do cano (traçante) e a mão esquerda encosta no guarda-mão
