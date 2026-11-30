# -*- coding: utf-8 -*-
# =============================================================================
# previa_glb.py — renderiza imagens de prévia de um .glb (sem GPU, só numpy + Pillow)
# -----------------------------------------------------------------------------
# Uso:  python tools/modelagem/previa_glb.py <arquivo.glb> <saida.png>
# Gera uma folha 2x2: lado direito, lado esquerdo e duas vistas 3/4.
# =============================================================================

import sys

import numpy as np
import trimesh
from PIL import Image, ImageDraw, ImageFont

W, H, SS = 900, 560, 2  # tamanho de cada vista e supersampling


def carregar(path):
    cena = trimesh.load(path, force="scene")
    partes = []
    for nome in cena.graph.nodes_geometry:
        mat, geom = cena.graph[nome]
        g = cena.geometry[geom]
        v = trimesh.transform_points(g.vertices, mat)
        n = g.vertex_normals @ mat[:3, :3].T
        m = g.visual.material
        cor = np.array(m.baseColorFactor[:3], dtype=float) / 255.0
        metal = float(m.metallicFactor if m.metallicFactor is not None else 1.0)
        rug = float(m.roughnessFactor if m.roughnessFactor is not None else 1.0)
        partes.append((v, g.faces, n, cor, metal, rug))
    return partes


def olhar(eye, alvo, up=(0, 1, 0)):
    f = alvo - eye
    f = f / np.linalg.norm(f)
    r = np.cross(f, up)
    r = r / np.linalg.norm(r)
    u = np.cross(r, f)
    return np.stack([r, u, -f])  # linhas: eixos da câmera


def ambiente(d):
    """Estúdio: teto claro, horizonte médio, chão escuro + duas softboxes."""
    y = d[..., 1]
    base = np.where(y > 0, 0.55 + 0.45 * y, 0.22 + 0.25 * (1 + y))
    sb1 = np.clip(d @ np.array([0.45, 0.75, 0.48]), 0, 1) ** 24 * 3.0
    sb2 = np.clip(d @ np.array([-0.6, 0.35, -0.7]), 0, 1) ** 18 * 1.6
    return (base + sb1 + sb2)[..., None]


def render(partes, eye_dir, titulo):
    w, h = W * SS, H * SS
    todos = np.concatenate([p[0] for p in partes])
    centro = (todos.min(0) + todos.max(0)) / 2
    raio = np.linalg.norm(todos.max(0) - todos.min(0)) / 2
    eye_dir = np.asarray(eye_dir, float) / np.linalg.norm(eye_dir)
    eye = centro + eye_dir * raio * 6.0
    R = olhar(eye, centro)
    focal = 1.0 / np.tan(np.radians(9))

    def proj(v):
        c = (v - eye) @ R.T
        z = -c[:, 2]
        return np.stack([c[:, 0] / z * focal, c[:, 1] / z * focal], 1), z

    xy, _ = proj(todos)
    lo, hi = xy.min(0), xy.max(0)
    esc = min(w * 0.86 / (hi[0] - lo[0]), h * 0.80 / (hi[1] - lo[1]))
    meio = (lo + hi) / 2

    zbuf = np.full((h, w), np.inf)
    img = np.zeros((h, w, 3))
    gy = np.linspace(1, 0, h)[:, None, None]
    img[:] = (0.80 + 0.14 * gy) * np.array([1.0, 1.0, 1.0])
    luz = np.array([0.35, 0.8, 0.5]); luz /= np.linalg.norm(luz)

    for v, f, n, cor, metal, rug in partes:
        p2, z = proj(v)
        sx = (p2[:, 0] - meio[0]) * esc + w / 2
        sy = h / 2 - (p2[:, 1] - meio[1]) * esc
        nc = np.nan_to_num(n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12))
        vd = eye - v
        vd /= np.linalg.norm(vd, axis=1, keepdims=True)
        for tri in f:
            x = sx[tri]; y = sy[tri]; zz = z[tri]
            x0, x1 = int(max(np.floor(x.min()), 0)), int(min(np.ceil(x.max()), w - 1))
            y0, y1 = int(max(np.floor(y.min()), 0)), int(min(np.ceil(y.max()), h - 1))
            if x0 > x1 or y0 > y1:
                continue
            den = (y[1] - y[2]) * (x[0] - x[2]) + (x[2] - x[1]) * (y[0] - y[2])
            if abs(den) < 1e-12:
                continue
            X, Y = np.meshgrid(np.arange(x0, x1 + 1) + 0.5, np.arange(y0, y1 + 1) + 0.5)
            a = ((y[1] - y[2]) * (X - x[2]) + (x[2] - x[1]) * (Y - y[2])) / den
            b = ((y[2] - y[0]) * (X - x[2]) + (x[0] - x[2]) * (Y - y[2])) / den
            c = 1 - a - b
            dentro = (a >= -1e-4) & (b >= -1e-4) & (c >= -1e-4)
            if not dentro.any():
                continue
            prof = a * zz[0] + b * zz[1] + c * zz[2]
            sub = zbuf[y0:y1 + 1, x0:x1 + 1]
            ok = dentro & (prof < sub)
            if not ok.any():
                continue
            sub[ok] = prof[ok]
            N = a[ok, None] * nc[tri[0]] + b[ok, None] * nc[tri[1]] + c[ok, None] * nc[tri[2]]
            V = a[ok, None] * vd[tri[0]] + b[ok, None] * vd[tri[1]] + c[ok, None] * vd[tri[2]]
            N /= np.linalg.norm(N, axis=1, keepdims=True)
            V /= np.linalg.norm(V, axis=1, keepdims=True)
            ndv = np.sum(N * V, 1)
            N[ndv < 0] *= -1
            ndv = np.abs(ndv)
            ndl = np.clip(N @ luz, 0, 1)
            Rf = 2 * ndv[:, None] * N - V
            f0 = 0.04 * (1 - metal) + cor * metal
            fres = f0 + (1 - f0) * ((1 - ndv) ** 5)[:, None] * (1 - rug) ** 2
            difuso = cor * (1 - metal) * (0.25 + 0.75 * ndl[:, None] + 0.25 * ambiente(N))
            Hh = luz + V; Hh /= np.linalg.norm(Hh, axis=1, keepdims=True)
            brilho = 2 / max(rug, 0.05) ** 4
            spec = (np.clip(np.sum(N * Hh, 1), 0, 1) ** brilho * (brilho + 8) / 50)[:, None]
            refl = ambiente(Rf) * (1 - rug * 0.6)
            img[y0:y1 + 1, x0:x1 + 1][ok] = difuso + fres * (refl + spec)

    # sombra de contato suave sob a arma
    msk = np.isfinite(zbuf)
    out = np.clip(img, 0, 1) ** (1 / 2.2)
    im = Image.fromarray((out * 255).astype(np.uint8)).resize((W, H), Image.LANCZOS)
    d = ImageDraw.Draw(im)
    try:
        fonte = ImageFont.truetype("segoeui.ttf", 22)
    except OSError:
        fonte = ImageFont.load_default()
    d.text((18, 12), titulo, fill=(60, 60, 60), font=fonte)
    return im, msk


def main():
    src = sys.argv[1]
    dst = sys.argv[2]
    partes = carregar(src)
    vistas = [
        ((-1, 0.0, 0.0), "Lado direito (como na foto)"),
        ((1, 0.0, 0.0), "Lado esquerdo"),
        ((0.75, 0.35, 0.9), "3/4 frente"),
        ((-0.8, 0.55, -0.75), "3/4 traseira"),
    ]
    folha = Image.new("RGB", (W * 2, H * 2), (255, 255, 255))
    for i, (d, t) in enumerate(vistas):
        im, _ = render(partes, d, t)
        folha.paste(im, ((i % 2) * W, (i // 2) * H))
        print("vista", i + 1, "ok", flush=True)
    folha.save(dst)
    print("OK:", dst)


if __name__ == "__main__":
    main()
