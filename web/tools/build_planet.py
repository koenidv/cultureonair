"""Bakes real geodata into the stylised maps the web planet uses.

    python3 -m venv .venv && .venv/bin/pip install numpy scipy pillow pyshp
    .venv/bin/python tools/build_planet.py <source-dir> <country-index-png> public/planet

<source-dir> needs (all public domain / open data):
  t/{x}_{y}.png   terrarium elevation tiles, zoom 4 (s3.amazonaws.com/elevation-tiles-prod/terrarium/4/x/y.png)
  bm.jpg          NASA Blue Marble, world.topo.200407 5400x2700
  ne/             Natural Earth 10m: land, minor_islands, lakes, populated_places_simple

Output:
  color*.webp   land palette (continues under the sea so coasts never bleed)
  shape*.webp   R signed coast distance, G signed sqrt height/depth
  relief*.webp  RG tangent normal (east, north), B forest density
  props.bin     int16 xyz direction, u16 ground height, u8 type, u8 scale per prop
  countries.bin run-length encoded country lookup
"""
import sys
import numpy as np
import shapefile
from PIL import Image, ImageDraw
from scipy import ndimage as ndi

SRC, INDEX_PNG, OUT = sys.argv[1:4]
Image.MAX_IMAGE_PIXELS = None
W, H = 4096, 2048
RADIUS = 768.0            # world units, same as the Unity project
COAST_RANGE = 1.5         # degrees covered by the coast distance channel
HEIGHT_MAX = 16.0         # world units at height 1.0
rng = np.random.default_rng(7)
UNITS_PER_DEG = RADIUS * np.pi / 180

lat = 90 - (np.arange(H) + .5) * 180 / H
lon = -180 + (np.arange(W) + .5) * 360 / W
sm = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))
wrap = lambda a, s: ndi.gaussian_filter(a, s, mode=('nearest', 'wrap'))


# --- vector layers -----------------------------------------------------------
def raster(names, w, h, minrank=99):
    im = Image.new('L', (w, h)); d = ImageDraw.Draw(im)
    for name in names:
        r = shapefile.Reader(f'{SRC}/ne/{name}')
        fields = [f[0].lower() for f in r.fields[1:]]
        for sr in r.iterShapeRecords():
            if 'scalerank' in fields and (sr.record[fields.index('scalerank')] or 0) > minrank: continue
            s = sr.shape
            if not s.points: continue
            p = np.array(s.points)[:, :2]
            q = np.c_[(p[:, 0] + 180) / 360 * w, (90 - p[:, 1]) / 180 * h]
            parts = list(s.parts) + [len(p)]
            rings = [(q[a:b], p[a:b]) for a, b in zip(parts, parts[1:])]
            area = lambda g: np.sum(g[:-1, 0] * g[1:, 1] - g[1:, 0] * g[:-1, 1])
            for fill, sign in ((255, -1), (0, 1)):      # shapefile outers are clockwise
                for g, raw in rings:
                    if np.sign(area(raw)) == sign and len(g) > 2:
                        d.polygon([tuple(x) for x in g], fill=fill)
    return np.asarray(im) > 127


def distance(mask, reach):
    """Distance in degrees to the nearest True pixel, corrected for latitude."""
    h, w = mask.shape; deg = 180 / h; pad = int(reach / deg) + 4
    out = np.empty((h, w), np.float32); step = 64
    for y in range(0, h, step):
        a, b = max(0, y - pad), min(h, y + step + pad)
        c = max(np.cos(np.radians(90 - (y + step / 2) * deg)), .04)
        wp = min(int(reach / deg / c) + 4, w // 2)
        m = np.concatenate([mask[a:b, -wp:], mask[a:b], mask[a:b, :wp]], 1)
        if not m.any(): out[y:y + step] = reach; continue
        d = ndi.distance_transform_edt(~m, sampling=(deg, deg * c))
        out[y:y + step] = d[y - a:y - a + min(step, h - y), wp:wp + w]
    return np.minimum(out, reach)


half = lambda a: a.reshape(H, a.shape[0] // H, W, a.shape[1] // W).mean((1, 3))
print('coast')
land = raster(['ne_10m_land', 'ne_10m_minor_islands'], 2 * W, 2 * H) & ~raster(['ne_10m_lakes'], 2 * W, 2 * H, minrank=4)
signed = lambda m: distance(~m, COAST_RANGE) - distance(m, COAST_RANGE)
sdf = wrap(signed(land), 1.6)
# Islands too small to notice (or to land a playlist on) get gently inflated.
lab, n = ndi.label(land)
area = ndi.sum_labels(np.cos(np.radians(90 - (np.arange(2 * H) + .5) * 90 / H))[:, None] * land, lab, np.arange(n + 1))
tiny = land & (area[lab] * (90 / H) ** 2 < .35)
sdf = np.maximum(sdf, wrap(signed(tiny), 1.0) + .09)
sdf = half(sdf)

# --- elevation ---------------------------------------------------------------
print('height')
merc = np.zeros((4096, 4096), np.float32)
for x in range(16):
    for y in range(16):
        t = np.asarray(Image.open(f'{SRC}/t/{x}_{y}.png').convert('RGB')).astype(np.float32)
        merc[y * 256:y * 256 + 256, x * 256:x * 256 + 256] = t[..., 0] * 256 + t[..., 1] + t[..., 2] / 256 - 32768
phi = np.radians(np.clip(lat, -85, 85))
my = (1 - np.arcsinh(np.tan(phi)) / np.pi) / 2 * 4096 - .5
elev = ndi.map_coordinates(merc, np.meshgrid(my, np.arange(W), indexing='ij'), order=1, mode='nearest')
hl = np.maximum(elev, 0)
relief = hl - wrap(hl, 14)
ridge = np.clip(relief / 1700, -.12, 1)
height = 3.2 * (hl / 5000) ** .8 + 11 * np.maximum(ridge, 0) ** .85 * sm(300, 1500, hl) + 1.5 * ridge
height *= sm(84.5, 83, lat)[:, None]                      # no elevation data beyond web mercator
height = np.maximum(wrap(height, .8), 0) * sm(0, .35, sdf)
height += 1.1 * sm(-.02, .10, sdf)                       # chunky plateau edge at every coast
height = np.clip(height, 0, HEIGHT_MAX)
depth = np.clip(wrap(np.maximum(-elev, 0), 2) / 6000, 0, 1)

px = UNITS_PER_DEG * 180 / H
cosl = np.maximum(np.cos(np.radians(lat)), .05)[:, None]
gx = (np.roll(height, -1, 1) - np.roll(height, 1, 1)) / (2 * px * cosl)
gy = -np.gradient(height, axis=0) / px
nz = 1 / np.sqrt(gx ** 2 + gy ** 2 + 1)
nx, ny = -gx * nz, -gy * nz

# --- biomes ------------------------------------------------------------------
print('biomes')
bm = np.asarray(Image.open(f'{SRC}/bm.jpg').convert('RGB').resize((W, H), Image.LANCZOS)).astype(np.float32)
# spread land colour out over the sea so the coast stays clean
solid = (half(land.astype(np.float32)) > .9) & (bm.max(-1) > 30)
idx = ndi.distance_transform_edt(~solid, return_distances=False, return_indices=True)
bm = bm[idx[0], idx[1]]
bm = np.stack([wrap(bm[..., i], 2.2) for i in range(3)], -1)
#            Blue Marble colour    palette     forest
BIOMES = [((18, 44, 14),   '#37ab62', 1.00),   # rainforest / dense taiga
          ((42, 68, 26),   '#58bf5b', .80),    # woodland
          ((74, 92, 42),   '#8bd15a', .34),    # meadow
          ((122, 120, 68), '#b4d35c', .12),    # savanna
          ((158, 140, 94), '#ecd06b', .03),    # steppe
          ((212, 186, 138),'#ffdf98', .00),    # sand desert
          ((178, 122, 78), '#f9b066', .01),    # red desert
          ((134, 100, 60), '#f3a45c', .05),    # outback
          ((120, 112, 92), '#a9bd84', .04),    # tundra / rock
          ((238, 240, 242),'#f6fbff', .00)]    # ice
hexrgb = lambda h: np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)], np.float32)
wts = np.stack([np.exp(-((np.sqrt(bm) - np.sqrt(np.array(c, np.float32))) ** 2).sum(-1) / 1.8) for c, _, _ in BIOMES], -1) + 1e-9
polar = sm(-60, -66, lat)[:, None]
wts[..., -1] += polar * 50
wts /= wts.sum(-1, keepdims=True)
color = wts @ np.stack([hexrgb(h) for _, h, _ in BIOMES])
forest = wts @ np.array([f for *_, f in BIOMES], np.float32)
snow = sm(3600, 5200, .62 * hl + 5200 * np.maximum(ridge, 0) + 42 * np.maximum(np.abs(lat)[:, None] - 30, 0))[..., None]
rock = (sm(.16, .5, ridge) * .55)[..., None]
color = color * (1 - rock) + hexrgb('#b7a08c') * rock
color = color * (1 - snow) + hexrgb('#f6fbff') * snow
forest = forest * (1 - snow[..., 0]) * (1 - rock[..., 0]) * sm(.02, .16, sdf)


# --- textures ----------------------------------------------------------------
def save(name, chans, **kw):
    im = Image.fromarray(np.clip(np.round(np.stack(chans, -1)), 0, 255).astype(np.uint8))
    im.save(f'{OUT}/{name}.webp', method=6, **kw)
    im.resize((W // 2, H // 2), Image.BOX).save(f'{OUT}/{name}_2k.webp', method=6, **kw)

print('textures')
g = np.where(sdf > 0, np.sqrt(height / HEIGHT_MAX), -np.sqrt(depth))
save('color', [color[..., i] for i in range(3)], quality=88)
save('shape', [127.5 + 127.5 * sdf / COAST_RANGE, 127.5 + 127.5 * g, 0 * g], lossless=True)
save('relief', [127.5 + 127.5 * nx, 127.5 + 127.5 * ny, 255 * forest], lossless=True)

# --- props -------------------------------------------------------------------
print('props')
CONIFER, ROUND, PALM, CACTUS, HOUSE, TOWER = range(6)
def sample(a, la, lo):
    return a[np.clip(((90 - la) / 180 * H).astype(int), 0, H - 1), ((lo + 180) / 360 * W).astype(int) % W]

rows = []
SPACING = 3.1
for la0 in np.arange(-58, 74, SPACING / UNITS_PER_DEG):
    n = int(360 * np.cos(np.radians(la0)) * UNITS_PER_DEG / SPACING)
    lo = -180 + (np.arange(n) + rng.random(n) * .9) * 360 / n
    la = la0 + (rng.random(n) - .5) * .9 * SPACING / UNITS_PER_DEG
    f, s, e = sample(forest, la, lo), sample(sdf, la, lo), sample(hl, la, lo)
    desert = sample(wts[..., 5] + wts[..., 6] + wts[..., 7], la, lo)
    clump = .5 + .5 * np.sin(la * 5.1 + 2 * np.sin(lo * 3.3)) * np.sin(lo * 4.7 + 2 * np.sin(la * 3.9))
    tree = rng.random(n) < np.clip(f * (.35 + .9 * clump), 0, .85)
    cact = rng.random(n) < desert * .012
    keep = (tree | cact) & (s > .13)
    con = sm(44, 56, np.abs(la) + e / 220) > rng.random(n)
    palm = (np.abs(la) < 26) & (rng.random(n) < np.where(s < .6, .7, .18))
    kind = np.where(cact & ~tree, CACTUS, np.where(con, CONIFER, np.where(palm, PALM, ROUND)))
    rows.append(np.c_[la, lo, kind, .75 + .5 * rng.random(n)][keep])
trees = np.concatenate(rows)

r = shapefile.Reader(f'{SRC}/ne/ne_10m_populated_places_simple')
cities = []
for rec in r.iterRecords():
    d = {k.lower(): v for k, v in rec.as_dict().items()}
    cap = d['adm0cap'] == 1
    if d['scalerank'] <= 3 or cap or d['pop_max'] > 2.5e6:
        cities.append((d['latitude'], d['longitude'], max(d['pop_max'], 1), cap))
cities.sort(key=lambda c: -c[2])
build, centres = [], []
for la, lo, pop, cap in cities:
    c = np.cos(np.radians(la))
    if any(abs(la - b) < .7 and abs((lo - o) * c) < .7 for b, o in centres): continue
    centres.append((la, lo))
    n = int(np.clip(2.2 * (pop / 1e5) ** .42, 4, 22)); placed = []
    for t in range(n * 14):
        if len(placed) == n: break
        rad = .115 * np.sqrt(t / 2.2); a = t * 2.39996
        p = (la + rad * np.sin(a), lo + rad * np.cos(a) / c)
        if sample(sdf, np.array([p[0]]), np.array([p[1]]))[0] < .06: continue
        placed.append(p)
        big = pop > 1.5e6 and len(placed) < 1 + n * .35
        build.append((*p, TOWER if big else HOUSE, .8 + .45 * rng.random()))
build = np.array(build)
# clear trees out of town
bl = {}
for la, lo in centres: bl.setdefault((int(la // 2), int(lo // 2)), []).append((la, lo))
def in_town(la, lo):
    for i in (-1, 0, 1):
        for j in (-1, 0, 1):
            for b, o in bl.get((int(la // 2) + i, int(lo // 2) + j), ()):
                if (la - b) ** 2 + ((lo - o) * np.cos(np.radians(la))) ** 2 < .16: return True
    return False
trees = trees[[not in_town(a, b) for a, b in trees[:, :2]]]
props = np.concatenate([trees, build])
la, lo = np.radians(props[:, 0]), np.radians(props[:, 1])
xyz = np.c_[np.cos(la) * np.sin(lo), np.sin(la), np.cos(la) * np.cos(lo)]
ground = ndi.map_coordinates(height, [(90 - props[:, 0]) / 180 * H - .5, (props[:, 1] + 180) / 360 * W - .5], order=1, mode='grid-wrap')
rec = np.zeros(len(props), [('p', '<i2', 3), ('h', '<u2'), ('t', 'u1'), ('s', 'u1')])
rec['p'] = np.round(xyz * 32767); rec['h'] = np.round(ground / HEIGHT_MAX * 65535)
rec['t'] = props[:, 2]; rec['s'] = np.round(props[:, 3] * 128)
rec.tofile(f'{OUT}/props.bin')
print(len(trees), 'trees', len(centres), 'cities', len(build), 'buildings')

# --- country lookup ----------------------------------------------------------
idx = np.asarray(Image.open(INDEX_PNG).convert('RGB'))[1::2, 1::2, 0]
out = bytearray(np.array([W, H], '<u2').tobytes())
starts = []
for row in idx:
    cut = np.r_[0, np.flatnonzero(np.diff(row)) + 1]
    starts.append((cut, row[cut]))
out += np.array([len(c) for c, _ in starts], '<u2').tobytes()
out += np.concatenate([c for c, _ in starts]).astype('<u2').tobytes()
out += np.concatenate([v for _, v in starts]).tobytes()
open(f'{OUT}/countries.bin', 'wb').write(out)
