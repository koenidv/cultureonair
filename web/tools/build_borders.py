"""Traces smooth vector outlines for every country from the lookup map, so what is drawn is what is tuned.

    .venv/bin/pip install contourpy     (on top of the packages for build_planet.py)
    .venv/bin/python tools/build_borders.py <country-index-png> src/countries.json public/planet

Run after build_planet.py: coastal stretches are nudged just offshore using shape.webp.

borders.bin: u16 loop count, then per loop u8 country id, u16 point count (padded to 4 bytes),
then all points as int16 lon, int16 lat (180 deg = 32767) and all flags as u8:
0 coast, 1 land border, 2 land border already drawn by the neighbour.
"""
import json
import sys
import numpy as np
from contourpy import contour_generator
from PIL import Image
from scipy import ndimage as ndi

INDEX_PNG, COUNTRIES, OUT = sys.argv[1:4]
Image.MAX_IMAGE_PIXELS = None
ids = np.asarray(Image.open(INDEX_PNG).convert('RGB'))[..., 0]
H, W = ids.shape
countries = json.load(open(COUNTRIES))
ocean = np.array([True] + [bool(c.get('ocean')) for c in countries] + [True] * (255 - len(countries)))
sdf = np.asarray(Image.open(f'{OUT}/shape.webp').convert('RGB'))[..., 0].astype(np.float32) / 127.5 - 1
sdf = ndi.gaussian_filter(sdf * 1.5, .8)                 # degrees, positive on land
gy, gx = np.gradient(sdf)
SCALE = W / sdf.shape[1]
at = lambda a, x, y: ndi.map_coordinates(a, [(y + .5) / SCALE - .5, (x + .5) / SCALE - .5], order=1, mode='nearest')


def simplify(p, tol):
    """Douglas-Peucker, iterative."""
    keep = np.zeros(len(p), bool); keep[[0, -1]] = True; stack = [(0, len(p) - 1)]
    while stack:
        a, b = stack.pop()
        if b - a < 2: continue
        d, q = p[b] - p[a], p[a + 1:b] - p[a]
        l = np.hypot(*d)
        dist = np.abs(d[0] * q[:, 1] - d[1] * q[:, 0]) / l if l > 1e-6 else np.hypot(q[:, 0], q[:, 1])
        i = int(dist.argmax())
        if dist[i] > tol: keep[a + 1 + i] = True; stack += [(a, a + 1 + i), (a + 1 + i, b)]
    return keep


loops = []
boxes = ndi.find_objects(ids)
for cid, box in enumerate(boxes, 1):
    if box is None or cid > len(countries) or ocean[cid]: continue
    pad = 8
    y0, y1 = max(0, box[0].start - pad), min(H, box[0].stop + pad)
    x0, x1 = max(0, box[1].start - pad), min(W, box[1].stop + pad)
    crop = ids[y0:y1, x0:x1]
    mask = np.pad((crop == cid).astype(np.float32), 1)
    total = mask.sum()
    soft = ndi.gaussian_filter(mask, 1.5 if total > 400 else .7)
    other = ndi.maximum_filter(np.where(ocean[crop] | (crop == cid), 0, crop), 5)
    rings = contour_generator(z=soft).lines(.5)
    areas = [abs(np.sum(r[:-1, 0] * r[1:, 1] - r[1:, 0] * r[:-1, 1])) / 2 for r in rings]
    biggest = max(areas, default=0)
    for r, area in zip(rings, areas):
        if len(r) < 5 or (area < 60 and area < biggest): continue
        x, y = r[:, 0] - 1 + x0, r[:, 1] - 1 + y0
        nb = other[np.clip(np.round(r[:, 1] - 1).astype(int), 0, crop.shape[0] - 1), np.clip(np.round(r[:, 0] - 1).astype(int), 0, crop.shape[1] - 1)]
        land = ndi.median_filter((nb > 0).astype(np.uint8), 7, mode='wrap')
        flag = np.where(land == 0, 0, np.where(nb > cid, 1, 2)).astype(np.uint8)
        # Coast: walk along the distance field until just offshore of the drawn beach.
        px, py = x.copy(), y.copy()
        for _ in range(8):
            g = np.stack([at(gx, px, py), at(gy, px, py)]) / SCALE
            step = (at(sdf, px, py) + .10) / np.maximum((g ** 2).sum(0), 3e-4)
            s = np.clip(np.hypot(*g) * np.abs(step), 1e-6, None)
            k = np.minimum(1, 2 / s) * .8
            px, py = px - g[0] * step * k, py - g[1] * step * k
        w = ndi.gaussian_filter1d((land == 0).astype(float), 3, mode='wrap')
        off = np.hypot(px - x, py - y); w *= np.clip(2 - off / 10, 0, 1)
        x, y = x + (px - x) * w, y + (py - y) * w
        x, y = (ndi.gaussian_filter1d(v[:-1], 1.6, mode='wrap') for v in (x, y))
        flag = flag[:-1]
        p = np.c_[np.r_[x, x[0]], np.r_[y, y[0]]]; f = np.r_[flag, flag[0]]
        keep = simplify(p, .22)
        keep[1:-1] |= np.diff(f)[:-1] != 0
        lon = (p[keep, 0] + .5) / W * 360 - 180; lat = 90 - (p[keep, 1] + .5) / H * 180
        loops.append((cid, np.c_[lon, lat], f[keep]))

head = np.zeros(len(loops), [('id', 'u1'), ('pad', 'u1'), ('n', '<u2')])
head['id'] = [l[0] for l in loops]; head['n'] = [len(l[1]) for l in loops]
pts = np.round(np.clip(np.concatenate([l[1] for l in loops]) / 180, -1, 1) * 32767).astype('<i2')
with open(f'{OUT}/borders.bin', 'wb') as fh:
    fh.write(np.array([len(loops), 0], '<u2').tobytes() + head.tobytes() + pts.tobytes() + np.concatenate([l[2] for l in loops]).tobytes())
print(len(loops), 'loops', len(pts), 'points', len({l[0] for l in loops}), 'countries')
