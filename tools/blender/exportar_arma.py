# =============================================================================
# exportar_arma.py — exporta uma arma do Blender para o jogo Nova Dracônia
# -----------------------------------------------------------------------------
# Como usar (Blender 3.6+ / 4.x):
#   1. Abra o .blend com a arma. Selecione TODAS as partes da arma (e os vazios, se já existirem).
#   2. Aba "Scripting" > abra este arquivo > ajuste TIPO e PASTA_DO_JOGO abaixo > "Run Script".
#   3. O script:
#        - confere a escala (a arma precisa ter entre 5 cm e 2,5 m — trabalhe em METROS);
#        - cria os vazios "grip", "muzzle" e "foregrip" se você ainda não criou
#          (posições estimadas: confira e arraste-os se precisar, depois rode de novo);
#        - aplica rotação/escala, exporta <PASTA_DO_JOGO>/assets/models/armas/<TIPO>.glb
#        - e registra o arquivo em assets/models/armas/armas.json.
#   4. No jogo: Ctrl+F5. A arma nova substitui a procedural. Ajuste a pegada com F8.
#
# Orientação no Blender (o glTF converte Z-up -> Y-up sozinho):
#   - CANO apontando para -Y  (na vista Frontal, numpad 1, o cano aponta PARA VOCÊ)
#   - CIMA = +Z  (mira/ferrolho para cima)
#   - "grip"     = onde fica o centro da palma da mão direita (no cabo)
#   - "muzzle"   = boca do cano
#   - "foregrip" = onde a mão esquerda segura (guarda-mão; na pistola, a lateral do cabo)
#   - (sniper) "scope" = olho na luneta (opcional)
# Tipos aceitos: pistola, revolver, submetralhadora, fuzil, espingarda, sniper, taco, granada
# =============================================================================

import bpy
import json
import os
from mathutils import Vector

TIPO = "pistola"                     # <- tipo da arma no jogo
PASTA_DO_JOGO = r"C:\Users\gustavo.teixeira\Downloads\Python\Estudos\Yasmin-World-main\Yasmin-World-main"
DRACO = False                        # True = arquivo menor (o jogo precisa do DRACOLoader; deixe False)

TIPOS = {"pistola", "revolver", "submetralhadora", "fuzil", "espingarda", "sniper", "taco", "granada"}


def falhar(msg):
    raise RuntimeError("[exportar_arma] " + msg)


def caixa_mundo(objs):
    pts = []
    for o in objs:
        if o.type != 'MESH':
            continue
        pts += [o.matrix_world @ Vector(c) for c in o.bound_box]
    if not pts:
        falhar("Selecione as malhas da arma.")
    mn = Vector((min(p.x for p in pts), min(p.y for p in pts), min(p.z for p in pts)))
    mx = Vector((max(p.x for p in pts), max(p.y for p in pts), max(p.z for p in pts)))
    return mn, mx


def vazio(nome, pos, pai=None):
    e = bpy.data.objects.get(nome)
    if e is None:
        e = bpy.data.objects.new(nome, None)
        e.empty_display_type = 'SPHERE'
        e.empty_display_size = 0.02
        bpy.context.scene.collection.objects.link(e)
        e.location = pos
        print(f"  + criei o vazio '{nome}' em {tuple(round(v, 3) for v in pos)} — confira a posição")
    if pai is not None and e.parent is None:
        e.parent = pai
        e.matrix_parent_inverse = pai.matrix_world.inverted()
    return e


def main():
    if TIPO not in TIPOS:
        falhar(f"TIPO '{TIPO}' inválido. Use um de: {', '.join(sorted(TIPOS))}")
    sel = [o for o in bpy.context.selected_objects]
    malhas = [o for o in sel if o.type == 'MESH']
    if not malhas:
        falhar("Nenhuma malha selecionada.")
    mn, mx = caixa_mundo(malhas)
    tam = mx - mn
    comprimento = max(tam.x, tam.y, tam.z)
    print(f"[exportar_arma] {TIPO}: {tam.x:.3f} x {tam.y:.3f} x {tam.z:.3f} m")
    if comprimento > 2.5 or comprimento < 0.05:
        falhar(f"A arma tem {comprimento:.2f} m. Trabalhe em metros (Scene > Units > Unit Scale = 1).")
    if tam.y < max(tam.x, tam.z) * 0.8 and TIPO not in ("granada",):
        print("  ! Aviso: a arma não parece estar deitada ao longo do eixo Y (o cano deve apontar para -Y).")

    # aplica rotação e escala (o jogo espera transformações "limpas")
    bpy.ops.object.select_all(action='DESELECT')
    for o in malhas:
        o.select_set(True)
    bpy.context.view_layer.objects.active = malhas[0]
    bpy.ops.object.transform_apply(location=False, rotation=True, scale=True)

    centro = (mn + mx) / 2
    # estimativas: cano em -Y (frente), cabo atrás/embaixo
    g = vazio("grip", Vector((centro.x, mn.y + tam.y * 0.78, mn.z + tam.z * 0.3)))
    m = vazio("muzzle", Vector((centro.x, mn.y, mn.z + tam.z * 0.75)))
    f = vazio("foregrip", Vector((centro.x, mn.y + tam.y * 0.4, mn.z + tam.z * 0.35)))
    extras = [g, m, f]
    if TIPO == "sniper":
        extras.append(vazio("scope", Vector((centro.x, mn.y + tam.y * 0.85, mx.z))))

    for o in malhas + extras:
        o.select_set(True)

    pasta = os.path.join(PASTA_DO_JOGO, "assets", "models", "armas")
    os.makedirs(pasta, exist_ok=True)
    arquivo = os.path.join(pasta, f"{TIPO}.glb")
    bpy.ops.export_scene.gltf(
        filepath=arquivo,
        export_format='GLB',
        use_selection=True,
        export_yup=True,
        export_apply=True,
        export_extras=True,
        export_cameras=False,
        export_lights=False,
        export_animations=False,
        export_draco_mesh_compression_enable=DRACO,
    )
    # registra no manifesto lido pelo jogo (src/world/WeaponModels.js)
    manifesto = os.path.join(pasta, "armas.json")
    dados = {"modelos": {}}
    if os.path.exists(manifesto):
        with open(manifesto, "r", encoding="utf-8") as fh:
            try:
                dados = json.load(fh)
            except json.JSONDecodeError:
                pass
    dados.setdefault("modelos", {})[TIPO] = f"{TIPO}.glb"
    with open(manifesto, "w", encoding="utf-8") as fh:
        json.dump(dados, fh, ensure_ascii=False, indent=2)
    print(f"[exportar_arma] OK: {arquivo}")
    print("[exportar_arma] No jogo: Ctrl+F5, saque a arma (TAB) e ajuste a pegada com F8.")


main()
