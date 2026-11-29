import numpy as np

def load_cube(path):
    size = None
    vals = []
    for l in open(path):
        l = l.strip()
        if not l:
            continue
        if l.startswith('LUT_3D_SIZE'):
            size = int(l.split()[1])
            continue
        if l.startswith('#') or l.startswith('TITLE') or l.startswith('DOMAIN'):
            continue
        p = l.split()
        if len(p) == 3:
            vals.append([float(x) for x in p])
    return size, np.array(vals).reshape(size, size, size, 3)  # [r][g][b]

N, cube = load_cube('work/dark-moody/dark_moody_reverse.cube')
print('size', N, cube.shape, cube.min(), cube.max())

def curve(x, gain, gamma, lift):
    return np.clip(gain * np.power(np.clip(x, 0, 1), gamma) + lift, 0, 1)

GR = (0.740, 1.68, 0.015)
GG = (0.767, 1.66, 0.014)
GB = (0.814, 1.56, 0.008)

idx = np.arange(N) / (N - 1)
R, G, B = np.meshgrid(idx, idx, idx, indexing='ij')
cin = np.stack([R, G, B], -1)
pre = np.stack([curve(cin[..., 0], *GR),
                curve(cin[..., 1], *GG),
                curve(cin[..., 2], *GB)], -1)

def rgb_to_hsv_np(rgb):
    r, g, b = rgb[..., 0], rgb[..., 1], rgb[..., 2]
    mx = rgb.max(-1); mn = rgb.min(-1); d = mx - mn
    v = mx
    s = np.where(mx > 1e-8, d / np.maximum(mx, 1e-8), 0.0)
    h = np.zeros_like(r)
    m = d > 1e-8
    with np.errstate(invalid='ignore', divide='ignore'):
        hr = ((g - b) / d) % 6
        hg = ((b - r) / d) + 2
        hb = ((r - g) / d) + 4
    cond_r = m & (mx == r)
    cond_g = m & (mx == g) & ~cond_r
    cond_b = m & (mx == b) & ~cond_r & ~cond_g
    h = np.where(cond_r, hr, np.where(cond_g, hg, np.where(cond_b, hb, 0))) / 6.0
    return h % 1.0, s, v

hp, sp, vp = rgb_to_hsv_np(pre)
ho, so, vo = rgb_to_hsv_np(cube)
ratio = np.where(sp > 0.05, so / np.maximum(sp, 1e-6), np.nan)
dh = ((ho - hp + 0.5) % 1.0) - 0.5

# how much of the cube is explained by the curve alone?
print('curve-only MAE', np.abs(pre - cube).mean() * 255)
print('curve-only max', np.abs(pre - cube).max() * 255)

bins = np.linspace(0, 1, 49)
print('hue_deg n ratio_med p10 p90 dh_med v_med')
for i in range(48):
    m = (hp >= bins[i]) & (hp < bins[i + 1]) & np.isfinite(ratio)
    if m.sum() < 10:
        continue
    print(f'{(bins[i]+bins[i+1])/2*360:6.1f} {m.sum():6d} {np.nanmedian(ratio[m]):7.3f} '
          f'{np.nanpercentile(ratio[m],10):7.3f} {np.nanpercentile(ratio[m],90):7.3f} '
          f'{np.nanmedian(dh[m])*360:7.2f} {np.nanmedian(vp[m]):6.3f}')
