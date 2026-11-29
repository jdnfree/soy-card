"""Verify LUT loading order by reproducing the reference 'after' image."""
import numpy as np
from PIL import Image


def load_cube(path):
    size = None
    vals = []
    for line in open(path):
        line = line.strip()
        if not line:
            continue
        if line.startswith('LUT_3D_SIZE'):
            size = int(line.split()[1])
            continue
        if line.startswith(('#', 'TITLE', 'DOMAIN')):
            continue
        parts = line.split()
        if len(parts) == 3:
            vals.append([float(x) for x in parts])
    # .cube spec: red component varies fastest -> flat index = b*N^2 + g*N + r
    return size, np.array(vals, dtype=np.float64).reshape(size, size, size, 3).transpose(2, 1, 0, 3)


def apply_lut(img, lut, size):
    """Trilinear interpolation, matching what the GPU shader will do."""
    x = img[..., :3].astype(np.float64)
    p = x * (size - 1)
    i0 = np.clip(np.floor(p).astype(int), 0, size - 2)
    f = p - i0
    out = np.zeros_like(x)
    for dr in (0, 1):
        for dg in (0, 1):
            for db in (0, 1):
                w = (f[..., 0] if dr else 1 - f[..., 0])
                w = w * (f[..., 1] if dg else 1 - f[..., 1])
                w = w * (f[..., 2] if db else 1 - f[..., 2])
                w = w[..., None]
                out += w * lut[i0[..., 0] + dr, i0[..., 1] + dg, i0[..., 2] + db]
    return np.clip(out, 0, 1)


size, lut = load_cube('../../dark-moody/dark_moody_reverse.cube')
before = np.asarray(Image.open('../../dark-moody/before.jpg').convert('RGB')) / 255.0
after = np.asarray(Image.open('../../dark-moody/after.jpg').convert('RGB')) / 255.0
print('shapes', before.shape, after.shape)
res = apply_lut(before, lut, size)
h = min(res.shape[0], after.shape[0]); w = min(res.shape[1], after.shape[1])
mae = np.abs(res[:h, :w] - after[:h, :w]).mean() * 255
print('MAE vs reference after.jpg: %.2f/255 (%.2f%%)' % (mae, mae / 255 * 100))
Image.fromarray((res * 255).round().astype(np.uint8)).save('/tmp/verify_out.png')
