"""Relax the pinned gear gaiter with gravity, contact and self-collision.

Run: blender -b -t 8 -P tools/model/bake_gear_boot.py
Outputs a static cloth mesh; viewer deformation still follows the gear lever.
"""
import bpy, numpy as np, json, sys
from pathlib import Path
sys.path.insert(0,str(Path(__file__).parent))
from donor_boot import gear_boot, BASE_Z, TOP_Z, NECK
bpy.ops.wm.read_factory_settings(use_empty=True)
rows,cols,scale=65,64,3
v=gear_boot(rows,cols,raw=True).reshape(-1,3)
f=[(i*cols+j,i*cols+(j+1)%cols,(i+1)*cols+(j+1)%cols,(i+1)*cols+j)
   for i in range(rows-1) for j in range(cols)]
me=bpy.data.meshes.new('Leather');me.from_pydata((v*scale).tolist(),[],f);me.update()
ob=bpy.data.objects.new('Gear gaiter',me);bpy.context.collection.objects.link(ob)
pins=ob.vertex_groups.new(name='Fixed hem and neck');pins.add(list(range(cols))+list(range((rows-1)*cols,rows*cols)),1,'REPLACE')
cloth=ob.modifiers.new('Leather relaxation','CLOTH');s=cloth.settings
s.quality=10;s.mass=.25;s.tension_stiffness=35;s.compression_stiffness=35;s.shear_stiffness=12;s.bending_stiffness=.9;s.air_damping=5;s.vertex_group_mass=pins.name;s.pin_stiffness=1
c=cloth.collision_settings;c.use_self_collision=True;c.self_distance_min=.001*scale;c.self_friction=8;c.distance_min=.0006*scale;c.collision_quality=4
bpy.ops.mesh.primitive_plane_add(size=2,location=(.138*scale,.008*scale,(BASE_Z-.029)*scale))
floor=bpy.context.object;floor.modifiers.new('Console contact','COLLISION');floor.collision.thickness_outer=.0005*scale
bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=.006*scale,depth=(TOP_Z-BASE_Z+.04)*scale,location=(NECK[0]*scale,NECK[1]*scale,(BASE_Z+TOP_Z)/2*scale))
shaft=bpy.context.object;shaft.modifiers.new('Lever contact','COLLISION');shaft.collision.thickness_outer=.0005*scale
scene=bpy.context.scene;scene.render.fps=30;cloth.point_cache.frame_start=1;cloth.point_cache.frame_end=70
for frame in range(1,71):
 scene.frame_set(frame)
 if frame%10==0:print('cloth',frame,flush=True)
evaluated=ob.evaluated_get(bpy.context.evaluated_depsgraph_get());out=np.array([p.co[:] for p in evaluated.data.vertices])/scale
# Remove solver-scale corrugation while preserving the large folded silhouette.
# Alternating Taubin passes avoid shrinking the tucked layers into a tight cone.
grid=out.reshape(rows,cols,3)
for _ in range(32):
 for strength in [.45,-.47]:
  average=(np.roll(grid,1,0)+np.roll(grid,-1,0)+np.roll(grid,1,1)+np.roll(grid,-1,1))*.25
  grid[1:-1]+=strength*(average[1:-1]-grid[1:-1])
out=grid.reshape(-1,3)
print('bounds',out.min(0),out.max(0),flush=True)
Path(__file__).with_name('gear_boot_cloth.json').write_text(json.dumps({'rows':rows,'cols':cols,'vertices':np.round(out,7).tolist()},separators=(',',':'))+'\n')
