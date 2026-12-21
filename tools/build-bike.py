import bpy, math, random, os
from mathutils import Vector
bpy.ops.wm.read_factory_settings(use_empty=True)
random.seed(42)
def mat(name, color, roughness=.65, metal=0):
    m=bpy.data.materials.new(name); m.diffuse_color=(*color,1); m.use_nodes=True
    p=next(n for n in m.node_tree.nodes if n.type=='BSDF_PRINCIPLED')
    p.inputs['Base Color'].default_value=(*color,1); p.inputs['Roughness'].default_value=roughness; p.inputs['Metallic'].default_value=metal
    return m
pvc=mat('Ivory PVC',(.84,.84,.76),.36)
joint=mat('Gray PVC couplers',(.57,.61,.62),.48)
rubber=mat('Rubber',(.035,.036,.038),.92)
steel=mat('Salvaged steel',(.34,.38,.4),.4,.75)
yellow=mat('Sponge foam',(.95,.68,.09),.98)
pores=mat('Sponge pores',(.57,.33,.035),1)
def finish(o,name,m):
    o.name=name; o.data.materials.append(m)
    for p in o.data.polygons: p.use_smooth=True
    return o
def pipe(a,b,r,m=pvc,name='PVC pipe'):
    a,b=Vector(a),Vector(b); d=b-a
    bpy.ops.mesh.primitive_cylinder_add(vertices=20,radius=r,depth=d.length,location=(a+b)/2)
    o=bpy.context.object; o.rotation_euler=d.to_track_quat('Z','Y').to_euler()
    return finish(o,name,m)
def ball(p,r,m,name):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=12,ring_count=8,radius=r,location=p)
    return finish(bpy.context.object,name,m)
def torus(p,r,t,m,name):
    bpy.ops.mesh.primitive_torus_add(major_segments=48,minor_segments=12,location=p,rotation=(0,math.pi/2,0),major_radius=r,minor_radius=t)
    return finish(bpy.context.object,name,m)
def box(p,dim,m,name,bevel=.025):
    bpy.ops.mesh.primitive_cube_add(size=1,location=p); o=bpy.context.object; o.dimensions=dim
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    mod=o.modifiers.new('Rounded edges','BEVEL'); mod.width=bevel; mod.segments=3
    bpy.ops.object.modifier_apply(modifier=mod.name); return finish(o,name,m)
# Blender -Y is game +Z, X is the wheel axle.
front=(0,-.69,.35); rear=(0,.69,.35)
head=(0,-.42,.99); seat=(0,.27,.91); crank=(0,.12,.36)
for a,b in [(head,seat),(head,crank),(seat,crank)]:
    pipe(a,b,.041)
    for end in (a,b):
        d=(Vector(b)-Vector(a)).normalized()*.055
        pipe(Vector(end)-d,Vector(end)+d,.052,joint,'Socket fitting')
for side in [-1,1]:
    pipe((side*.067,-.43,.91),(side*.067,-.69,.35),.027)
    pipe((side*.055,.69,.35),(side*.045,.27,.91),.026)
    pipe((side*.055,.69,.35),(side*.045,.12,.36),.026)
pipe(head,(0,-.50,1.17),.035)
# Smooth bent pipe handlebar.
curve=bpy.data.curves.new('Bent PVC handlebar','CURVE'); curve.dimensions='3D'; curve.bevel_depth=.027; curve.bevel_resolution=4
s=curve.splines.new('BEZIER'); pts=[(-.32,-.38,1.2),(-.20,-.45,1.22),(-.08,-.51,1.15),(0,-.51,1.15),(.08,-.51,1.15),(.20,-.45,1.22),(.32,-.38,1.2)]
s.bezier_points.add(len(pts)-1)
for bp,p in zip(s.bezier_points,pts): bp.co=p; bp.handle_left_type='AUTO'; bp.handle_right_type='AUTO'
o=bpy.data.objects.new('Bent PVC handlebar',curve); bpy.context.collection.objects.link(o); curve.materials.append(pvc)
for sign in [-1,1]:
    pipe((sign*.24,-.415,1.215),(sign*.34,-.37,1.20),.034,rubber,'Grip')
pipe(seat,(0,.27,1.02),.035,joint)
box((0,.25,1.035),(.22,.35,.085),yellow,'Kitchen sponge saddle',.035)
for i in range(86):
    x=random.uniform(-.09,.09); y=random.uniform(.10,.40)
    o=ball((x,y,1.077),random.uniform(.005,.012),pores,'Foam pore'); o.scale.z=.21
for label,center in [('Front',front),('Rear',rear)]:
    old=set(bpy.data.objects)
    torus(center,.312,.038,rubber,label+' tire')
    torus(center,.283,.014,steel,label+' rim')
    pipe((-.08,center[1],center[2]),(.08,center[1],center[2]),.035,steel,label+' hub')
    for i in range(16):
        ang=i*math.tau/16
        pipe((.018*(-1)**i,center[1],center[2]),(0,center[1]+.283*math.cos(ang),center[2]+.283*math.sin(ang)),.004,steel,'Spoke')
    bpy.ops.object.empty_add(type='PLAIN_AXES',location=center); pivot=bpy.context.object; pivot.name=label+'Wheel'
    bpy.context.view_layer.update()
    for ob in set(bpy.data.objects)-old-{pivot}:
        mw=ob.matrix_world.copy(); ob.parent=pivot; ob.matrix_world=mw
for sign in [-1,1]:
    pipe((0,.12,.36),(sign*.13,.12,.36),.025,steel)
    pipe((sign*.13,.12,.36),(sign*.13,.12+sign*.105,.36+sign*.11),.014,steel)
    box((sign*.18,.12+sign*.105,.36+sign*.11),(.13,.09,.034),rubber,'Pedal',.008)
# Join all sponge pores as one mesh to reduce draw calls.
bpy.ops.object.select_all(action='DESELECT')
for ob in bpy.data.objects:
    if ob.name.startswith('Foam pore'): ob.select_set(True); bpy.context.view_layer.objects.active=ob
bpy.ops.object.join()
os.makedirs('assets/models/vehicles',exist_ok=True)
bpy.ops.export_scene.gltf(filepath=os.path.abspath('assets/models/vehicles/pvc_bike.glb'),export_format='GLB')
