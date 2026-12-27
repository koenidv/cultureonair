"""Models, grooms and renders the Air Tune Curator with Blender as a Python module (pip install bpy).

    python tools/build_curator.py OUT_DIR [--size 480] [--samples 64] [--frames wave:0,idle:12] [--still]
"""
import bpy, sys, math, argparse, os
import numpy as np
from mathutils import Vector, Matrix, Euler

ap = argparse.ArgumentParser()
ap.add_argument('out'); ap.add_argument('--size', type=int, default=480); ap.add_argument('--samples', type=int, default=64)
ap.add_argument('--frames', default='wave:12'); ap.add_argument('--hair', type=float, default=1.0)
A = ap.parse_args()
rng = np.random.default_rng(7)
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def lin(h):
    c = np.array([int(h[i:i + 2], 16) for i in (1, 3, 5)]) / 255
    return np.where(c <= .04045, c / 12.92, ((c + .055) / 1.055) ** 2.4)
NAVY, INK, CREAM, STEEL = map(lin, ('#2e4075', '#151c38', '#fff1d8', '#c3cbdb'))

# --- helpers ---------------------------------------------------------------------------------
def empty(name, at=(0, 0, 0), parent=None):
    o = bpy.data.objects.new(name, None); o.location = at; scene.collection.objects.link(o)
    if parent: o.parent = parent
    return o

def material(name, color, rough=.5, **kw):
    m = bpy.data.materials.new(name); m.use_nodes = True
    b = m.node_tree.nodes['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1); b.inputs['Roughness'].default_value = rough
    for k, v in kw.items(): b.inputs[k.replace('_', ' ')].default_value = v
    return m

def obj(name, verts, faces, mat, parent=None, smooth=True, sub=0):
    me = bpy.data.meshes.new(name); me.from_pydata([tuple(v) for v in verts], [], [tuple(f) for f in faces]); me.update()
    if smooth: me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    o = bpy.data.objects.new(name, me); scene.collection.objects.link(o)
    if mat: me.materials.append(mat)
    if parent: o.parent = parent
    if sub: s = o.modifiers.new('s', 'SUBSURF'); s.levels = s.render_levels = sub
    return o

def grid(nu, nv, f, closed_u=True):
    """Surface from f(u, v), u and v in 0..1."""
    V = [f(i / nu, j / nv) for j in range(nv + 1) for i in range(nu + (0 if closed_u else 1))]
    w = nu if closed_u else nu + 1
    F = [(j * w + i, j * w + (i + 1) % w, (j + 1) * w + (i + 1) % w, (j + 1) * w + i) for j in range(nv) for i in range(nu)]
    return V, F

def ellipsoid(c, r, nu=48, nv=32):
    return grid(nu, nv, lambda u, v: (c[0] + r[0] * math.cos(u * 2 * math.pi) * math.sin(v * math.pi), c[1] + r[1] * math.sin(u * 2 * math.pi) * math.sin(v * math.pi), c[2] - r[2] * math.cos(v * math.pi)))

def tube(points, radius, nu=20, nv=80):
    P = np.array(points, float); n = len(P)
    def at(t):
        x = t * (n - 1); i = min(int(x), n - 2); f = x - i
        a, b, c, d = P[max(i - 1, 0)], P[i], P[i + 1], P[min(i + 2, n - 1)]
        return .5 * (2 * b + (c - a) * f + (2 * a - 5 * b + 4 * c - d) * f * f + (3 * b - a - 3 * c + d) * f ** 3)
    C = [at(j / nv) for j in range(nv + 1)]; T = np.gradient(np.array(C), axis=0); T /= np.linalg.norm(T, axis=1, keepdims=True) + 1e-9
    N = np.cross(T[0], [0.3, 1, .2]); N /= np.linalg.norm(N); frames = []
    for t in T: N = N - t * N.dot(t); N /= np.linalg.norm(N); frames.append((N.copy(), np.cross(t, N)))
    r = radius if callable(radius) else (lambda t: radius * min(1, (max(0, min(t, 1 - t)) * nv * .6 + .02)) ** .5)
    return grid(nu, nv, lambda u, v: C[round(v * nv)] + r(v) * (math.cos(u * 2 * math.pi) * frames[round(v * nv)][0] + math.sin(u * 2 * math.pi) * frames[round(v * nv)][1]))

def lathe(profile, nu=64, axis='x', at=(0, 0, 0), sign=1):
    p = np.array(profile, float)
    def f(u, v):
        x, r = p[round(v * (len(p) - 1))]; a = u * 2 * math.pi
        q = (sign * x, r * math.cos(a), r * math.sin(a)) if axis == 'x' else (r * math.cos(a), r * math.sin(a), x)
        return tuple(np.add(q, at))
    return grid(nu, len(p) - 1, f)

def blend(name, balls, voxel=.045, smooth=14):
    """Melts ellipsoids into one organic skin. Each ball: centre, radii, optional rotation."""
    V, F = [], []
    for c, r, *rot in balls:
        v, f = ellipsoid((0, 0, 0), r, 40, 26); R = Euler(rot[0] if rot else (0, 0, 0)).to_matrix()
        k = len(V); V += [tuple(R @ Vector(x) + Vector(c)) for x in v]; F += [tuple(i + k for i in q) for q in f]
    o = obj(name, V, F, None)
    m = o.modifiers.new('r', 'REMESH'); m.mode = 'VOXEL'; m.voxel_size = voxel; m.use_smooth_shade = True
    m = o.modifiers.new('s', 'SMOOTH'); m.factor = .5; m.iterations = smooth
    e = o.evaluated_get(bpy.context.evaluated_depsgraph_get()); me = bpy.data.meshes.new_from_object(e)
    o.modifiers.clear(); o.data = me; me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
    return o

def sample(o, n):
    me = o.data; me.calc_loop_triangles()
    v = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('co', v); v = v.reshape(-1, 3)
    no = np.empty(len(me.vertices) * 3, np.float32); me.vertices.foreach_get('normal', no); no = no.reshape(-1, 3)
    t = np.empty(len(me.loop_triangles) * 3, np.int32); me.loop_triangles.foreach_get('vertices', t); t = t.reshape(-1, 3)
    a = np.linalg.norm(np.cross(v[t[:, 1]] - v[t[:, 0]], v[t[:, 2]] - v[t[:, 0]]), axis=1)
    i = rng.choice(len(t), n, p=a / a.sum()); r1, r2 = np.sqrt(rng.random(n)), rng.random(n)
    w = np.stack([1 - r1, r1 * (1 - r2), r1 * r2], 1)[..., None]
    N = (no[t[i]] * w).sum(1); return (v[t[i]] * w).sum(1), N / np.linalg.norm(N, axis=1, keepdims=True)

def noise(p, s, seed=0):
    r = np.random.default_rng(seed); out = 0
    for k in range(5):
        d = r.normal(size=3); d /= np.linalg.norm(d); out = out + np.sin(p @ d * s * (1 + k * .37) + r.random() * 6.28)
    return out / 5

def groom(o, n, flow, color, length, lift=.45, radius=.0062, mat=None, keep=None):
    """Plants short downy feathers that follow `flow` and take their colour from `color`."""
    p, N = sample(o, int(n * A.hair))
    if keep is not None: k = keep(p, N); p, N = p[k], N[k]
    n = len(p); f = flow(p, N); f = f - N * (f * N).sum(1, keepdims=True); f /= np.linalg.norm(f, axis=1, keepdims=True) + 1e-6
    # neighbours lean together, which reads as layered plumage instead of carpet
    side = np.cross(N, f); f = f + side * (noise(p, 9, 1)[:, None] * .35 + rng.normal(0, .16, (n, 1)))
    L = (length(p) if callable(length) else np.full(n, length)) * rng.uniform(.65, 1.15, n) * (1 + .25 * noise(p, 14, 2))
    li = lift * (1 + .5 * noise(p, 11, 3)) + rng.normal(0, .08, n)
    K = 5; t = np.linspace(0, 1, K)[None, :, None]
    P = p[:, None] - N[:, None] * .01 + L[:, None, None] * (t * f[:, None] * (.55 + .45 * t) + N[:, None] * li[:, None, None] * (t - .55 * t * t) * 1.6)
    c = bpy.data.hair_curves.new(o.name + '_down'); c.add_curves([K] * n)
    c.attributes['position'].data.foreach_set('vector', P.astype(np.float32).ravel())
    rad = c.attributes.get('radius') or c.attributes.new('radius', 'FLOAT', 'POINT')
    rad.data.foreach_set('value', (radius * np.array([.8, 1, .9, .6, .12])[None] * rng.uniform(.7, 1.2, (n, 1))).astype(np.float32).ravel())
    col = color(p) * rng.uniform(.82, 1.14, (n, 1))
    at = c.attributes.new('tint', 'FLOAT_COLOR', 'CURVE'); at.data.foreach_set('color', np.c_[np.clip(col, 0, 1), np.ones(n)].astype(np.float32).ravel())
    h = bpy.data.objects.new(o.name + '_down', c); scene.collection.objects.link(h); h.parent = o.parent
    c.materials.append(mat or DOWN); return h

DOWN = material('down', (1, 1, 1), .62, Sheen_Weight=.35, Sheen_Roughness=.4, Specular_IOR_Level=.3)
nt = DOWN.node_tree; a = nt.nodes.new('ShaderNodeAttribute'); a.attribute_name = 'tint'
nt.links.new(a.outputs['Color'], nt.nodes['Principled BSDF'].inputs['Base Color'])
ramp = nt.nodes.new('ShaderNodeHairInfo')
mix = lambda a, b, t: a * (1 - t[:, None]) + b * t[:, None]
step = lambda a, b, x: (lambda t: t * t * (3 - 2 * t))(np.clip((x - a) / (b - a), 0, 1))

SKIN = material('under', NAVY * .7, .9)
root = empty('root'); torso = empty('torso', (0, 0, 0), root); head = empty('head', (0, 0, -.32), torso)
def into(o, parent): o.parent = parent; return o

M = lambda c, n: np.tile(c, (n, 1))

# --- fox ----------------------------------------------------------------------------------------
FUR, DEEP, WHITE, SOCK = lin('#f5791a'), lin('#c94f0c'), lin('#fff0d9'), lin('#33283a')
SKIN = material('under2', DEEP * .6, .9)
# body and tail
body = into(blend('body', [((0, .02, -1.2), (.8, .74, .84)), ((0, .02, -.66), (.56, .52, .55)), ((0, -.16, -1.3), (.66, .64, .66)), ((-.36, -.1, -1.72), (.36, .42, .3)), ((.36, -.1, -1.72), (.36, .42, .3))]), torso)
body.data.materials.append(SKIN)
def body_color(p):
    n = len(p); d = (p[:, 0] / .5) ** 2 + ((p[:, 2] + 1.05) / .72) ** 2
    c = mix(M(DEEP, n), M(FUR, n), step(-.7, .3, noise(p, 5, 6) + .4)); return mix(c, M(WHITE, n), step(1.08, .84, d + .08 * noise(p, 8, 5)) * (p[:, 1] < 0))
groom(body, 200000, lambda p, N: M([0, .1, -1.], len(p)), body_color, .16, .5)
tailj = empty('tailj', (.5, .5, -1.75), torso)
q = into(blend('tail', [((.28, .1, .0), (.3, .24, .22)), ((.62, .1, .22), (.34, .28, .36)), ((.78, .1, .68), (.36, .3, .46)), ((.7, .1, 1.12), (.27, .23, .36)), ((.56, .1, 1.42), (.13, .12, .24))], .035, 10), tailj); q.data.materials.append(SKIN)
groom(q, 120000, lambda p, N: np.c_[np.interp(p[:, 2], [0, .5, 1, 1.5], [1, .4, -.35, -.6]), np.zeros(len(p)), np.interp(p[:, 2], [0, .4, 1.5], [.4, 1, 1])], lambda p: mix(mix(M(DEEP, len(p)), M(FUR, len(p)), step(-.6, .2, noise(p, 5, 3) + .3)), M(WHITE, len(p)), step(.9, 1.12, p[:, 2] + .09 * noise(p, 8, 2))), .2, .6)
# head
H = empty('H', (0, 0, .7), head)
skull = into(blend('skull', [((0, .02, .04), (.92, .8, .8)), ((.5, -.18, -.2), (.46, .44, .4)), ((-.5, -.18, -.2), (.46, .44, .4)), ((0, -.55, -.2), (.42, .5, .34)), ((0, -.86, -.2), (.25, .33, .2)), ((.86, 0, -.3), (.2, .24, .2)), ((-.86, 0, -.3), (.2, .24, .2))], .04, 10), H); skull.data.materials.append(SKIN)
EYE = [Vector((s * .42, -.6, .13)) for s in (-1, 1)]
def face(p):
    n = len(p); f = step(-.03, -.13, p[:, 2] - .28 * np.clip(np.abs(p[:, 0]) - .2, 0, .5) + .03 * noise(p, 9, 4)) * (p[:, 1] < .1)
    brow = np.zeros(n)
    for s in (-1, 1): brow = np.maximum(brow, step(1.1, .8, ((p[:, 0] - s * .33) / .13) ** 2 + ((p[:, 2] - .53) / .08) ** 2) * (p[:, 1] < 0))
    return np.maximum(f, brow)
def head_color(p): n = len(p); return mix(mix(M(DEEP, n), M(FUR, n), step(-.7, .2, noise(p, 5, 6) + .4)), M(WHITE, n), face(p))
def bare(p, N):
    k = np.ones(len(p), bool)
    for e in EYE: k &= np.linalg.norm(p - np.array(e), axis=1) > .228
    return k
muzzle = lambda p: step(-.55, -.9, p[:, 1])
groom(skull, 260000, lambda p, N: p - np.array([0, -1.2, -.05]) + np.array([0, .4, -.1]), head_color, lambda p: .13 - .085 * muzzle(p) + .1 * step(.72, .95, np.abs(p[:, 0])), keep=bare)
ears = []
for s in (-1, 1):
    j = empty('ear', (s * .56, .16, .56), H); j.rotation_mode = 'ZYX'; ears.append(j)
    def ear(u, v, k=1.0, off=0.):
        a = u * 2 * math.pi; w = .33 * k * (1 - v) ** .62 * (1 + .25 * math.sin(v * math.pi)); x, y = w * math.cos(a), .11 * k * (1 - v) ** .5 * math.sin(a)
        return (x, y + (x * x) * -.9 + off - .05 * v, .86 * k * v ** .92 - .08)
    q = obj('ear', *grid(48, 30, ear), SKIN, j)
    groom(q, 45000, lambda p, N: M([0, .05, 1.], len(p)), lambda p: mix(mix(M(FUR, len(p)), M(SOCK, len(p)), step(.42, .56, p[:, 2] + .05 * noise(p, 9, 1))), M(lin('#ffd9b8'), len(p)), (p[:, 1] < -.055 - .9 * p[:, 0] ** 2) * step(.27, .2, np.abs(p[:, 0]) + .24 * p[:, 2]) * step(.62, .5, p[:, 2])), .1, .4)
# --- eyes ------------------------------------------------------------------------------------
def eye_material():
    m = material('eye', CREAM, .25, Coat_Weight=1., Coat_Roughness=.02); t = m.node_tree; L = t.links; N = t.nodes
    tc = N.new('ShaderNodeTexCoord'); ln = N.new('ShaderNodeVectorMath'); ln.operation = 'LENGTH'
    sc = N.new('ShaderNodeVectorMath'); sc.operation = 'MULTIPLY'; sc.inputs[1].default_value = (1, 0, 1)
    L.new(tc.outputs['Object'], sc.inputs[0]); L.new(sc.outputs[0], ln.inputs[0])
    r = N.new('ShaderNodeValToRGB'); L.new(ln.outputs['Value'], r.inputs[0]); e = r.color_ramp.elements
    stops = [(0, (.004, .004, .008)), (.122, (.004, .004, .008)), (.130, tuple(lin('#5a2407'))), (.153, tuple(lin('#d87a14'))), (.170, tuple(lin('#ffb638'))), (.179, tuple(lin('#3a1a0a'))), (.188, (.93, .92, .88)), (.25, (.93, .92, .88))]
    e[0].position, e[0].color = stops[0][0], (*stops[0][1], 1); e[1].position, e[1].color = stops[-1][0], (*stops[-1][1], 1)
    for p, c in stops[1:-1]: x = e.new(p); x.color = (*c, 1)
    L.new(r.outputs[0], N['Principled BSDF'].inputs['Base Color']); return m
EYEM, LID, RING = eye_material(), material('lid', FUR, .5, Subsurface_Weight=.2), material('ring', SOCK, .42, Subsurface_Weight=.25, Coat_Weight=.25)
gaze, lids = [], []
for s, e in zip((-1, 1), EYE):
    sock = empty('sock', e, H); sock.rotation_euler = (0, 0, s * .42)
    g = empty('gaze', (0, .06, 0), sock); gaze.append(g)
    obj('eyeball', *ellipsoid((0, 0, 0), (.232, .232, .232), 64, 48), EYEM, g)
    R = .238
    V, F = tube([(math.cos(a) * R, -.012 - .015 * math.cos(2 * a), math.sin(a) * R) for a in np.linspace(0, 2 * math.pi, 40)], lambda t: .024, 16, 120)
    obj('ring', V, F, RING, sock)
    pair = []
    for up in (1, -1): # lids are quarter shells that turn over the eyeball
        piv = empty('lid', (0, .06, 0), sock)
        V, F = grid(48, 16, lambda u, v: (.247 * math.cos(u * math.pi) , -.247 * math.sin(u * math.pi) * math.cos(v * math.pi / 2), up * .247 * math.sin(u * math.pi) * math.sin(v * math.pi / 2)), closed_u=False)
        o = obj('lid', V, F, LID, piv); m = o.modifiers.new('t', 'SOLIDIFY'); m.thickness = .018; m.offset = 1; pair.append(piv)
    lids.append(pair)

NOSE = material('nose', lin('#241a24'), .22, Coat_Weight=1.)
def nose(u, v):
    a, q = u * 2 * math.pi, v * math.pi
    return (.115 * math.cos(a) * math.sin(q) * (1 + .25 * math.cos(q)), -1.2 + .075 * math.sin(a) * math.sin(q), -.1 - .078 * math.cos(q))
obj('nose', *grid(48, 32, nose), NOSE, H)
MOUTH = material('mouth', lin('#5a1a24'), .5)
for s in (-1, 1): obj('lip', *tube([(0, -1.165, -.24), (s * .08, -1.13, -.315), (s * .2, -1.0, -.315), (s * .31, -.86, -.25)], .013), NOSE, H)
obj('philtrum', *tube([(0, -1.2, -.16), (0, -1.185, -.2), (0, -1.165, -.245)], .012), NOSE, H)
jaw = empty('jaw', (0, -.55, -.3), H)
q = into(blend('jaw', [((0, -.28, -.05), (.17, .3, .09)), ((0, -.44, -.03), (.12, .14, .075))], .025, 5), jaw); q.data.materials.append(MOUTH)
groom(q, 26000, lambda p, N: M([0, .6, -.6], len(p)), lambda p: M(WHITE, len(p)), .05, .3, keep=lambda p, N: N[:, 2] < .35)
obj('tongue', *ellipsoid((0, -.32, .045), (.1, .2, .03)), material('tongue', lin('#ef6b72'), .35, Subsurface_Weight=.3), jaw)
# --- headset ---------------------------------------------------------------------------------
SHELL = material('shell', lin('#38a8ee'), .28, Coat_Weight=1., Coat_Roughness=.05); PAD = material('pad', lin('#26304f'), .62, Sheen_Weight=.3); METAL = material('metal', STEEL, .22, Metallic=1.); DARK = material('dark', INK, .45)
arc = lambda r, z, y: [(math.cos(a) * r, y, z + math.sin(a) * (r + .06)) for a in np.linspace(-.06, math.pi + .06, 26)]
obj('band', *tube(arc(1.0, .0, .0), .045), METAL, H); 
V, F = tube([(math.cos(a) * 1.0, -.1, .0 + math.sin(a) * 1.0) for a in np.linspace(1.12, math.pi - 1.12, 24)], .07); o = obj('cushion', V, F, PAD, H)
for s in (-1, 1):
    cup = empty('cup', (s * .86, .06, .02), H); cup.rotation_euler = (0, 0, s * .12)
    ring = [(.02 + .1 * math.cos(a), .25 + .1 * math.sin(a)) for a in np.linspace(-math.pi, math.pi, 28)]
    obj('pad', *lathe(ring, sign=s), PAD, cup)
    obj('shell', *lathe([(.06, .3), (.1, .325), (.17, .325), (.215, .3), (.235, .26), (.238, .2), (.225, .185), (.225, .16), (.25, .15), (.262, .12), (.266, .0001)], sign=s), SHELL, cup)
    obj('trim', *lathe([(.232 + .016 * math.cos(a), .2 + .016 * math.sin(a)) for a in np.linspace(-math.pi, math.pi, 14)], sign=s), METAL, cup)
obj('boom', *tube([(.98, .02, -.16), (1.0, -.3, -.34), (.88, -.68, -.5), (.62, -.98, -.56)], .02), DARK, H)
foam = obj('foam', *ellipsoid((.58, -1.0, -.56), (.1, .075, .075)), DARK, H)

# --- scarf -----------------------------------------------------------------------------------
SCARF = material('scarf', lin('#2b4386'), .85, Sheen_Weight=.25, Sheen_Roughness=.4, Subsurface_Weight=.1)
STRIPE = material('stripe', CREAM, .85, Sheen_Weight=.25)
t = SCARF.node_tree; w = t.nodes.new('ShaderNodeTexNoise'); w.inputs['Scale'].default_value = 90; b = t.nodes.new('ShaderNodeBump'); b.inputs['Strength'].default_value = .25; b.inputs['Distance'].default_value = .02
t.links.new(w.outputs[0], b.inputs['Height']); t.links.new(b.outputs[0], t.nodes['Principled BSDF'].inputs['Normal'])
def scarf(u, v):
    a, q = u * 2 * math.pi, v * 2 * math.pi
    fold = .03 * math.sin(4 * q + 3.4 * math.sin(a) + 1.2) + .016 * math.sin(7 * q - 5 * a) + .016 * math.sin(6 * a + 2 * q)
    r = .15 * (1 + .18 * math.sin(2 * a + .6)) + fold; R = .6
    return ((R + r * math.cos(q)) * math.cos(a), (R * .96 + r * math.cos(q)) * math.sin(a) + .0, -.43 + r * 1.12 * math.sin(q) - .07 * -math.sin(a) - .02)
o = obj('scarf', *grid(160, 48, scarf), SCARF, torso)
def tail(at, ang, l, seed):
    def f(u, v):
        x = (u * 2 - 1) * (.05 + .17 * v ** .7); d = l * v * (1 - .16 * (1 - abs(u * 2 - 1)) * v) # swallow-tailed end
        y = .03 * math.sin(u * 15 + seed) * v ** .6 + .035 * math.sin(v * 6 + seed) - .16 * math.sin(v * 1.7)
        c, q = math.cos(ang), math.sin(ang); return (at[0] + x * c + d * q, at[1] + y, at[2] + x * q - d * c)
    o = obj('tail', *grid(36, 40, f, closed_u=False), SCARF, torso)
    o.data.materials.append(STRIPE)
    for k, poly in enumerate(o.data.polygons): poly.material_index = int(31 <= k // 36 <= 34)
    m = o.modifiers.new('t', 'SOLIDIFY'); m.thickness = .028; return o
knot = (-.3, -.68, -.55)
obj('knot', *grid(48, 32, lambda u, v: (knot[0] + (.125 + .014 * math.sin(6 * u * 6.28)) * math.cos(u * 6.2832) * math.sin(v * math.pi), knot[1] + .1 * math.sin(u * 6.2832) * math.sin(v * math.pi), knot[2] - .125 * math.cos(v * math.pi))), SCARF, torso)
flap = [tail(knot, -.3, .66, .4), tail((knot[0], knot[1] - .03, knot[2]), .3, .56, 2.2)]

# arms
wings = []
for s in (-1, 1):
    j = empty('arm', (s * .55, -.04, -.78), torso); j.rotation_mode = 'ZYX'; wings.append(j)
    q = blend('arm', [((0, 0, -.12), (.2, .22, .26)), ((s * .03, -.02, -.42), (.16, .17, .28)), ((s * .04, -.04, -.74), (.18, .17, .19))] + [((s * .04 + d * .1, -.06, -.9), (.065, .08, .08)) for d in (-1, 0, 1)], .028, 6); q.data.materials.append(SKIN); into(q, j)
    groom(q, 60000, lambda p, N: M([0, 0, -1.], len(p)), lambda p: mix(M(FUR, len(p)), M(SOCK, len(p)), step(-.42, -.56, p[:, 2] + .06 * noise(p, 8, 2))), .11, .35)
for s in (-1, 1):
    q = blend('foot', [((s * .38, -.42, -1.98), (.22, .34, .15)), ((s * .38, -.62, -1.99), (.21, .16, .13))], .03, 6); q.data.materials.append(SKIN); into(q, root)
    groom(q, 40000, lambda p, N: M([0, -1, -.2], len(p)), lambda p: M(SOCK, len(p)), .08, .3)
# --- light, camera ---------------------------------------------------------------------------
def area(at, size, power, color, target=(0, 0, -.3)):
    l = bpy.data.lights.new('a', 'AREA'); l.shape = 'DISK'; l.size = size; l.energy = power; l.color = color; o = bpy.data.objects.new('a', l); o.location = at
    o.rotation_euler = (Vector(target) - Vector(at)).to_track_quat('-Z', 'Y').to_euler(); scene.collection.objects.link(o)
area((-3.6, -5, 4.2), 2.6, 620, (1, .93, .82)); area((4.5, -3.5, 1), 4, 170, (.62, .8, 1)); area((3.2, 3.8, 3.2), 2, 620, (.6, .82, 1)); area((-3.8, 3.2, 1.6), 2, 380, (.72, .88, 1)); area((0, -4, -3.4), 4, 60, (1, .9, .78))
world = scene.world = bpy.data.worlds.new('w'); world.use_nodes = True; world.node_tree.nodes['Background'].inputs[0].default_value = (.55, .74, 1, 1); world.node_tree.nodes['Background'].inputs[1].default_value = .55
cam = bpy.data.cameras.new('c'); cam.lens = 85; co = scene.camera = bpy.data.objects.new('c', cam); scene.collection.objects.link(co)
co.location = (0, -11, .35); co.rotation_euler = (Vector((-.14, 0, -.2)) - co.location).to_track_quat('-Z', 'Y').to_euler()
r = scene.render; r.engine = 'CYCLES'; r.film_transparent = True; r.resolution_x = r.resolution_y = A.size
p = bpy.context.preferences.addons['cycles'].preferences if 'cycles' in bpy.context.preferences.addons else None
if p: p.compute_device_type = 'METAL'; p.get_devices(); [setattr(d, 'use', True) for d in p.devices]
c = scene.cycles; c.device = 'GPU'; c.samples = A.samples; c.use_denoising = True; c.max_bounces = 6; c.use_adaptive_sampling = True
scene.view_settings.view_transform = 'Khronos PBR Neutral'; scene.view_settings.exposure = .22
r.image_settings.file_format = 'PNG'; r.image_settings.color_mode = 'RGBA'; r.use_persistent_data = True

# --- performance -----------------------------------------------------------------------------
TAU = 2 * math.pi
CLIPS = {'idle': 48, 'talk': 24, 'wave': 36} # 24 fps, all start and end in the same pose
bump = lambda x, a, b: 0 if not a < x < b else math.sin((x - a) / (b - a) * math.pi) ** 2
def base(clip, f):
    n = CLIPS[clip]; x = f / n; sw = math.sin(x * TAU); talk = wave = shut = 0.
    if clip == 'idle': shut = max(bump(f, 29, 36), 0)
    if clip == 'talk': talk = (.5 - .5 * math.cos(x * TAU * 4)) * (.75 + .25 * math.sin(x * TAU)); shut = bump(f, 14, 20)
    if clip == 'wave': wave = min(1, step(0, 8, np.float64(f)) * step(36, 27, np.float64(f))); talk = wave * (.35 + .25 * math.sin(x * TAU * 3)); shut = bump(f, 27, 33)
    breathe = .012 * sw
    torso.scale = (1 - breathe * .5, 1 - breathe * .5, 1 + breathe); torso.location.z = -2 * (1 - (1 + breathe)) * .5
    torso.rotation_euler = (0, wave * .05, .12)
    head.rotation_euler = (.02 - talk * .07 + .02 * sw, wave * .13 + .02 * sw, -.5 + wave * .22 + talk * .03)
    jaw.rotation_euler.x = talk * .42; 0
    for (hi, low), g in zip(lids, gaze):
        hi.rotation_euler.x = -(.98 + .12 * wave) * (1 - shut) + shut * .2 ; low.rotation_euler.x = (1.12 - .14 * wave) * (1 - shut) + shut * .2
        g.rotation_euler = (.04, 0, .16 - wave * .1)
    flapx = math.sin(f / 24 * TAU * 2.2)
    wings[0].rotation_euler = (0, .2 + wave * (2.2 + .24 * flapx), wave * 1.15); wings[1].rotation_euler = (0, -.2 - talk * .1 - wave * .12, 0)
    for i, o in enumerate(flap): o.rotation_euler = (0, 0, 0)

def pose(clip, f):
    base(clip, f); x = f / CLIPS[clip]; wv = min(1, step(0, 8, np.float64(f)) * step(36, 27, np.float64(f))) if clip == 'wave' else 0
    head.rotation_euler.z = -.36 + wv * .2 + .02 * math.sin(x * TAU)
    flapx = math.sin(f / 24 * TAU * 2.2)
    wings[0].rotation_euler = (.1 * (1 - wv), .2 + wv * (1.8 + .24 * flapx), wv * .1); wings[0].scale = (1 + .22 * wv,) * 3; wings[1].rotation_euler = (.1, -.2, 0)
    tw = bump(f, 8, 14) if clip == 'idle' else 0
    for s, j in zip((-1, 1), ears): j.rotation_euler = (.05, s * (.28 + .22 * tw * (s > 0)) - .06 * wv * s, s * -.15)
    tailj.rotation_euler = (0, .05 + .07 * math.sin(x * TAU) + .05 * wv * flapx, 0)

os.makedirs(A.out, exist_ok=True)
for spec in A.frames.split(','):
    clip, f = spec.split(':')
    for i in (range(CLIPS[clip]) if f == '*' else [int(f)]):
        pose(clip, i); r.filepath = os.path.abspath(f'{A.out}/{clip}_{i:03d}.png'); bpy.ops.render.render(write_still=True)
