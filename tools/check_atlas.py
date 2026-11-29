"""Check that the 2D-packed PNG atlas and the GLSL sampling math agree with the .cube.

Mirrors the fragment shader exactly: lutFetch(r, g, b) reads pixel (x=b, y=r*N+g),
lutSample does the same trilinear blend. If the PNG were packed with another axis
order, the error against the .cube would be large.
"""
import numpy as np
from PIL import Image

N = 33
CUBE = "luts/dark-moody.cube"
ATLAS = "web/luts/dark-moody.png"


def load_cube(path):
    vals = []
    size = 0
    for line in open(path):
        line = line.strip()
        if not line:
            continue
        if line.startswith("LUT_3D_SIZE"):
            size = int(line.split()[1])
            continue
        if line.startswith(("#", "TITLE", "DOMAIN")):
            continue
        parts = line.split()
        if len(parts) == 3:
            vals.append([float(x) for x in parts])
    return size, np.array(vals).reshape(size, size, size, 3).transpose(2, 1, 0, 3)


def lut_fetch(atlas, r, g, b):
    x = np.clip(np.asarray(b).astype(int), 0, N - 1)
    y = np.clip(np.asarray(r).astype(int) * N + np.asarray(g).astype(int), 0, N * N - 1)
    return atlas[y, x]


def lut_sample(atlas, rgb):
    p = np.clip(rgb, 0, 1) * (N - 1)
    i0 = np.floor(p).astype(int)
    f = p - i0
    r0, g0, b0 = i0[..., 0], i0[..., 1], i0[..., 2]
    r1 = np.minimum(r0 + 1, N - 1)
    g1 = np.minimum(g0 + 1, N - 1)
    b1 = np.minimum(b0 + 1, N - 1)
    c000 = lut_fetch(atlas, r0, g0, b0)
    c001 = lut_fetch(atlas, r0, g0, b1)
    c010 = lut_fetch(atlas, r0, g1, b0)
    c011 = lut_fetch(atlas, r0, g1, b1)
    c100 = lut_fetch(atlas, r1, g0, b0)
    c101 = lut_fetch(atlas, r1, g0, b1)
    c110 = lut_fetch(atlas, r1, g1, b0)
    c111 = lut_fetch(atlas, r1, g1, b1)
    fx = f[..., 0:1]
    fy = f[..., 1:2]
    fz = f[..., 2:3]
    c00 = c000 + (c100 - c000) * fx
    c01 = c001 + (c101 - c001) * fx
    c10 = c010 + (c110 - c010) * fx
    c11 = c011 + (c111 - c011) * fx
    c0 = c00 + (c10 - c00) * fy
    c1 = c01 + (c11 - c01) * fy
    return c0 + (c1 - c0) * fz


def reference(cube, rgb):
    """Trilinear straight off the .cube data, independent of the atlas layout."""
    size = cube.shape[0]
    p = np.clip(rgb, 0, 1) * (size - 1)
    i0 = np.floor(p).astype(int)
    f = p - i0
    out = np.zeros_like(rgb)
    for dr in (0, 1):
        for dg in (0, 1):
            for db in (0, 1):
                w = (f[..., 0] if dr else 1 - f[..., 0])
                w = w * (f[..., 1] if dg else 1 - f[..., 1])
                w = w * (f[..., 2] if db else 1 - f[..., 2])
                out += w[..., None] * cube[i0[..., 0] + dr, i0[..., 1] + dg, i0[..., 2] + db]
    return out


size, cube = load_cube(CUBE)
atlas = np.asarray(Image.open(ATLAS).convert("RGB"), dtype=np.float64) / 255.0
assert atlas.shape == (size * size, size, 3), atlas.shape

r, g, b = np.meshgrid(np.arange(size), np.arange(size), np.arange(size), indexing="ij")
grid_err = np.abs(lut_fetch(atlas, r, g, b) - cube).max()
print("every atlas pixel vs .cube: max error %.5f (%.2f/255)" % (grid_err, grid_err * 255))

rng = np.random.default_rng(7)
probe = rng.random((20000, 3))
err = np.abs(lut_sample(atlas, probe) - reference(cube, probe))
print("random colours through shader math: max %.4f, mean %.4f (%.2f/255 mean)"
      % (err.max(), err.mean(), err.mean() * 255))

for name, colour in [("black", (0, 0, 0)), ("mid grey", (0.5, 0.5, 0.5)),
                     ("skin", (0.85, 0.62, 0.45)), ("blue", (0.1, 0.2, 0.9))]:
    c = np.array(colour, dtype=float)
    print("%-9s atlas -> %s   cube -> %s"
          % (name, np.round(lut_sample(atlas, c), 3), np.round(reference(cube, c), 3)))
