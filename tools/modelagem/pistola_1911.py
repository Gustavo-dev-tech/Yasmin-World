# -*- coding: utf-8 -*-
# =============================================================================
# pistola_1911.py — gera assets/models/armas/pistola.glb (pistola estilo 1911 / Taurus PT1911)
# -----------------------------------------------------------------------------
# Uso:  python tools/modelagem/pistola_1911.py
# Requer: pip install numpy trimesh manifold3d
#
# Segue a convenção de src/world/WeaponModels.js:
#   +Z = para onde o cano aponta · +Y = cima · +X = lado ESQUERDO da arma
#   origem = ponto da empunhadura (palma da mão direita), unidades em metros
#   vazios "grip", "muzzle" e "foregrip" gravados no GLB
#
# A modelagem é feita em milímetros, com as coordenadas:
#   u = ao longo do cano (frente +), v = altura (fundo do cabo ~0), x = lateral (esquerda +)
# =============================================================================

import json
import os
import struct

import numpy as np
import trimesh
from manifold3d import CrossSection, FillRule, JoinType, Manifold, OpType

RAIZ = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SAIDA = os.path.join(RAIZ, "assets", "models", "armas", "pistola.glb")
SEG = 12  # segmentos por volta nos cantos arredondados (menos = arquivo mais leve)

# pontos especiais (mm, coordenadas x, v, u)
GRIP = (0.0, 66.0, 58.0)
MUZZLE = (0.0, 121.5, 217.8)
FOREGRIP = (34.0, 36.0, 54.0)


# ----------------------------------------------------------------------------- 2D
def _ccw(pts):
    p = np.asarray(pts, dtype=float)
    x, y = p[:, 0], p[:, 1]
    area = np.sum(x * np.roll(y, -1) - np.roll(x, -1) * y)
    return p if area > 0 else p[::-1].copy()


def rounded(c, r):
    """Arredonda cantos convexos e côncavos de um perfil 2D com raio r."""
    if r <= 0:
        return c
    j = JoinType.Round
    c = c.offset(-r, j, 2.0, SEG).offset(r, j, 2.0, SEG)
    return c.offset(r, j, 2.0, SEG).offset(-r, j, 2.0, SEG)


def poly(pts, r=0.0):
    return rounded(CrossSection([_ccw(pts)], FillRule.Positive), r)


def circle(r, cu, cv, seg=40):
    return CrossSection.circle(r, seg).translate([cu, cv])


def arc(cx, cy, rad, a0, a1, n=12):
    a = np.radians(np.linspace(a0, a1, n))
    return [(cx + rad * np.cos(t), cy + rad * np.sin(t)) for t in a]


# ----------------------------------------------------------------------------- 3D
def union(items):
    items = [i for i in items if i is not None]
    return items[0] if len(items) == 1 else Manifold.batch_boolean(items, OpType.Add)


def side(c, x0, x1):
    """Extruda um perfil lateral (u, v) na espessura x0..x1."""
    m = np.array([[0, 0, -1, x1], [0, 1, 0, 0], [1, 0, 0, 0]], dtype=np.float64)
    return Manifold.extrude(c, x1 - x0).transform(m)


def side_bev(c, x0, x1, b):
    """Extrusão lateral com um degrau de chanfro de b mm nas duas faces."""
    inner = c.offset(-b, JoinType.Round, 2.0, SEG)
    return side(c, x0 + b, x1 - b) + side(inner, x0, x1)


def section_u(c, u0, u1):
    """Extruda uma seção transversal (x, v) ao longo do cano, de u0 a u1."""
    return Manifold.extrude(c, u1 - u0).translate([0, 0, u0])


def box(u0, u1, v0, v1, x0, x1):
    return Manifold.cube([x1 - x0, v1 - v0, u1 - u0]).translate([x0, v0, u0])


def cyl_u(r, u0, u1, x, v, seg=48):
    return Manifold.cylinder(u1 - u0, r, r, seg).translate([x, v, u0])


def cyl_x(r, x0, x1, u, v, seg=40):
    m = np.array([[0, 0, -1, x1], [0, 1, 0, v], [1, 0, 0, u]], dtype=np.float64)
    return Manifold.cylinder(x1 - x0, r, r, seg).transform(m)


def mirror_x(m):
    return m.mirror([1, 0, 0])


# ----------------------------------------------------------------------------- peças
def ferrolho():
    top = arc(0, 119.05, 12.95, 27.4, 152.6, 18)
    cs = poly([(-11.5, 104), (11.5, 104), (11.5, 125)] + top[1:-1] + [(-11.5, 125)], r=1.8)
    s = section_u(cs, 14.6, 215.4) + section_u(cs.offset(-0.6, JoinType.Round, 2.0, SEG), 14, 216)
    # serrilhas traseiras (dos dois lados)
    grooves = []
    for i in range(11):
        u = 21.0 + i * 2.7
        grooves.append(box(u, u + 1.3, 106, 125.8, 10.3, 13))
        grooves.append(box(u, u + 1.3, 106, 125.8, -13, -10.3))
    # janela de ejeção (lado direito = -X)
    janela = side(poly([(100, 116.5), (146, 116.5), (146, 131), (100, 131)], r=2.0), -14, -1.5)
    # alojamento da bucha e da tampa da mola na frente
    frente = cyl_u(8.7, 211, 217, 0, 121.5, 56) + cyl_u(4.4, 211, 217, 0, 109.6, 40)
    return s - union(grooves) - janela - frente


def miras():
    massa = side(poly([(204, 131), (212, 131), (212, 133), (208, 137.6), (204, 137.6)], r=0.5), -1.6, 1.6)
    alca_cs = poly([(16, 126.5), (33, 126.5), (33, 132.2), (27, 137.8), (16, 137.8)], r=0.6)
    alca = side(alca_cs, -10, 10) - box(14, 35, 135.2, 140, -1.75, 1.75)
    pontos = union([
        cyl_u(0.85, 203.7, 204.3, 0, 135.9, 20),
        cyl_u(0.85, 15.7, 16.3, 4.6, 136.0, 20),
        cyl_u(0.85, 15.7, 16.3, -4.6, 136.0, 20),
    ])
    return massa + alca, pontos


def armacao():
    rabo = arc(23, 78, 20.12, -26.57, 90, 16)  # curva da tecla de segurança (beavertail)
    pts = [(12, 104.5), (194, 104.5), (194, 94), (131, 94), (130.8, 86), (129.6, 76), (126.5, 69),
           (121, 65.5), (96.3, 65.5), (77.5, 9), (21, 9)] + rabo + [(12, 97.2), (4.5, 96.2), (0.6, 98.2), (0, 101.8), (2.5, 104.4)]
    guarda = poly([(98, 70.5), (120, 70.5), (124.8, 75), (125.6, 86), (125, 93), (105.5, 93)], r=2.5)
    cs = poly(pts, r=1.5) - guarda
    return side_bev(cs, -9.8, 9.8, 0.6)


def cano():
    tubo = cyl_u(5.8, 90, 217.8, 0, 121.5, 48) - cyl_u(4.5, 140, 219, 0, 121.5, 40)
    bucha = cyl_u(8.4, 211.3, 217.2, 0, 121.5, 56) - cyl_u(5.95, 211, 218, 0, 121.5, 48)
    tampa = cyl_u(4.1, 210, 216.6, 0, 109.6, 40) - cyl_u(1.6, 215.8, 217, 0, 109.6, 20)
    alma = cyl_u(4.55, 197, 198, 0, 121.5, 40)  # fundo escuro dentro do cano
    return union([tubo, bucha, tampa]), alma


def empunhadura():
    X_IN, X_OUT = 9.6, 15.0
    contorno = poly([(25.5, 12.5), (76, 12.5), (93, 64), (47, 78)], r=6)
    placa = side_bev(contorno, X_IN, X_OUT, 1.0)

    med_c = (60.5, 42.0)
    parafusos = [(50.0, 21.0), (69.0, 66.0)]
    regiao = contorno.offset(-2.6, JoinType.Round, 2.0, SEG) - circle(8.8, *med_c, 48)
    for pu, pv in parafusos:
        regiao = regiao - circle(5.2, pu, pv, 32)

    # quadriculado: sulcos cruzados a ±45° do eixo do cabo
    eixo = np.degrees(np.arctan2(3, 1))
    c0 = np.array([60.0, 45.0])
    sulcos = []
    for a in (eixo + 45, eixo - 45):
        n = np.array([-np.sin(np.radians(a)), np.cos(np.radians(a))])
        for k in range(-40, 41):
            ctr = c0 + n * k * 2.4
            sulcos.append(CrossSection.square([170, 0.9], True).rotate(a).translate(ctr.tolist()))
    padrao = CrossSection.batch_boolean(sulcos, OpType.Add) ^ regiao
    placa = placa - side(padrao, X_OUT - 0.75, X_OUT + 1)

    med = cyl_x(5.6, X_OUT - 0.5, X_OUT + 0.3, *med_c, 40)
    med = med - (cyl_x(4.6, X_OUT + 0.12, X_OUT + 1, *med_c, 40) - cyl_x(3.9, X_OUT, X_OUT + 1, *med_c, 40))

    cabecas = []
    for pu, pv in parafusos:
        h = cyl_x(3.4, X_OUT - 0.3, X_OUT + 0.9, pu, pv, 32) - box(pu - 4, pu + 4, pv - 0.45, pv + 0.45, X_OUT + 0.4, X_OUT + 1.5)
        cabecas.append(h)
    cabecas = union(cabecas)

    placas = placa + mirror_x(placa)
    medalhoes = med + mirror_x(med)
    return placas, medalhoes, cabecas + mirror_x(cabecas)


def comandos():
    partes = []
    # gatilho (com dois furos, estilo Taurus)
    gat = side_bev(poly([(105, 94.5), (111, 94.5), (113, 85), (113.5, 78.5), (111.6, 76.4), (108.4, 76.4),
                         (106.4, 78.6), (105.5, 85)], r=1.0), -3.6, 3.6, 0.4)
    gat = gat - cyl_x(0.9, -5, 5, 107.4, 90.0, 20) - cyl_x(0.9, -5, 5, 109.9, 90.0, 20)
    partes.append(gat)
    # cão vazado
    cao = poly([(4.5, 104), (13.5, 104), (14, 108), (12, 114), (7.5, 119.5), (2.5, 120.5), (0, 118.5), (1, 113), (3.5, 108)], r=0.8)
    cao = cao - circle(2.5, 6.0, 114.5, 32)
    partes.append(side_bev(cao, -3.2, 3.2, 0.4))
    # trava manual ambidestra
    trava = poly([(27, 97.5), (30, 104.2), (52, 104.2), (54, 101.5), (44, 99.5), (34, 96)], r=1.0)
    apoio = poly([(40, 100.5), (55.5, 100.8), (55.5, 104.2), (41, 104.2)], r=1.0)
    partes.append(side_bev(trava, 9.6, 11.6, 0.4) + side_bev(apoio, 11.0, 15.0, 0.4) + cyl_x(2.2, 11.4, 12.2, 31, 101, 24))
    partes.append(mirror_x(side_bev(trava, 9.6, 11.6, 0.4) + side_bev(apoio, 11.0, 13.6, 0.4)))
    # retém do ferrolho (esquerda) e ponta do pino (direita)
    retem = poly([(66, 99), (68.5, 103.8), (97, 103.8), (99, 101), (96.5, 97.4), (88, 97.2), (76, 98.2)], r=1.0)
    partes.append(side_bev(retem, 9.6, 12.2, 0.4))
    partes.append(cyl_x(3.0, -10.6, -9.4, 93, 100.4, 32))
    # tubo do êmbolo, retém do carregador e base do carregador
    partes.append(cyl_u(2.1, 48, 66, 10.6, 101.6, 24))
    partes.append(cyl_x(4.2, 9.3, 11.4, 93, 78, 40) + cyl_x(3.6, 9.3, 11.9, 93, 78, 40))
    partes.append(side_bev(poly([(20.5, 4.8), (78, 4.8), (78.6, 9.3), (20.2, 9.3)], r=1.2), -10.6, 10.6, 0.5))
    return union(partes)


# ----------------------------------------------------------------------------- export
MATERIAIS = {
    # nome: (cor base linear, metallic, roughness)
    "acabamento_preto": ((0.050, 0.050, 0.055), 0.30, 0.38),
    "comandos": ((0.035, 0.035, 0.038), 0.50, 0.30),
    "cano": ((0.16, 0.16, 0.165), 0.90, 0.28),
    "empunhadura": ((0.030, 0.030, 0.032), 0.00, 0.80),
    "medalhao": ((0.22, 0.22, 0.23), 1.00, 0.35),
    "pontos_mira": ((0.92, 0.92, 0.90), 0.00, 0.50),
    "alma_cano": ((0.008, 0.008, 0.008), 0.00, 1.00),
}


def para_trimesh(m, nome):
    mesh = m.to_mesh()
    v = np.asarray(mesh.vert_properties, dtype=np.float64)[:, :3]
    f = np.asarray(mesh.tri_verts, dtype=np.int64)
    v = (v - np.array(GRIP)) * 0.001  # mm -> m, origem na empunhadura
    tm = trimesh.Trimesh(v, f, process=True)
    tm.update_faces(tm.nondegenerate_faces(height=1e-9))
    tm.remove_unreferenced_vertices()
    tm = trimesh.graph.smooth_shade(tm, angle=np.radians(35))
    print(f"  {nome}: {len(tm.faces)} triângulos")
    cor, metal, rug = MATERIAIS[nome]
    tm.visual = trimesh.visual.TextureVisuals(material=trimesh.visual.material.PBRMaterial(
        name=nome, baseColorFactor=[*cor, 1.0], metallicFactor=metal, roughnessFactor=rug))
    return tm


def gravar_vazios(path, vazios):
    """Acrescenta nós vazios (sem malha) ao GLB: o jogo lê muzzle/foregrip/grip pelo nome."""
    data = open(path, "rb").read()
    _, _, total = struct.unpack("<III", data[:12])
    off, chunks = 12, []
    while off < total:
        clen, ctype = struct.unpack("<II", data[off:off + 8])
        chunks.append((ctype, data[off + 8:off + 8 + clen]))
        off += 8 + clen
    js = json.loads(chunks[0][1].decode("utf-8"))
    nomes = {n.get("name") for n in js.get("nodes", [])}
    cena = js["scenes"][js.get("scene", 0)]
    for nome, pos in vazios.items():
        if nome in nomes:
            continue
        js["nodes"].append({"name": nome, "translation": [float(p) for p in pos]})
        cena["nodes"].append(len(js["nodes"]) - 1)
    jb = json.dumps(js, separators=(",", ":")).encode("utf-8")
    jb += b" " * ((4 - len(jb) % 4) % 4)
    corpo = struct.pack("<II", len(jb), 0x4E4F534A) + jb
    for ctype, cdata in chunks[1:]:
        corpo += struct.pack("<II", len(cdata), ctype) + cdata
    with open(path, "wb") as fh:
        fh.write(struct.pack("<III", 0x46546C67, 2, 12 + len(corpo)) + corpo)


def main():
    massa_alca, pontos = miras()
    tubo, alma = cano()
    placas, medalhoes, parafusos = empunhadura()
    grupos = {
        "acabamento_preto": union([ferrolho(), armacao()]),
        "comandos": union([comandos(), massa_alca, parafusos]),
        "cano": tubo,
        "empunhadura": placas,
        "medalhao": medalhoes,
        "pontos_mira": pontos,
        "alma_cano": alma,
    }
    cena = trimesh.Scene()
    tris = 0
    for nome, m in grupos.items():
        tm = para_trimesh(m, nome)
        tris += len(tm.faces)
        cena.add_geometry(tm, node_name=nome, geom_name=nome)
    os.makedirs(os.path.dirname(SAIDA), exist_ok=True)
    with open(SAIDA, "wb") as fh:
        fh.write(cena.export(file_type="glb", include_normals=True))

    rel = lambda p: [(p[i] - GRIP[i]) * 0.001 for i in range(3)]
    gravar_vazios(SAIDA, {"grip": [0.0, 0.0, 0.0], "muzzle": rel(MUZZLE), "foregrip": rel(FOREGRIP)})

    ext = cena.extents * 1000
    print(f"OK: {SAIDA}")
    print(f"  triângulos: {tris}  tamanho: {os.path.getsize(SAIDA) / 1024:.0f} KB")
    print(f"  dimensões (mm): largura {ext[0]:.0f} x altura {ext[1]:.0f} x comprimento {ext[2]:.0f}")


if __name__ == "__main__":
    main()
