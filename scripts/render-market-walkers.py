"""Create original, articulated, physically-lit walking people for the CCX hero."""
import bpy, math, os, sys, json
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
bpy.ops.object.select_all(action='SELECT');bpy.ops.object.delete(use_global=False)
sc=bpy.context.scene;sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=14;sc.cycles.use_denoising=False
sc.cycles.max_bounces=5;sc.cycles.diffuse_bounces=2;sc.cycles.glossy_bounces=2
sc.render.resolution_x=168;sc.render.resolution_y=208;sc.render.resolution_percentage=100
sc.render.film_transparent=True;sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGBA'
sc.view_settings.view_transform='AgX';sc.view_settings.look='AgX - Medium High Contrast';sc.view_settings.exposure=.32
sc.world.use_nodes=True;sc.world.node_tree.nodes.get('Background').inputs['Color'].default_value=(.12,.18,.20,1);sc.world.node_tree.nodes.get('Background').inputs['Strength'].default_value=.7
def material(name,col,rough=.5):
    m=bpy.data.materials.new(name);m.use_nodes=True;p=m.node_tree.nodes.get('Principled BSDF');p.inputs['Base Color'].default_value=(*col,1);p.inputs['Roughness'].default_value=rough;return m
skin=material('Skin',(.56,.29,.17),.48);p=skin.node_tree.nodes.get('Principled BSDF');p.inputs['Subsurface Weight'].default_value=.12;p.inputs['Subsurface Radius'].default_value=(1,.45,.2)
hair=material('Hair',(.021,.015,.012),.40)
shirt=material('Fabric',(.14,.56,.38),.72)
pants=material('Trousers',(.045,.075,.105),.75)
shoe=material('Leather',(.029,.040,.046),.45)
sole=material('Shoe sole',(.46,.48,.46),.74)
detail=material('Clothing trim',(.12,.20,.21),.57)
eye=material('Eyes',(.020,.014,.014),.38)
bag=material('Canvas backpack',(.095,.16,.16),.8)
def uv(name,loc,scale,m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=16,location=loc);o=bpy.context.object;o.name=name;o.scale=scale;o.data.materials.append(m)
    for f in o.data.polygons:f.use_smooth=True
    return o
def tapered(name,m):
    # A rounded, tapered cylindrical piece; Z is the long axis.
    verts=[];faces=[];rings=[(-.5,.60),(-.45,.90),(-.30,1.00),(.08,.94),(.34,.78),(.47,.62),(.5,.46)]
    for z,r in rings:
        for k in range(20):
            a=math.tau*k/20;verts.append((r*math.cos(a),r*math.sin(a),z))
    for i in range(len(rings)-1):
        for k in range(20):faces.append((i*20+k,i*20+(k+1)%20,(i+1)*20+(k+1)%20,(i+1)*20+k))
    faces.append(tuple(range(20))[::-1]);faces.append(tuple(range((len(rings)-1)*20,len(rings)*20)))
    me=bpy.data.meshes.new(name);me.from_pydata(verts,[],faces);me.update();o=bpy.data.objects.new(name,me);sc.collection.objects.link(o);o.data.materials.append(m)
    for f in me.polygons:f.use_smooth=True
    return o
def point_segment(o,a,b,r1,r2=None):
    a=Vector(a);b=Vector(b);v=b-a;o.location=(a+b)/2;o.rotation_mode='QUATERNION';o.rotation_quaternion=v.to_track_quat('Z','Y');o.scale=(r1,r1 if r2 is None else r2,max(.0001,v.length))
def cloth_torso():
    verts=[];faces=[];rings=[(.91,.115,.15),(1.00,.111,.155),(1.12,.133,.169),(1.27,.127,.204),(1.38,.111,.214),(1.435,.073,.134),(1.45,.065,.069)]
    for z,rx,ry in rings:
        for k in range(32):
            a=math.tau*k/32;verts.append((rx*math.cos(a)+.015*(z-.9),ry*math.sin(a),z))
    for i in range(len(rings)-1):
        for k in range(32):faces.append((i*32+k,i*32+(k+1)%32,(i+1)*32+(k+1)%32,(i+1)*32+k))
    faces.extend([tuple(range(32))[::-1],tuple(range((len(rings)-1)*32,len(rings)*32))])
    me=bpy.data.meshes.new('Tailored shirt');me.from_pydata(verts,[],faces);me.update();o=bpy.data.objects.new('Tailored shirt',me);sc.collection.objects.link(o);o.data.materials.append(shirt)
    for f in me.polygons:f.use_smooth=True
    mod=o.modifiers.new('Smooth tailored fabric','SUBSURF');mod.levels=1;mod.render_levels=1
    return o
torso=cloth_torso();pelvis=uv('Waist and hips',(0,0,.898),(.109,.159,.145),pants)
neck=uv('Neck',(.015,0,1.467),(.056,.058,.089),skin)
head=uv('Head',(.037,0,1.594),(.105,.083,.142),skin)
jaw=uv('Jaw and chin',(.065,0,1.554),(.080,.072,.084),skin)
nose=uv('Nose',(.138,0,1.602),(.037,.025,.034),skin)
ears=[uv('Ear',(.028,y,1.602),(.032,.020,.046),skin) for y in [-.078,.078]]
eyes=[uv('Eye',(.127,y,1.628),(.010,.014,.010),eye) for y in [-.043,.043]]
eyebrows=[uv('Eyebrow',(.130,y,1.647),(.012,.019,.005),hair) for y in [-.043,.043]]
haircap=uv('Short sculpted hair',(.020,0,1.684),(.110,.087,.072),hair)
hairback=uv('Back hair',(-.047,0,1.644),(.047,.087,.080),hair)
collar=uv('Collar',(.035,0,1.441),(.075,.079,.038),detail)
bagbody=uv('Backpack',(-.145,0,1.204),(.102,.151,.211),bag)
bagpocket=uv('Backpack pouch',(-.226,0,1.159),(.042,.126,.112),bag)
straps=[uv('Bag strap',(.113,y,1.265),(.018,.028,.155),bag) for y in [-.134,.134]]
bodyparts=[torso,pelvis,neck,head,jaw,nose,*ears,*eyes,*eyebrows,haircap,hairback,collar,bagbody,bagpocket,*straps]
base_loc={o.name:o.location.copy() for o in bodyparts}
legs=[];arms=[]
for y in (-1,1):
    legs.append({'upper':tapered('Thigh',pants),'knee':uv('Knee',(0,0,0),(.070,.067,.070),pants),'lower':tapered('Calf',pants),'shoe':uv('Walking shoe',(0,0,0),(.11,.059,.044),shoe),'sole':uv('Walking sole',(0,0,0),(.117,.063,.018),sole),'y':y})
    arms.append({'upper':tapered('Upper arm',shirt),'elbow':uv('Elbow',(0,0,0),(.040,.042,.044),skin),'lower':tapered('Forearm',skin),'hand':uv('Hand',(0,0,0),(.039,.036,.063),skin),'y':y})
bpy.ops.object.camera_add(location=(3.6,-18.5,8.8));cam=bpy.context.object;cam.location=Vector((3.6,-18.5,8.8)).normalized()*8+Vector((0,0,.86));cam.rotation_euler=(Vector((0,0,.86))-cam.location).to_track_quat('-Z','Y').to_euler();cam.data.type='ORTHO';cam.data.ortho_scale=1.95;sc.camera=cam
def light(name,location,energy,color,size):
    bpy.ops.object.light_add(type='AREA',location=location);o=bpy.context.object;o.name=name;o.data.energy=energy;o.data.color=color;o.data.size=size;o.rotation_euler=(Vector((0,0,.85))-o.location).to_track_quat('-Z','Y').to_euler()
light('Soft key',(1.8,-3,4),370,(.86,1,.96),4)
light('Cool rim',(-1.7,2.4,3.1),370,(.37,.85,1),3)
light('Warm fill',(3,1,2),130,(1,.83,.69),2.7)
variants=[
    {'shirt':(.73,.80,.80),'pants':(.055,.078,.095),'skin':(.58,.32,.19),'hair':(.024,.016,.012),'bag':(.05,.17,.17),'pack':True},
    {'shirt':(.08,.37,.25),'pants':(.15,.18,.21),'skin':(.32,.15,.08),'hair':(.015,.012,.010),'bag':(.18,.22,.22),'pack':False},
    {'shirt':(.78,.45,.16),'pants':(.07,.10,.15),'skin':(.68,.39,.23),'hair':(.055,.023,.013),'bag':(.07,.10,.15),'pack':True},
    {'shirt':(.10,.23,.42),'pants':(.23,.27,.28),'skin':(.45,.22,.13),'hair':(.02,.013,.01),'bag':(.03,.11,.14),'pack':False}
]
def change(m,color):m.node_tree.nodes.get('Principled BSDF').inputs['Base Color'].default_value=(*color,1)
def pose(t):
    bob=.018*(1-math.cos(t*2))/2
    for o in bodyparts:o.location=base_loc[o.name]+Vector((0,0,bob))
    for j,L in enumerate(legs):
        a=t+j*math.pi;x=.255*math.cos(a);anklez=.071+.13*max(0,-math.sin(a));side=L['y']*.095
        hip=Vector((0,side,.87+bob));ank=Vector((x,side,anklez));d=ank-hip;dist=min(d.length,.851);v=d.normalized();perp=Vector((-v.z,0,v.x)).normalized();knee=(hip+ank)/2+perp*math.sqrt(max(.0,.432**2-(dist/2)**2))
        point_segment(L['upper'],hip,knee,.090,.078);L['knee'].location=knee;point_segment(L['lower'],knee,ank,.068,.062)
        L['shoe'].location=ank+Vector((.047,0,-.027));L['sole'].location=ank+Vector((.048,0,-.062));L['shoe'].rotation_euler.y=.21*max(0,-math.sin(a));L['sole'].rotation_euler.y=L['shoe'].rotation_euler.y
    for j,A in enumerate(arms):
        a=t+j*math.pi;side=A['y'];shoulder=Vector((.009,side*.212,1.367+bob));ang=-.46*math.cos(a)
        elbow=shoulder+Vector((.272*math.sin(ang),side*.033,-.272*math.cos(ang)))
        wrist=elbow+Vector((.224*math.sin(ang+.25),-side*.016,-.224*math.cos(ang+.25)))
        point_segment(A['upper'],shoulder,elbow,.055,.048);A['elbow'].location=elbow;point_segment(A['lower'],elbow,wrist,.040,.035);A['hand'].location=wrist+Vector((.014,0,-.018));A['hand'].rotation_euler.y=ang
folder=os.path.abspath(sys.argv[sys.argv.index('--')+1] if '--' in sys.argv else '/tmp/ccx-walkers');os.makedirs(folder,exist_ok=True)
bpy.context.view_layer.update();f=world_to_camera_view(sc,cam,Vector((0,0,0)));top=world_to_camera_view(sc,cam,Vector((0,0,1.75)))
with open(os.path.join(folder,'walker-data.json'),'w') as file:json.dump({'frameWidth':168,'frameHeight':208,'styles':4,'frames':10,'anchor':[f.x,1-f.y],'bodyHeight':top.y-f.y},file)
for style,v in enumerate(variants):
    for mat,key in [(shirt,'shirt'),(pants,'pants'),(skin,'skin'),(hair,'hair'),(bag,'bag')]:change(mat,v[key])
    change(detail,tuple(c*.62 for c in v['shirt']))
    for o in [bagbody,bagpocket,*straps]:o.hide_render=not v['pack']
    for j in range(10):
        pose(j*math.tau/10);sc.render.filepath=os.path.join(folder,f'person_{style}_{j:02d}.png');bpy.ops.render.render(write_still=True);print('WALKER COMPLETE',style,j,flush=True)
