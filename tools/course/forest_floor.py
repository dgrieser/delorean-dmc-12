"""Rocks, a fallen trunk and a stump for the forest floor, from scans by Poly Haven (CC0).

usage: blender -b --factory-startup -P tools/course/forest_floor.py -- <download dir> <work dir>
<download dir> holds the unpacked .blend files of rock_moss_set_01, rock_moss_set_02, dead_tree_trunk_02 and
tree_stump_01, each in a folder of its name with its textures. Thins the meshes out to a few hundred
triangles and writes <work dir>/floor.npz for tools/course/forest_atlas.py: per model positions, normals,
tangents and uv, and one square tile of colour and slope per texture.
"""
import bpy, sys, os
import numpy as np
SRC, OUT = sys.argv[sys.argv.index('--') + 1:][:2]
TILE = 512
#        folder, which objects (by size, biggest first), triangles each
MODELS = [('rock_moss_set_01', 2, 320), ('rock_moss_set_02', 2, 320), ('dead_tree_trunk_02', 1, 620), ('tree_stump_01', 1, 460)]
out, names = {}, []
bpy.ops.wm.read_factory_settings(use_empty=True)
for t, (folder, many, tris) in enumerate(MODELS):
    with bpy.data.libraries.load(f'{SRC}/{folder}/{folder}.blend') as (a, b): b.objects = a.objects
    objs = [o for o in b.objects if o and o.type == 'MESH']
    for o in objs: bpy.context.scene.collection.objects.link(o)
    lods = [o for o in objs if 'LOD0' in o.name] or objs
    bpy.context.view_layer.update()
    size = lambda o: np.prod([max(d, .01) for d in o.dimensions])
    for o in sorted(lods, key=size, reverse=True)[:many]:
        m = o.data; m.calc_loop_triangles(); n = len(m.loop_triangles)
        d = o.modifiers.new('thin', 'DECIMATE'); d.ratio = min(1, tris / n); d.use_collapse_triangulate = True
        m = bpy.data.meshes.new_from_object(o.evaluated_get(bpy.context.evaluated_depsgraph_get())); m.calc_loop_triangles()
        uv = m.uv_layers.active or m.uv_layers[0]
        W = np.array(o.matrix_world)[:3, :3]; k = np.array([l for q in m.loop_triangles for l in q.loops])
        co = np.array([m.vertices[m.loops[i].vertex_index].co[:] for i in k]) @ W.T; no = np.array([m.vertices[m.loops[i].vertex_index].normal[:] for i in k]) @ W.T
        q = np.array([uv.data[i].uv[:] for i in k])
        # where the texture's u axis runs on each triangle
        a, b_, c = co[0::3], co[1::3], co[2::3]; u, v, w = q[0::3], q[1::3], q[2::3]; e1, e2, d1, d2 = b_ - a, c - a, v - u, w - u
        det = d1[:, 0] * d2[:, 1] - d2[:, 0] * d1[:, 1]; ta = np.repeat((e1 * d2[:, 1:2] - e2 * d1[:, 1:2]) * np.sign(det)[:, None], 3, 0)
        # y up; on the ground, a little sunk in; the longest side along x
        co, no, ta = [v[:, [0, 2, 1]] * [1, 1, -1] for v in (co, no, ta)]
        lo, hi = co.min(0), co.max(0); co -= [(lo[0] + hi[0]) / 2, lo[1] + (hi[1] - lo[1]) * .12, (lo[2] + hi[2]) / 2]
        for v in (no, ta): v /= np.maximum(np.linalg.norm(v, axis=1, keepdims=True), 1e-6)
        i = len(names); names.append(o.name); out[f'm{i}'] = np.hstack([co, no, ta, q]).astype('f4'); out[f't{i}'] = t
        print('model', i, o.name, n, '->', len(k) // 3, 'size', (hi - lo).round(2), 'uv', q.min(0).round(2), q.max(0).round(2), flush=True)
        bpy.data.meshes.remove(m)
    for o in objs: bpy.context.scene.collection.objects.unlink(o)
    for part, f in (('c', f'{folder}_diff_2k.jpg'), ('n', f'{folder}_nor_gl_2k.exr')):
        im = bpy.data.images.load(f'{SRC}/{folder}/textures/{f}'); im.colorspace_settings.name = 'Non-Color'; im.scale(TILE, TILE)
        p = np.empty(TILE * TILE * 4, 'f4'); im.pixels.foreach_get(p); out[f'{part}{t}'] = p.reshape(TILE, TILE, 4)[::-1, :, :3].astype('f4')
np.savez(f'{OUT}/floor.npz', **out)
