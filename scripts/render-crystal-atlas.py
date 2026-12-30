# Offline Blender 4.3 source for the crystal zero; not required at runtime.
# Run blender -b -t 8 -P scripts/render-crystal-atlas.py -- 32.
# Smooth render noise on each frame using ImageMagick: -channel RGB -statistic Median 3x3 -selective-blur 0x1.3+12% -gamma 1.06 +channel.
# Pack the processed 480px frames in numerical order with montage -tile 8x4 -geometry +0+0 -background none -quality 95 public/glass/zero-atlas.webp.
import bpy, math, sys, os, time
from mathutils import Vector
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
sc=bpy.context.scene
sc.render.engine='CYCLES'
sc.cycles.device='CPU'
sc.cycles.samples=24
sc.cycles.use_denoising=False
sc.cycles.max_bounces=8
sc.cycles.transmission_bounces=6
sc.cycles.glossy_bounces=4
sc.render.resolution_x=480;sc.render.resolution_y=480;sc.render.resolution_percentage=100
sc.render.film_transparent=True
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGBA'
sc.view_settings.view_transform='AgX'
sc.view_settings.look='AgX - Medium High Contrast'
sc.view_settings.exposure=.42
world=bpy.data.worlds.new('Dark teal studio') if not sc.world else sc.world
sc.world=world;world.use_nodes=True
bg=world.node_tree.nodes.get('Background');bg.inputs['Color'].default_value=(.025,.105,.115,1);bg.inputs['Strength'].default_value=.56
def target(obj,point):obj.rotation_euler=(Vector(point)-obj.location).to_track_quat('-Z','Y').to_euler()
# local zero faces camera along Z, camera's up is Y.
bpy.ops.object.camera_add(location=(0,.0,8.5))
cam=bpy.context.object; target(cam,(0,0,0));cam.data.type='ORTHO';cam.data.ortho_scale=4.35;sc.camera=cam
# Coloured transparent glass, realistic rounded bevel and absorption.
mat=bpy.data.materials.new('CCX Optical Emerald');mat.use_nodes=True
nodes=mat.node_tree.nodes;links=mat.node_tree.links
p=nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(.48,.96,.88,1)
p.inputs['Roughness'].default_value=.025;p.inputs['Metallic'].default_value=0
p.inputs['Transmission Weight'].default_value=1;p.inputs['IOR'].default_value=1.46
p.inputs['Coat Weight'].default_value=.33;p.inputs['Coat Roughness'].default_value=.025
absorb=nodes.new('ShaderNodeVolumeAbsorption');absorb.inputs['Color'].default_value=(.15,.72,.52,1);absorb.inputs['Density'].default_value=.10
links.new(absorb.outputs['Volume'],nodes.get('Material Output').inputs['Volume'])
# Rounded rectangular cross section extruded around elliptical zero.
verts=[];faces=[];N=160;M=40
for i in range(N):
    a=2*math.pi*i/N
    center=Vector((.80*math.cos(a),1.34*math.sin(a),0))
    norm=Vector((math.cos(a)/.80,math.sin(a)/1.34,0)).normalized()
    for j in range(M):
        b=2*math.pi*j/M
        # superellipse rounded glass edges
        cu=math.copysign(abs(math.cos(b))**.46,math.cos(b));su=math.copysign(abs(math.sin(b))**.46,math.sin(b))
        xyz=center+norm*(.38*cu)+Vector((0,0,.29*su))
        verts.append(tuple(xyz))
for i in range(N):
    for j in range(M):faces.append((i*M+j,((i+1)%N)*M+j,((i+1)%N)*M+(j+1)%M,i*M+(j+1)%M))
mesh=bpy.data.meshes.new('Rounded zero')
mesh.from_pydata(verts,[],faces);mesh.update()
obj=bpy.data.objects.new('Glass Zero',mesh);sc.collection.objects.link(obj);obj.data.materials.append(mat)
for f in mesh.polygons:f.use_smooth=True
bpy.context.view_layer.objects.active=obj;obj.select_set(True)
bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT');bpy.ops.mesh.normals_make_consistent(inside=False);bpy.ops.object.mode_set(mode='OBJECT')
# Studio emission panels are visible to specular/transmission rays but not camera.
def panel(name,loc,size,color,energy):
    bpy.ops.mesh.primitive_plane_add(size=2,location=loc);o=bpy.context.object;o.name=name;target(o,(0,0,0));o.scale=(size[0],size[1],1)
    m=bpy.data.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;n.clear();em=n.new('ShaderNodeEmission');em.inputs[0].default_value=(*color,1);em.inputs[1].default_value=energy;out=n.new('ShaderNodeOutputMaterial');m.node_tree.links.new(em.outputs[0],out.inputs[0]);o.data.materials.append(m);o.visible_camera=False;o.visible_diffuse=False;o.visible_shadow=False
panel('Silk key',(-3.3,3.5,4),(1.55,3.2),(.78,1,.94),3.5)
panel('Pearl rim',(3.25,.7,1.4),(.32,3.1),(.66,.90,1),5)
panel('Deep sky',(1.1,3,-3.8),(2.6,1.15),(.12,.57,1),2.8)
panel('Emerald light',(0,-3.8,-2),(2.5,1.4),(.10,1,.44),4.2)
panel('Wide cyan fill',(-4,-.9,-1.6),(1.4,2.1),(.09,.67,.74),2.8)
panel('Top silver',(-.8,4.2,1),(2.2,.55),(.95,1,1),3.9)
panel('Soft front',(2.7,-1.5,6),(1.8,2.1),(.25,.78,.70),1.75)
frame_dir='/tmp/ccx-glass-sharp';os.makedirs(frame_dir,exist_ok=True)
args=sys.argv[sys.argv.index('--')+1:] if '--' in sys.argv else []
count=int(args[0]) if args else 1
start=time.time()
for k in range(count):
    angle=(k/count)*math.tau/2 if count>1 else .43
    obj.rotation_euler=(math.radians(7),angle,math.radians(-9))
    sc.render.filepath=f'{frame_dir}/zero_{k:03d}.png';bpy.ops.render.render(write_still=True)
    print('RENDER_COMPLETE', k, round(time.time()-start,1),flush=True)
