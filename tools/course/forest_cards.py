"""Render plants flat onto cards: colour with soft self-shadowing, coverage, and the slope of the surface.

The library of forest_cards_spruce.py, forest_cards_leaves.py and forest_cards_plants.py, which run inside Blender:

    python3 -I tools/course/forest_fetch.py <work dir>
    blender -b --factory-startup -P tools/course/forest_cards_spruce.py -- <work dir> fir
    python3 tools/course/forest_sprays.py <work dir>
    blender -b --factory-startup -P tools/course/forest_cards_spruce.py -- <work dir> 1024 [cards]
    blender -b --factory-startup -P tools/course/forest_cards_leaves.py -- <work dir> 1024 [cards]
    blender -b --factory-startup -P tools/course/forest_cards_plants.py -- <work dir> 1 [cards]
    blender -b --factory-startup -P tools/course/forest_floor.py -- <work dir>/ph <work dir>
    python3 tools/course/forest_atlas.py <work dir> web/assets/course/forest

The pictures land in <work dir>/cards. The fir has 6 million corners: allow Blender 8 GB.
"""
import bpy, math, os, sys
import numpy as np
from mathutils import Matrix, Vector

S = bpy.context.scene
WORK, *REST = sys.argv[sys.argv.index('--') + 1:]
WORK = WORK.rstrip('/') + '/'; SAMPLES = 32
os.makedirs(WORK + 'cards', exist_ok=True)


def clear():
    for o in list(bpy.data.objects): bpy.data.objects.remove(o)
    for m in list(bpy.data.meshes): bpy.data.meshes.remove(m)


def setup(threads=12):
    r = S.render; S.render.engine = 'CYCLES'; S.cycles.device = 'CPU'; S.cycles.use_denoising = False
    r.threads_mode = 'FIXED'; r.threads = threads; r.film_transparent = True; r.image_settings.file_format = 'PNG'
    r.image_settings.color_mode = 'RGBA'; r.image_settings.color_depth = '16'; r.use_persistent_data = False
    S.view_settings.view_transform = 'Raw'; S.view_settings.look = 'None'
    S.cycles.max_bounces = 0; S.cycles.transparent_max_bounces = 64; S.cycles.pixel_filter_type = 'BLACKMAN_HARRIS'; r.filter_size = 1.2
    w = bpy.data.worlds.new('black'); S.world = w; w.use_nodes = True; w.node_tree.nodes['Background'].inputs[1].default_value = 0


def img(path, colour=False):
    i = bpy.data.images.load(path, check_existing=True); i.colorspace_settings.name = 'sRGB' if colour else 'Non-Color'
    return i


class Look:
    """A material in three disguises: 'colour' (albedo times occlusion), 'normal', 'ao'."""
    def __init__(self, name, diff=None, alpha=None, nor=None, flat=None, reach=0.12, ao=0.75, gain=1.0, uv='UVMap', alpha_diff=False, bump=0.6):
        m = self.m = bpy.data.materials.new(name); m.use_nodes = True; t = m.node_tree; N, L = t.nodes, t.links; N.clear(); self.t = t
        out = N.new('ShaderNodeOutputMaterial'); mix = N.new('ShaderNodeMixShader'); tr = N.new('ShaderNodeBsdfTransparent'); em = self.em = N.new('ShaderNodeEmission')
        L.new(mix.outputs[0], out.inputs[0]); L.new(tr.outputs[0], mix.inputs[1]); L.new(em.outputs[0], mix.inputs[2]); mix.inputs[0].default_value = 1
        at = N.new('ShaderNodeAttribute'); at.attribute_name = uv
        def tex(p, c=False):
            n = N.new('ShaderNodeTexImage'); n.image = img(p, c); L.new(at.outputs['Vector'], n.inputs[0]); return n
        occ = N.new('ShaderNodeAmbientOcclusion'); occ.inputs['Distance'].default_value = reach; occ.samples = 6
        pw = N.new('ShaderNodeMath'); pw.operation = 'MULTIPLY_ADD'; pw.inputs[1].default_value = ao; pw.inputs[2].default_value = 1 - ao; L.new(occ.outputs['AO'], pw.inputs[0])
        sc = N.new('ShaderNodeVectorMath'); sc.operation = 'SCALE'; L.new(pw.outputs[0], sc.inputs['Scale'])
        if diff:
            d = tex(diff, True); g = N.new('ShaderNodeVectorMath'); g.operation = 'SCALE'; g.inputs['Scale'].default_value = gain; L.new(d.outputs[0], g.inputs[0]); L.new(g.outputs[0], sc.inputs[0])
            if alpha_diff: L.new(d.outputs['Alpha'], mix.inputs[0])
        else: sc.inputs[0].default_value = flat or (0.2, 0.2, 0.2)
        if alpha:
            a = tex(alpha); L.new(a.outputs[0], mix.inputs[0])
        self.colour = sc.outputs[0]; self.ao = occ.outputs['AO']
        # normal seen from the camera: x right, y up, z towards it
        geo = N.new('ShaderNodeNewGeometry'); src = geo.outputs['Normal']
        if nor:
            n = tex(nor); nm = N.new('ShaderNodeNormalMap'); nm.uv_map = uv; nm.inputs[0].default_value = bump; L.new(n.outputs[0], nm.inputs[1]); src = nm.outputs[0]
        vt = N.new('ShaderNodeVectorTransform'); vt.vector_type = 'NORMAL'; vt.convert_from = 'WORLD'; vt.convert_to = 'CAMERA'; L.new(src, vt.inputs[0])
        sep = N.new('ShaderNodeSeparateXYZ'); L.new(vt.outputs[0], sep.inputs[0])
        # Blender's camera space points away from the viewer; needles turned away count as facing
        ab = N.new('ShaderNodeMath'); ab.operation = 'ABSOLUTE'; L.new(sep.outputs[2], ab.inputs[0])
        com = N.new('ShaderNodeCombineXYZ'); L.new(sep.outputs[0], com.inputs[0]); L.new(sep.outputs[1], com.inputs[1]); L.new(ab.outputs[0], com.inputs[2])
        ma = N.new('ShaderNodeVectorMath'); ma.operation = 'MULTIPLY_ADD'; ma.inputs[1].default_value = (0.5,) * 3; ma.inputs[2].default_value = (0.5,) * 3; L.new(com.outputs[0], ma.inputs[0])
        self.normal = ma.outputs[0]
        m.cycles.emission_sampling = 'NONE'

    def show(self, what):
        inp = self.em.inputs[0]
        for l in list(inp.links): self.t.links.remove(l)
        self.t.links.new(getattr(self, what), inp)


def mesh(name, co, faces_ls, faces_lt, lv, uv, mats, mi=None, smooth=False):
    m = bpy.data.meshes.new(name); m.vertices.add(len(co)); m.vertices.foreach_set('co', np.asarray(co, np.float32).ravel())
    m.loops.add(len(lv)); m.loops.foreach_set('vertex_index', np.asarray(lv, np.int32)); m.polygons.add(len(faces_ls))
    m.polygons.foreach_set('loop_start', np.asarray(faces_ls, np.int32))
    if mi is not None: m.polygons.foreach_set('material_index', np.asarray(mi, np.int32))
    a = m.uv_layers.new(name='UVMap'); a.data.foreach_set('uv', np.asarray(uv, np.float32).ravel())
    for x in mats: m.materials.append(x.m)
    m.update(calc_edges=True); m.validate()
    if smooth: m.polygons.foreach_set('use_smooth', np.ones(len(faces_ls), bool))
    o = bpy.data.objects.new(name, m); S.collection.objects.link(o)
    return o


def shoot(out, looks, right, up, centre, width, height, px, samples=48, passes=('colour', 'normal', 'ao'), depth=20):
    """Orthographic picture: `right` and `up` are the card's axes in the world, width x height metres, px wide."""
    r, u = Vector(right).normalized(), Vector(up).normalized(); f = r.cross(u)            # towards the viewer
    cam = bpy.data.cameras.new('card'); cam.type = 'ORTHO'; cam.ortho_scale = max(width, height); cam.clip_end = depth * 2
    o = bpy.data.objects.new('card', cam); S.collection.objects.link(o); S.camera = o
    o.matrix_world = Matrix.Translation(Vector(centre) + f * depth) @ Matrix((r, u, f)).transposed().to_4x4()
    S.render.resolution_x = px; S.render.resolution_y = round(px * height / width); S.cycles.samples = samples
    for p in passes:
        for l in looks: l.show(p)
        S.render.filepath = f'{out}_{p}.png'; bpy.ops.render.render(write_still=True)
    bpy.data.objects.remove(o)
