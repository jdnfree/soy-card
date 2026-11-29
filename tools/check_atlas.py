"""Verify every web LUT atlas matches its .cube exactly (within 8-bit rounding)."""
import os
import numpy as np
from PIL import Image

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LUT_DIR = os.path.join(ROOT, 'luts')
WEB_DIR = os.path.join(ROOT, 'web', 'luts')

def load_cube(path):
    size, vals = None, []
    for line in open(path):
        line = line.strip()
        if not line or line.startswith('#'):
            continue
        if line.startswith('LUT_3D_SIZE'):
            size = int(line.split()[1]); continue
        if line.startswith(('TITLE', 'DOMAIN')):
            continue
        p = line.split()
        if len(p) == 3:
            vals.append([float(x) for x in p])
    arr = np.array(vals, dtype=np.float64).reshape(size, size, size, 3)   # r fastest
    return arr.transpose(2, 1, 0, 3)                                       # [r][g][b]

bad = 0
checked = 0
for f in sorted(os.listdir(WEB_DIR)):
    if not f.endswith('.png'):
        continue
    slug = f[:-4]
    cube = os.path.join(LUT_DIR, slug + '.cube')
    if not os.path.exists(cube):
        print('no cube for', slug); bad += 1; continue
    lut = load_cube(cube)
    img = np.asarray(Image.open(os.path.join(WEB_DIR, f)).convert('RGB'))
    n = lut.shape[0]
    atlas = lut.reshape(n * n, n, 3)
    diff = np.abs(atlas * 255.0 - img.astype(np.float64))
    # the PNG is rounded to 8 bit, so anything above 1/255 means the packing is wrong
    m = diff.max()
    checked += 1
    if m > 0.51:
        print('MISMATCH', slug, round(float(m), 3)); bad += 1
print('checked %d atlases, %d problems' % (checked, bad))

# cross-check the shader sampling formula against the cube on random colours
def shader_sample(img, n, c):
    x = int(round((c[2]) * (n - 1)))
    idx = np.clip(np.floor(np.array(c) * (n - 1)).astype(int), 0, n - 2)
    f = np.array(c) * (n - 1) - idx
    out = np.zeros(3)
    for dr in (0, 1):
        for dg in (0, 1):
            for db in (0, 1):
                w = (f[0] if dr else 1 - f[0]) * (f[1] if dg else 1 - f[1]) * (f[2] if db else 1 - f[2])
                out += w * img[(idx[0] + dr) * n + (idx[1] + dg), idx[2] + db] / 255.0
    return out

rng = np.random.default_rng(3)
slug = 'dark-moody-presets'
lut = load_cube(os.path.join(LUT_DIR, slug + '.cube'))
img = np.asarray(Image.open(os.path.join(WEB_DIR, slug + '.png')).convert('RGB'))
errs = []
for _ in range(200):
    c = rng.uniform(0, 1, 3)
    errs.append(np.abs(shader_sample(img, 33, c) - lut[min(int(round(c[0]*32)),32), min(int(round(c[1]*32)),32), min(int(round(c[2]*32)),32)]).mean())
print('shader-vs-cube mean %.4f/255 max %.4f/255' % (np.mean(errs)*255, np.max(errs)*255))
