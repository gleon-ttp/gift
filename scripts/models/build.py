"""Modella carrozzeria, volante, guanto e manica come superfici implicite (SDF) e le esporta in GLB.

Uso: pip install numpy scipy scikit-image trimesh fast-simplification
     python scripts/models/build.py public/models/car.glb
Unità: metri. Assi del gioco: x a sinistra, y in alto, z avanti.
"""
import sys
import numpy as np
import trimesh
import fast_simplification
from scipy.interpolate import PchipInterpolator
from skimage.measure import marching_cubes


def smin(a, b, k):
    h = np.clip(0.5 + 0.5 * (b - a) / k, 0, 1)
    return b + (a - b) * h - k * h * (1 - h)


def smax(a, b, k):
    return -smin(-a, -b, k)


def capsule(p, a, b, ra, rb=None, squash=(1, 1, 1)):
    rb = ra if rb is None else rb
    s = np.array(squash, dtype=np.float32)
    a, b = np.array(a, dtype=np.float32) / s, np.array(b, dtype=np.float32) / s
    q = p / s
    ab = b - a
    t = np.clip(((q - a) @ ab) / (ab @ ab), 0, 1)
    return (np.linalg.norm(q - a - t[..., None] * ab, axis=-1) - (ra + (rb - ra) * t)) * s.min()


def chain(p, pts, radii, k):
    d = None
    for i in range(len(pts) - 1):
        c = capsule(p, pts[i], pts[i + 1], radii[i], radii[i + 1])
        d = c if d is None else smin(d, c, k)
    return d


def ellipsoid(p, c, r):
    q = p - np.array(c, dtype=np.float32)
    r = np.array(r, dtype=np.float32)
    k0 = np.linalg.norm(q / r, axis=-1)
    k1 = np.linalg.norm(q / (r * r), axis=-1)
    return k0 * (k0 - 1) / np.maximum(k1, 1e-6)


def box(p, c, half, r):
    q = np.abs(p - np.array(c, dtype=np.float32)) - (np.array(half, dtype=np.float32) - r)
    return np.linalg.norm(np.maximum(q, 0), axis=-1) + np.minimum(q.max(-1), 0) - r


def loft(p, rows, cap=0.03):
    """Sezioni superellittiche lungo z: righe (z, x, y, larghezza, altezza, esponente)."""
    r = np.array(sorted(rows), dtype=np.float64)
    f = [PchipInterpolator(r[:, 0], r[:, i]) for i in range(1, 6)]
    z = np.clip(p[..., 2], r[0, 0], r[-1, 0])
    x0, y0, w, h, e = (g(z).astype(np.float32) for g in f)
    u = np.abs(p[..., 0] - x0) / (w / 2)
    v = np.abs(p[..., 1] - y0) / (h / 2)
    n = (np.maximum(u, 1e-6) ** e + np.maximum(v, 1e-6) ** e) ** (1 / e)
    # Distanza approssimata: scarto radiale riportato in metri
    rad = np.hypot(p[..., 0] - x0, p[..., 1] - y0)
    side = np.where(n > 1e-4, rad * (1 - 1 / np.maximum(n, 1e-4)), -np.minimum(w, h) / 2)
    side = np.maximum(side, -np.minimum(w, h) / 2)
    ends = np.maximum(r[0, 0] - p[..., 2], p[..., 2] - r[-1, 0])
    return smax(side, ends, cap)


def mesh(sdf, lo, hi, step, target, mirror=False):
    lo, hi = np.array(lo, float), np.array(hi, float)
    n = np.ceil((hi - lo) / step).astype(int) + 1
    axes = [np.arange(k, dtype=np.float32) * step + l for k, l in zip(n, lo)]
    vol = np.empty(n, dtype=np.float32)
    for i in range(0, n[0], 16):  # a fette, per contenere la memoria
        g = np.stack(np.meshgrid(axes[0][i:i + 16], axes[1], axes[2], indexing='ij'), -1).astype(np.float32)
        vol[i:i + 16] = sdf(g)
    v, f, _, _ = marching_cubes(vol, 0.0, spacing=(step,) * 3)
    v = (v + lo).astype(np.float32)
    f = f[:, ::-1]
    if len(f) > target:
        v, f = fast_simplification.simplify(v, f.astype(np.int32), target_count=target, agg=4)
        v = v.astype(np.float32)
    # Normali esatte dal gradiente: superficie liscia anche con pochi triangoli
    e = step * 0.75
    grad = np.stack([sdf(v + d) - sdf(v - d) for d in np.eye(3, dtype=np.float32) * e], -1)
    nrm = grad / np.maximum(np.linalg.norm(grad, axis=1, keepdims=True), 1e-9)
    tri = v[f]
    face = np.cross(tri[:, 1] - tri[:, 0], tri[:, 2] - tri[:, 0])
    if np.mean(np.einsum('ij,ij->i', face, nrm[f].mean(1)) > 0) < 0.5:
        f = f[:, ::-1]
    m = trimesh.Trimesh(v, f, vertex_normals=nrm, process=False)
    print(f'{n} -> {len(v)} vertici, {len(f)} triangoli')
    return m


# ---------------------------------------------------------------- carrozzeria
def body(p):
    p = p.copy()
    p[..., 0] = np.abs(p[..., 0])
    hull = loft(p, [
        (2.98, 0, .235, .12, .05, 2.2), (2.90, 0, .245, .20, .085, 2.4), (2.6, 0, .30, .26, .15, 2.6), (2.2, 0, .365, .31, .215, 2.8),
        (1.7, 0, .425, .38, .29, 3.0), (1.2, 0, .46, .48, .345, 3.2), (.75, 0, .465, .60, .39, 3.4), (.3, 0, .455, .68, .41, 3.4),
        (-.2, 0, .455, .70, .45, 3.2), (-.7, 0, .42, .62, .48, 2.8), (-1.3, 0, .37, .40, .40, 2.6), (-1.9, 0, .34, .20, .24, 2.4), (-2.12, 0, .34, .13, .15, 2.2),
    ], .04)
    # Spalle dell'abitacolo e poggiatesta
    rim = loft(p, [(.72, .235, .60, .10, .06, 2.4), (.3, .285, .635, .13, .09, 2.4), (-.1, .285, .67, .16, .14, 2.4), (-.42, .20, .70, .24, .20, 2.4)], .05)
    d = smin(hull, rim, .06)
    # Cofano motore con presa d'aria e pinna
    cover = loft(p, [(-.27, 0, .80, .30, .36, 2.4), (-.5, 0, .785, .34, .43, 2.3), (-.9, 0, .70, .30, .47, 2.2), (-1.4, 0, .575, .20, .40, 2.1), (-2.0, 0, .44, .09, .22, 2.0)], .025)
    d = smin(d, cover, .09)
    # Fiancate: bocca larga, scavo sotto e coda a "bottiglia"
    pod = loft(p, [
        (.50, .52, .50, .40, .20, 4.0), (.36, .53, .485, .45, .27, 3.8), (.0, .525, .455, .47, .33, 3.4), (-.5, .46, .395, .44, .33, 3.0),
        (-1.0, .35, .325, .34, .27, 2.6), (-1.45, .24, .27, .22, .18, 2.4), (-1.8, .16, .25, .10, .09, 2.2),
    ], .025)
    pod = smax(pod, -ellipsoid(p, (.80, .16, .12), (.30, .20, .85)), .05)
    d = smin(d, pod, .055)
    # Condotti
    d = smax(d, -loft(p, [(.62, .53, .50, .32, .125, 3.6), (.28, .52, .49, .28, .11, 3.6), (.1, .5, .48, .15, .06, 3)], .02), .018)
    d = smax(d, -loft(p, [(-.1, 0, .855, .20, .17, 2.6), (-.42, 0, .855, .17, .14, 2.6), (-.6, 0, .85, .08, .06, 2.4)], .02), .014)
    # Apertura dell'abitacolo
    pit = loft(p, [(.66, 0, .76, .32, .54, 3.0), (.45, 0, .69, .44, .54, 3.2), (.0, 0, .68, .47, .60, 3.2), (-.26, 0, .72, .38, .56, 3.0)], .03)
    d = smax(d, -pit, .024)
    return d


# ---------------------------------------------------------------- volante (piano xy, il pilota lo guarda da -z)
GRIP = [(.112, .068, .000), (.130, .042, -.002), (.1355, .005, -.004), (.131, -.034, -.002), (.114, -.066, .002)]


def housing(p):
    p = p.copy()
    p[..., 0] = np.abs(p[..., 0])
    d = box(p, (0, .004, .004), (.086, .060, .0135), .012)
    d = smin(d, capsule(p, (.05, .060, .003), (.108, .070, .000), .0135, .0115, (1, 1, .85)), .014)
    d = smin(d, capsule(p, (.045, -.055, .003), (.108, -.069, .002), .0125, .0105, (1, 1, .85)), .014)
    d = smin(d, box(p, (0, -.062, .004), (.040, .016, .011), .010), .012)
    d = smin(d, capsule(p, (0, 0, .01), (0, 0, .055), .034, .026), .012)       # mozzo
    d = smax(d, -box(p, (0, .024, -.0125), (.050, .031, .006), .004), .002)     # sede dello schermo
    return d


def grips(p):
    p = p.copy()
    p[..., 0] = np.abs(p[..., 0])
    d = chain(p, GRIP, [.0125, .0165, .0178, .0165, .0125], .012)
    d = smin(d, ellipsoid(p, (.121, .047, -.010), (.013, .017, .011)), .010)    # appoggio del pollice
    # Solchi delle dita sul retro
    d = d + .0011 * np.cos((p[..., 1] - .003) * 2 * np.pi / .0215) * np.clip(p[..., 2] / .012, 0, 1)
    return d


# ---------------------------------------------------------------- mano sinistra guantata
def glove(p):
    fingers = [(.029, .0104, .000), (.0075, .0108, .003), (-.0140, .0104, .001), (-.0340, .0092, -.004)]
    d = None
    for i, (y, r, ext) in enumerate(fingers):
        a = .10 * (i - 1.3)
        pts = [(.1685, y, .002), (.1640, y + .001, .030 + ext), (.1420, y + .002 - a * .006, .0385 + ext * .7),
               (.1180, y + .002 - a * .012, .0300 + ext * .4), (.1065, y + .001 - a * .012, .0100), (.1070, y - a * .010, -.0060)]
        f = chain(p, pts, [r * 1.1, r * 1.13, r * 1.02, r * .98, r * .93, r * .86], .004)
        # Pieghe alle articolazioni
        for q in (pts[1], pts[2], pts[3]):
            dist = np.linalg.norm(p - np.array(q, dtype=np.float32), axis=-1)
            f = f + .0007 * np.exp(-((dist - r * 1.05) / .0022) ** 2) * np.cos((p[..., 0] + p[..., 2]) * 2 * np.pi / .0055)
        d = f if d is None else smin(d, f, .0035)
    palm = ellipsoid(p, (.1700, -.0030, -.0190), (.0165, .0430, .0440))
    palm = smin(palm, ellipsoid(p, (.1610, -.0080, -.0300), (.0190, .0290, .0230)), .014)
    d = smin(d, palm, .012)
    thumb = chain(p, [(.1650, -.0140, -.0400), (.1530, .0060, -.0390), (.1400, .0270, -.0330), (.1300, .0440, -.0285), (.1240, .0560, -.0245)],
                  [.0165, .0142, .0122, .0116, .0096], .006)
    d = smin(d, thumb, .009)
    wrist = capsule(p, (.1710, -.0100, -.0480), (.1850, -.0380, -.0980), .0265, .0275, (.86, 1.05, 1))
    d = smin(d, wrist, .018)
    # Pieghe del polso e polsino svasato con elastico
    ax = np.array([.232, -.464, -.829], dtype=np.float32)
    ax = ax / np.linalg.norm(ax)
    t = (p - np.array([.1710, -.0100, -.0480], dtype=np.float32)) @ ax
    d = d + .0011 * np.cos(t * 2 * np.pi / .0085) * np.exp(-((t - .030) / .012) ** 2)
    cuff = capsule(p, (.1840, -.0360, -.0940), (.1990, -.0660, -.1470), .0335, .0385, (.92, 1.02, 1))
    d = smin(d, cuff, .004)
    d = d - .0012 * np.exp(-((t - .108) / .0022) ** 2)
    # Il guanto non attraversa l'impugnatura
    return smax(d, -(grips(p) - .0006), .0015)


# ---------------------------------------------------------------- manica della tuta: dal polso (origine) lungo +z
def sleeve(p):
    t = np.clip(p[..., 2] / .52, 0, 1)
    r = .0385 + .024 * t ** .8
    ang = np.arctan2(p[..., 1], p[..., 0])
    folds = .0035 * np.sin(p[..., 2] * 78 + 1.5 * np.sin(ang + .6)) * (.35 + .65 * np.exp(-((p[..., 2] - .20) / .13) ** 2))
    folds += .0022 * np.sin(p[..., 2] * 41 + 2.2 * np.cos(ang * 2))
    d = np.hypot(p[..., 0] / .95, p[..., 1] / 1.05) - r - folds * np.clip(p[..., 2] / .03, 0, 1)
    return smax(d * .8, np.maximum(-p[..., 2] - .012, p[..., 2] - .52), .010)


if __name__ == '__main__':
    out = sys.argv[1] if len(sys.argv) > 1 else 'public/models/car.glb'
    scene = trimesh.Scene()
    for name, m in {
        'body': mesh(body, (-.82, .05, -2.2), (.82, 1.08, 3.06), .010, 34000),
        'housing': mesh(housing, (-.13, -.095, -.02), (.13, .095, .075), .0016, 7000),
        'grips': mesh(grips, (-.165, -.095, -.035), (.165, .095, .03), .0016, 5000),
        'glove': mesh(glove, (.085, -.125, -.20), (.25, .085, .065), .0014, 15000),
        'sleeve': mesh(sleeve, (-.08, -.085, -.03), (.08, .085, .54), .004, 3500),
    }.items():
        m.visual = trimesh.visual.ColorVisuals(m)
        scene.add_geometry(m, node_name=name, geom_name=name)
    data = scene.export(file_type='glb', include_normals=True)
    open(out, 'wb').write(data)
    print(out, len(data) // 1024, 'KB')
