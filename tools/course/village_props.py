"""Pictures for the village that no photo library has: what is seen through the windows, flower boxes,
hedges. Built and rendered in Blender (Cycles, orthographic, soft light from the front).

    blender -b -P tools/course/village_props.py -- <out dir> [windows|geranium|petunia|bed|fringe|hedge ...]
"""
import math, os, random, sys
import bpy
import numpy as np

args = sys.argv[sys.argv.index('--') + 1:]
OUT, WANT = args[0], args[1:] or ['windows', 'geranium', 'petunia', 'bed', 'fringe', 'hedge']
os.makedirs(OUT, exist_ok=True)
R = random.Random(5)


def material(name, color, rough=0.7, through=0.0, noise=0.0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    N, L = m.node_tree.nodes, m.node_tree.links
    b = N['Principled BSDF']
    b.inputs['Base Color'].default_value = (*color, 1)
    b.inputs['Roughness'].default_value = rough
    if noise:                                                  # every object a little different
        i, hsv = N.new('ShaderNodeObjectInfo'), N.new('ShaderNodeHueSaturation')
        a = N.new('ShaderNodeAttribute'); a.attribute_name = 'shade'
        hsv.inputs['Color'].default_value = (*color, 1)
        mul = N.new('ShaderNodeMath'); mul.operation = 'MULTIPLY_ADD'; mul.inputs[1].default_value = noise; mul.inputs[2].default_value = 1 - noise / 2
        L.new(a.outputs['Fac'], mul.inputs[0]); L.new(mul.outputs[0], hsv.inputs['Value'])
        h2 = N.new('ShaderNodeMath'); h2.operation = 'MULTIPLY_ADD'; h2.inputs[1].default_value = noise * 0.06; h2.inputs[2].default_value = 0.5 - noise * 0.03
        L.new(a.outputs['Fac'], h2.inputs[0]); L.new(h2.outputs[0], hsv.inputs['Hue'])
        L.new(hsv.outputs[0], b.inputs['Base Color'])
    if through:
        t, mix = N.new('ShaderNodeBsdfTranslucent'), N.new('ShaderNodeMixShader')
        t.inputs['Color'].default_value = (*color, 1)
        mix.inputs[0].default_value = through
        L.new(b.outputs[0], mix.inputs[1]); L.new(t.outputs[0], mix.inputs[2]); L.new(mix.outputs[0], N['Material Output'].inputs['Surface'])
    return m


class Heap:
    """Many small faces in one mesh, each shape with its own random shade."""
    def __init__(self): self.v, self.f, self.s = [], [], []

    def add(self, pts, faces, shade=None):
        o, shade = len(self.v), R.random() if shade is None else shade
        self.v += [tuple(p) for p in pts]; self.s += [shade] * len(pts)
        self.f += [tuple(i + o for i in f) for f in faces]

    def build(self, name, mat, smooth=True):
        me = bpy.data.meshes.new(name)
        me.from_pydata(self.v, [], self.f)
        a = me.attributes.new('shade', 'FLOAT', 'POINT'); a.data.foreach_set('value', self.s)
        me.materials.append(mat)
        if smooth: me.polygons.foreach_set('use_smooth', [True] * len(me.polygons))
        ob = bpy.data.objects.new(name, me); bpy.context.collection.objects.link(ob)
        return ob


def frame(n):
    """Two directions across the unit vector n."""
    n = np.array(n, float); n /= np.linalg.norm(n)
    a = np.cross(n, [0, 0, 1] if abs(n[2]) < 0.9 else [1, 0, 0]); a /= np.linalg.norm(a)
    return n, a, np.cross(n, a)


def reset():
    bpy.ops.wm.read_factory_settings(use_empty=True)


def shoot(path, cx, cz, w, h, px, py, transparent, samples=72, sky=1.0, normal=False):
    """Orthographic view along +y (x right, z up) of the w x h rectangle around (cx, cz)."""
    S = bpy.context.scene
    S.render.engine = 'CYCLES'; S.cycles.samples = samples; S.cycles.use_denoising = False
    S.cycles.device = 'CPU'; S.render.threads_mode = 'FIXED'; S.render.threads = 12
    S.render.film_transparent = transparent; S.view_settings.view_transform = 'Standard'
    S.render.resolution_x, S.render.resolution_y, S.render.resolution_percentage = px, py, 100
    S.render.image_settings.file_format = 'PNG'; S.render.image_settings.color_mode = 'RGBA' if transparent else 'RGB'
    W = bpy.data.worlds.new('w'); S.world = W; W.use_nodes = True
    N, L = W.node_tree.nodes, W.node_tree.links
    # brighter from above and in front, as under an open sky
    tc, sep, ramp = N.new('ShaderNodeTexCoord'), N.new('ShaderNodeSeparateXYZ'), N.new('ShaderNodeMapRange')
    L.new(tc.outputs['Generated'], sep.inputs[0]); L.new(sep.outputs['Z'], ramp.inputs[0])
    ramp.inputs[1].default_value, ramp.inputs[2].default_value, ramp.inputs[3].default_value, ramp.inputs[4].default_value = -0.6, 0.9, 0.35 * sky, 1.25 * sky
    N['Background'].inputs['Color'].default_value = (0.95, 0.98, 1.0, 1)
    L.new(ramp.outputs[0], N['Background'].inputs['Strength'])
    cam = bpy.data.objects.new('cam', bpy.data.cameras.new('cam')); bpy.context.collection.objects.link(cam)
    cam.data.type = 'ORTHO'; cam.data.ortho_scale = max(w, h); cam.data.clip_end = 100
    cam.location = (cx, -20, cz); cam.rotation_euler = (math.pi / 2, 0, 0); S.camera = cam
    S.render.filepath = path
    bpy.ops.render.render(write_still=True)
    if normal:                                                 # slope of the visible surface, same view
        m = bpy.data.materials.new('nrm'); m.use_nodes = True
        N, L = m.node_tree.nodes, m.node_tree.links
        g, e = N.new('ShaderNodeNewGeometry'), N.new('ShaderNodeEmission')
        c, s = N.new('ShaderNodeSeparateXYZ'), N.new('ShaderNodeCombineXYZ')
        L.new(g.outputs['Normal'], c.inputs[0])
        for i, (src, k) in enumerate((('X', 0.5), ('Z', 0.5), ('Y', -0.5))):
            a = N.new('ShaderNodeMath'); a.operation = 'MULTIPLY_ADD'; a.inputs[1].default_value = k; a.inputs[2].default_value = 0.5
            L.new(c.outputs[src], a.inputs[0]); L.new(a.outputs[0], s.inputs[i])
        L.new(s.outputs[0], e.inputs['Color']); L.new(e.outputs[0], N['Material Output'].inputs['Surface'])
        for ob in bpy.data.objects:
            if ob.type == 'MESH': ob.data.materials.clear(); ob.data.materials.append(m)
        S.view_settings.view_transform = 'Raw'; S.cycles.samples = 16
        S.render.filepath = path.replace('.png', '_n.png'); bpy.ops.render.render(write_still=True)


# --- foliage -------------------------------------------------------------------------------------
def leaf(h, at, n, size, lobes=0, long=1.0, bend=0.25, seg=14):
    n, a, b = frame(n); t = R.uniform(0, 6.28)
    a, b = a * math.cos(t) + b * math.sin(t), b * math.cos(t) - a * math.sin(t)
    pts = [np.array(at) - n * size * bend * 0.4]
    for i in range(seg):
        w = i / seg * 2 * math.pi
        r = size * (1 + (0.10 * math.cos(w * lobes) if lobes else 0)) * R.uniform(0.94, 1.05)
        x, y = math.cos(w) * r * long, math.sin(w) * r
        pts.append(np.array(at) + a * x + b * y + n * (bend * size * ((x / size) ** 2 * 0.3 + (y / size) ** 2 * 0.5) + R.uniform(-.04, .04) * size))
    h.add(pts, [(0, i + 1, (i + 1) % seg + 1) for i in range(seg)])


def floret(h, at, n, size, petals=5):
    n, a, b = frame(n); t0 = R.uniform(0, 6.28); sh = R.random()
    for k in range(petals):
        t = t0 + k * 2 * math.pi / petals
        d, e = a * math.cos(t) + b * math.sin(t), b * math.cos(t) - a * math.sin(t)
        p = np.array(at)
        h.add([p, p + d * size * 0.55 + e * size * 0.36 + n * size * 0.12, p + d * size + e * size * 0.18 + n * size * 0.05,
               p + d * size - e * size * 0.18 + n * size * 0.05, p + d * size * 0.55 - e * size * 0.36 + n * size * 0.12], [(0, 1, 2, 3, 4)], sh * 0.6 + R.random() * 0.4)


def umbel(h, at, n, size):
    n, a, b = frame(n)
    for k in range(34):
        z = R.uniform(-0.25, 1); t = R.uniform(0, 6.28); r = math.sqrt(1 - z * z)
        d = n * z + a * r * math.cos(t) + b * r * math.sin(t)
        floret(h, np.array(at) + d * size * R.uniform(0.85, 1.05), d + np.array([0, -0.3, 0]), size * 0.42)


def tiled(place, width):
    """Run a placing function three times with the same random stream so that the band repeats."""
    state = R.getstate()
    for o in (-width, 0, width):
        R.setstate(state); place(o)


def flowers(kind):
    reset()
    green, dark = Heap(), Heap()
    heads = [Heap() for _ in range(4)]
    W = 2.0
    def place(o):
        if kind in ('geranium', 'petunia'):
            for _ in range(1150):                              # a cushion that hangs over the edge of the box
                x, u = R.uniform(-1, 1), R.random()
                wob = 0.05 * math.sin(x * math.pi * 3) + 0.035 * math.sin(x * math.pi * 7 + 1)
                z = -0.21 + wob + u * (0.34 + 0.05 * math.sin(x * math.pi * 5))
                y = -0.12 * math.sin(max(0, min(1, (z + 0.24) / 0.42)) * math.pi) + R.uniform(-0.02, 0.09)
                leaf(green if R.random() < 0.8 else dark, (x + o, y, z), (R.uniform(-.6, .6), -1, R.uniform(-.1, 1.0)), R.uniform(0.017, 0.034), 7 if kind == 'geranium' else 0, 1.0 if kind == 'geranium' else 1.3)
            for _ in range(66 if kind == 'geranium' else 150):
                x, u = R.uniform(-1, 1), R.random() ** 0.8
                z = -0.2 + u * 0.42 + 0.03 * math.sin(x * math.pi * 5)
                y = -0.14 * math.sin(max(0, min(1, (z + 0.24) / 0.45)) * math.pi) - 0.04
                n = (R.uniform(-.5, .5), -1, R.uniform(0, .8))
                if kind == 'geranium': umbel(heads[0 if R.random() < 0.8 else 1], (x + o, y, z), n, R.uniform(0.026, 0.04))
                else: floret(heads[R.choice((1, 2, 2, 3))], (x + o, y, z), n, R.uniform(0.024, 0.034))
        elif kind == 'bed':                                    # a cottage garden border
            for _ in range(900):
                x = R.uniform(-1, 1); top = 0.13 + 0.09 * math.sin(x * math.pi * 3 + 1) + 0.05 * math.sin(x * math.pi * 8)
                z = -0.25 + R.random() ** 0.8 * (top + 0.14)
                leaf(green if R.random() < 0.6 else dark, (x + o, R.uniform(-0.1, 0.12), z), (R.uniform(-1, 1), -1, R.uniform(0, 1.2)), R.uniform(0.013, 0.03), 0, R.uniform(1.4, 2.4))
            for _ in range(125):
                c = R.random(); x = R.uniform(-1, 1); top = 0.13 + 0.09 * math.sin(x * math.pi * 3 + 1) + 0.05 * math.sin(x * math.pi * 8)
                z = -0.12 + R.random() * (top + 0.10); at = (x + o, -0.13 + R.uniform(-.03, .03), z); n = (R.uniform(-.5, .5), -1, R.uniform(.1, 1))
                if c < 0.4: floret(heads[3], at, n, 0.026, 9)
                elif c < 0.6: umbel(heads[1], at, n, 0.024)
                elif c < 0.75: umbel(heads[0], at, n, 0.022)
                else:
                    for q in range(9): floret(heads[2], (x + o + R.uniform(-.006, .006), -0.13, z + q * 0.011), n, 0.010)
        elif kind == 'fringe':                                 # upper edge of a clipped hedge
            for _ in range(2600):
                x = R.uniform(-1, 1); top = 0.02 + 0.025 * math.sin(x * math.pi * 4) + 0.02 * math.sin(x * math.pi * 9 + 2)
                z = -0.25 + R.random() ** 0.75 * (0.25 + top) + abs(R.gauss(0, 0.012))
                leaf(green if R.random() < 0.65 else dark, (x + o, R.uniform(-0.08, 0.08), z), (R.uniform(-1, 1), -0.9, R.uniform(-.2, 1.2)), R.uniform(0.009, 0.016), 0, 1.6, seg=8)
    tiled(place, W)
    green.build('g', material('g', (0.085, 0.19, 0.030), 0.55, 0.25, 0.9)); dark.build('d', material('d', (0.040, 0.10, 0.018), 0.55, 0.2, 0.9))
    for h, c in zip(heads, ((0.62, 0.012, 0.012), (0.68, 0.08, 0.22), (0.20, 0.06, 0.42), (0.82, 0.80, 0.74))):
        if h.v: h.build('h', material('h', c, 0.6, 0.3, 0.45))
    shoot(f'{OUT}/{kind}.png', 0, 0, W, 0.5, 2048, 512, True)


def hedge():
    reset()
    a, b, back = Heap(), Heap(), Heap()
    def place_x(o):
        for _ in range(5200):
            x, z = R.uniform(-.5, .5), R.uniform(-.5, .5); y = R.random() ** 2 * 0.12
            bump = 0.03 * math.sin(x * 2 * math.pi * 3) * math.sin(z * 2 * math.pi * 2)
            s = R.uniform(0.009, 0.016); n = (R.uniform(-.9, .9), -1, R.uniform(-.3, 1.1)); h = a if R.random() < 0.6 else b
            st = R.getstate()
            for oz in (-1, 0, 1):
                R.setstate(st)
                if abs(z + oz) < 0.6 and abs(x + o) < 0.6: leaf(h, (x + o, y + bump, z + oz), n, s, 0, 1.6, seg=8)
    tiled(place_x, 1.0)
    back.add([(-1, .2, -1), (1, .2, -1), (1, .2, 1), (-1, .2, 1)], [(0, 1, 2, 3)])
    back.build('k', material('k', (0.012, 0.018, 0.008)))
    a.build('a', material('a', (0.075, 0.17, 0.030), 0.5, 0.2, 0.9)); b.build('b', material('b', (0.040, 0.105, 0.020), 0.5, 0.2, 0.9))
    shoot(f'{OUT}/hedge.png', 0, 0, 1, 1, 1024, 1024, False, 64, normal=True)


# --- windows ---------------------------------------------------------------------------------------
def cloth(x0, x1, z0, z1, folds, depth, mat, y=0.10, gather=None, lace=0):
    """Curtain between two edges; `gather` (x, z) pulls it aside at that height."""
    nx, nz = 120, 60; v, f = [], []
    p0 = R.uniform(0, 6.28); w = [R.uniform(0.7, 1.4) for _ in range(6)]
    for j in range(nz + 1):
        t = j / nz; z = z1 + (z0 - z1) * t
        for i in range(nx + 1):
            u = i / nx; ph = folds * 2 * math.pi * u
            q = ph + 0.8 * math.sin(ph * 0.31 * w[0] + p0) + 0.5 * math.sin(ph * 0.17 * w[1])
            d = depth * (0.55 + 0.45 * t) * (math.sin(q) + 0.35 * math.sin(2.1 * q + w[2]))
            x = x0 + (x1 - x0) * u
            if gather:
                g = math.exp(-((z - gather[1]) / 0.30) ** 2) if z > gather[1] else 1 - 0.35 * min(1, (gather[1] - z) / 0.5)
                x = x + (gather[0] - x) * g * 0.72
            zz = z + (lace * 0.018 * math.sin(u * folds * 2.2 * 2 * math.pi) if j == nz else 0)
            v.append((x, y + d, zz))
    for j in range(nz):
        for i in range(nx):
            a = j * (nx + 1) + i; f.append((a, a + 1, a + nx + 2, a + nx + 1))
    me = bpy.data.meshes.new('c'); me.from_pydata(v, [], f); me.materials.append(mat); me.polygons.foreach_set('use_smooth', [True] * len(f))
    bpy.context.collection.objects.link(bpy.data.objects.new('c', me))


def box(x0, x1, y0, y1, z0, z1, mat):
    h = Heap(); p = [(x, y, z) for x in (x0, x1) for y in (y0, y1) for z in (z0, z1)]
    h.add(p, [(0, 1, 3, 2), (4, 6, 7, 5), (0, 4, 5, 1), (2, 3, 7, 6), (0, 2, 6, 4), (1, 5, 7, 3)], 0.5); return h.build('b', mat, False)


def windows():
    reset()
    white, cream = material('w', (0.80, 0.79, 0.76), 0.9, 0.35), material('c', (0.70, 0.62, 0.48), 0.9, 0.3)
    red, wall, wood = material('r', (0.42, 0.07, 0.05), 0.9, 0.2), material('wall', (0.35, 0.31, 0.26), 0.9), material('wood', (0.16, 0.08, 0.035), 0.5)
    pot, lamp = material('pot', (0.45, 0.14, 0.06), 0.7), material('lamp', (0.75, 0.62, 0.42), 0.6)
    green, blue = material('g', (0.05, 0.14, 0.025), 0.5, 0.2, 0.8), material('b', (0.10, 0.16, 0.24), 0.8)
    for k in range(8):
        cx, cz = (k % 4) * 1.0 - 1.5, 0.625 if k < 4 else -0.625
        x0, x1, z0, z1 = cx - .5, cx + .5, cz - .625, cz + .625
        for b in ((x0 - .02, x0 + .0, 0, 3, z0, z1), (x1, x1 + .02, 0, 3, z0, z1), (x0, x1, 2.6, 2.7, z0, z1), (x0, x1, 0, 3, z1 - .001, z1 + .001), (x0, x1, 0, 3, z0 - .001, z0 + .03)):
            box(*b, wall)
        if k == 0:
            cloth(x0, cx + .02, z0 + .05, z1, 6, .022, white, gather=(x0 + .1, z0 + .5)); cloth(cx - .02, x1, z0 + .05, z1, 6, .022, white, gather=(x1 - .1, z0 + .5))
            cloth(x0, x1, z1 - .2, z1, 9, .02, white, .07, lace=1)
        if k == 1: cloth(x0, x1, z0 + .04, z1, 11, .022, white)
        if k == 2:
            cloth(x0, x1, z0 + .02, z0 + .55, 9, .018, white, .08, lace=1); cloth(x0, x1, z1 - .22, z1, 10, .018, white, .08, lace=1)
            box(cx - .25, cx + .3, 1.2, 1.8, z0, z0 + .62, wood)
        if k == 3:
            cloth(x0, x0 + .3, z0, z1, 4, .03, red, .14); cloth(x1 - .3, x1, z0, z1, 4, .03, red, .14); cloth(x0 + .02, x1 - .02, z0 + .05, z1, 9, .015, white, .2)
        if k == 4:                                             # roller blind half down
            for i in range(11): box(x0, x1, .05, .062, z1 - .052 * (i + 1), z1 - .052 * i - .006, cream)
            cloth(x0, x0 + .22, z0, z1, 3, .025, white, .15); cloth(x1 - .22, x1, z0, z1, 3, .025, white, .15)
        if k == 5:                                             # plants on the sill
            cloth(x0, x0 + .26, z0, z1, 4, .025, white, .2); cloth(x1 - .26, x1, z0, z1, 4, .025, white, .2)
            for px, s in ((cx - .2, 1.), (cx + .16, .8)):
                box(px - .06, px + .06, .06, .16, z0 + .03, z0 + .15, pot); h = Heap()
                for _ in range(120): leaf(h, (px + R.gauss(0, .06) * s, .1 + R.uniform(-.05, .05), z0 + .17 + abs(R.gauss(0, .11)) * s), (R.uniform(-1, 1), -1, R.uniform(-.2, 1)), .022, 0, 1.5, seg=8)
                h.build('l', green)
        if k == 6:                                             # a bare dark window, cupboard and picture inside
            box(x0 + .05, x0 + .5, 1.6, 2.2, z0, z0 + 1.0, wood); box(cx + .15, cx + .42, 2.55, 2.6, cz, cz + .4, lamp); box(x1 - .3, x1, .9, 1.3, z0, z0 + .4, blue)
        if k == 7:
            cloth(x0, cx + .1, z0, z1, 7, .02, cream, gather=(x0 + .08, z0 + .45)); cloth(x0, x1, z0 + .03, z1, 10, .015, white, .2)
    shoot(f'{OUT}/windows.png', 0, 0, 4, 2.5, 2048, 1280, False, 128, 1.15)


for w in WANT:
    {'windows': windows, 'hedge': hedge}.get(w, lambda: flowers(w))()
    print('done', w, flush=True)
