"""Original miniature financial promenade: offline 3D render plus exact path projection."""
import bpy, math, os, sys, json
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
scene=bpy.context.scene
scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=48;scene.cycles.use_denoising=False
scene.cycles.max_bounces=7;scene.cycles.glossy_bounces=4;scene.cycles.transmission_bounces=4
scene.render.resolution_x=960;scene.render.resolution_y=800;scene.render.resolution_percentage=100
scene.render.film_transparent=True;scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA'
scene.view_settings.view_transform='AgX';scene.view_settings.look='AgX - Medium High Contrast';scene.view_settings.exposure=.45
scene.world.use_nodes=True;bg=scene.world.node_tree.nodes.get('Background');bg.inputs['Color'].default_value=(.055,.115,.125,1);bg.inputs['Strength'].default_value=.5
def aim(obj,pt):
    obj.rotation_euler=(Vector(pt)-obj.location).to_track_quat('-Z','Y').to_euler()
def material(name,color,metal=.0,rough=.4,em=None,noise=False):
    m=bpy.data.materials.new(name);m.use_nodes=True;n=m.node_tree.nodes;p=n.get('Principled BSDF')
    p.inputs['Base Color'].default_value=(*color,1);p.inputs['Metallic'].default_value=metal;p.inputs['Roughness'].default_value=rough
    if em:p.inputs['Emission Color'].default_value=(*em[0],1);p.inputs['Emission Strength'].default_value=em[1]
    if noise:
        t=n.new('ShaderNodeTexNoise');t.inputs['Scale'].default_value=105;t.inputs['Detail'].default_value=3;t.inputs['Roughness'].default_value=.68
        b=n.new('ShaderNodeBump');b.inputs['Strength'].default_value=.2;b.inputs['Distance'].default_value=.028
        m.node_tree.links.new(t.outputs['Fac'],b.inputs['Height']);m.node_tree.links.new(b.outputs['Normal'],p.inputs['Normal'])
        ramp=n.new('ShaderNodeValToRGB');ramp.color_ramp.elements[0].position=.12;ramp.color_ramp.elements[0].color=(*(c*.58 for c in color),1);ramp.color_ramp.elements[1].position=.86;ramp.color_ramp.elements[1].color=(*(c*1.25 for c in color),1)
        m.node_tree.links.new(t.outputs['Fac'],ramp.inputs[0]);m.node_tree.links.new(ramp.outputs[0],p.inputs['Base Color'])
    return m
concrete=material('Brushed graphite-teal walking surface',(.105,.18,.18),.35,.41,noise=True)
side=material('Satin deep emerald alloy',(.028,.12,.108),.70,.24)
underside=material('Dark aerospace alloy',(.014,.043,.047),.75,.29)
railgreen=material('Mint luminous inlay',(.12,.86,.56),.35,.18,((.07,.80,.40),2.1))
railred=material('Copper-red downtrend inlay',(.70,.17,.12),.38,.22,((1.0,.12,.05),1.35))
glass=material('Tinted glass supports',(.045,.22,.21),.57,.19);glass.node_tree.nodes.get('Principled BSDF').inputs['Coat Weight'].default_value=.75
base=material('Dark smoked metal plinth',(.013,.034,.038),.55,.33,noise=True)
gridmat=material('Subtle embedded grid',(.09,.20,.19),.55,.38,((.035,.19,.14),.25))
supportcap=material('Support ferrule',(.18,.32,.30),.78,.26)
bull=material('Market bar mint',(.03,.35,.20),.50,.22,((.025,.28,.12),.7))
bear=material('Market bar copper',(.36,.085,.053),.48,.26,((.32,.055,.025),.45))
def mesh_obj(name,verts,faces,mats,indices=None):
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(verts,[],faces);mesh.update()
    obj=bpy.data.objects.new(name,mesh);scene.collection.objects.link(obj)
    for m in mats:obj.data.materials.append(m)
    if indices:
        for f,i in zip(mesh.polygons,indices):f.material_index=i
    return obj
def cube(name,loc,scale,mat,bevel=.04):
    bpy.ops.mesh.primitive_cube_add(size=2,location=loc);o=bpy.context.object;o.name=name;o.scale=scale
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True);o.data.materials.append(mat)
    if bevel:
        mod=o.modifiers.new('Machined edges','BEVEL');mod.width=bevel;mod.segments=3
        o.modifiers.new('Weighted light normals','WEIGHTED_NORMAL')
    return o
def pipe(name,points,r,mat):
    c=bpy.data.curves.new(name,'CURVE');c.dimensions='3D';c.resolution_u=4;c.bevel_depth=r;c.bevel_resolution=3
    s=c.splines.new('POLY');s.points.add(len(points)-1)
    for p,co in zip(s.points,points):p.co=(*co,1)
    o=bpy.data.objects.new(name,c);scene.collection.objects.link(o);o.data.materials.append(mat);return o
def cyl(name,loc,r,depth,mat):
    bpy.ops.mesh.primitive_cylinder_add(vertices=32,radius=r,depth=depth,location=loc);o=bpy.context.object;o.name=name;o.data.materials.append(mat)
    bevel=o.modifiers.new('Rounded ends','BEVEL');bevel.width=.028;bevel.segments=3
    o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    return o
# Upward market trend, with genuine correction valleys.
control=[(-5.45,.05,.52),(-4.26,.16,1.26),(-3.33,-.18,.88),(-1.9,.14,2.40),(-.72,-.23,1.65),(.70,.14,3.05),(1.94,-.15,2.38),(3.22,.19,3.86),(4.28,.03,3.48),(5.48,.15,4.66)]
pts=[];trends=[]
for i in range(len(control)-1):
    a=Vector(control[i]);b=Vector(control[i+1])
    for j in range(22):
        t=j/22;s=(1-math.cos(math.pi*t))/2
        pts.append(Vector((a.x+(b.x-a.x)*t,a.y+(b.y-a.y)*s,a.z+(b.z-a.z)*s)))
        trends.append(1 if b.z>a.z else -1)
pts.append(Vector(control[-1]));trends.append(trends[-1])
norm=[]
for i,p in enumerate(pts):
    v=pts[min(i+1,len(pts)-1)]-pts[max(0,i-1)];n=Vector((-v.y,v.x,0)).normalized();norm.append(n)
W=.65;T=.25
verts=[];faces=[];idx=[]
for p,n in zip(pts,norm):verts.extend([tuple(p+n*W),tuple(p-n*W),tuple(p-n*W-Vector((0,0,T))),tuple(p+n*W-Vector((0,0,T)))])
for i in range(len(pts)-1):
    for j in range(4):faces.append((i*4+j,i*4+(j+1)%4,(i+1)*4+(j+1)%4,(i+1)*4+j));idx.append([0,1,2,1][j])
faces.extend([(0,1,2,3),tuple(range((len(pts)-1)*4,len(pts)*4))[::-1]]);idx.extend([1,1])
road=mesh_obj('Continuous sculptural stock-market footpath',verts,faces,[concrete,side,underside],idx)
be=road.modifiers.new('Soft polished edges','BEVEL');be.width=.045;be.segments=3
road.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
# Illuminated edge inlays with green bull stretches and copper-red corrections.
for sign in (-1,1):
    for i in range(len(control)-1):
        a=i*22;b=min((i+1)*22,len(pts)-1)
        pipe('Trend edge '+str(sign)+' '+str(i),[tuple(pts[k]+norm[k]*(sign*W*.97)+Vector((0,0,.016))) for k in range(a,b+1)],.024 if sign>0 else .026,railgreen if trends[a]>0 else railred)
    pipe('Polished lower steel edge', [tuple(p+n*(sign*W*.99)-Vector((0,0,T*.72))) for p,n in zip(pts,norm)],.022,supportcap)
# Sculptural support plinths and a subtle market-chart floor.
cube('Exchange platform',(0,.07,-.065),(5.78,1.17,.10),base,.1)
pipe('Platform mint trim',[(-5.69,-1.03,.02),(5.69,-1.03,.02),(5.69,1.16,.02),(-5.69,1.16,.02),(-5.69,-1.03,.02)],.013,gridmat)
for x in range(-5,6):
    pipe('Grid seam',[(x,-1.04,.04),(x,1.1,.04)],.009,gridmat)
for y in (-.7,-.35,0,.35,.7):
    pipe('Grid seam', [(-5.66,y,.04),(5.66,y,.04)],.007,gridmat)
for i in [5,22,44,65,88,110,132,154,176,194]:
    p=pts[i];height=p.z-T-.06
    if height>0:
        cyl('Glass pillar '+str(i),(p.x,p.y,height/2+.05),.105,height,glass)
        cyl('Foot', (p.x,p.y,.10),.19,.12,supportcap);cyl('Shoulder', (p.x,p.y,height+.025),.16,.09,supportcap)
# Distinct but restrained trading bars along the back of the plinth.
for i,(x,z) in enumerate([(-5.0,.31),(-3.9,.57),(-2.9,.40),(-1.8,.89),(-.8,.65),(.25,1.16),(1.35,.90),(2.45,1.53),(3.55,1.23),(4.73,1.92)]):
    m=bull if i%3!=2 else bear
    cube('Market candle',(x,.95,z*.5+.065),(.10,.11,z*.5),m,.035)
    pipe('Candle wick',[(x,.95,.09),(x,.95,z+.30)],.014,m)
# A few pavement seams add tactile scale, without obstructing the walkway.
for i in range(7,len(pts)-5,13):
    p=pts[i]+Vector((0,0,.007));n=norm[i];pipe('Expansion seam',[tuple(p+n*.59),tuple(p-n*.59)],.007,underside)
bpy.ops.object.camera_add(location=(3.6,-18.5,11.0));cam=bpy.context.object
aim(cam,(0,0,2.2));cam.data.type='ORTHO';cam.data.ortho_scale=13.2;scene.camera=cam
def light(name,loc,energy,color,size,pt=(0,0,2)):
    bpy.ops.object.light_add(type='AREA',location=loc);o=bpy.context.object;o.name=name;o.data.energy=energy;o.data.color=color;o.data.shape='DISK';o.data.size=size;aim(o,pt)
light('Softbox',(-4,-6,11),1800,(.80,1,.97),8)
light('Cool edge',(5,2,9),1600,(.43,.83,1),6)
light('Emerald floor bounce',(-4,4,4),950,(.20,1,.63),5)
light('Warm highlight',(1,-4,6),400,(1,.85,.66),4)
bpy.context.view_layer.update()
def project(p):
    v=world_to_camera_view(scene,cam,p)
    return [round(v.x,6),round(1-v.y,6)]
out=[]
length=0
for i,(p,n) in enumerate(zip(pts,norm)):
    if i:length+=(p-pts[i-1]).length
    v=pts[min(i+1,len(pts)-1)]-pts[max(i-1,0)]
    out.append({'x':project(p)[0],'y':project(p)[1],'left':project(p+n*.39),'right':project(p-n*.39),'railA':project(p+n*W*.97),'railB':project(p-n*W*.97),'d':round(length,5),'trend':trends[i],'angle':round(math.atan2(v.y,v.x),4),'slope':round(math.atan2(v.z,math.hypot(v.x,v.y)),4)})
folder=os.path.abspath(sys.argv[sys.argv.index('--')+1] if '--' in sys.argv else 'public/market-walk');os.makedirs(folder,exist_ok=True)
height=abs(project(Vector((0,0,1.0)))[1]-project(Vector((0,0,0)))[1])
with open(os.path.join(folder,'path-data.json'),'w') as f:json.dump({'width':960,'height':800,'modelUnitHeight':height,'path':out},f,separators=(',',':'))
scene.render.filepath=os.path.join(folder,'market-path.png');bpy.ops.render.render(write_still=True)
print('PATH COMPLETE',flush=True)
