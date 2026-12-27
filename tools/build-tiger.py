"""Run in Blender on the supplied Sketchfab tiger. Work in a separate scene."""
import bpy, bmesh, math
from pathlib import Path
from math import sin, cos, pi
from mathutils import Vector

dest = Path(__file__).resolve().parents[1] / 'assets/models/tiger.glb'
src = bpy.data.objects['Object_5']
window = bpy.context.window
original = window.scene
stage = bpy.data.scenes.new('Verdant • Tiger')
window.scene = stage
stage.render.fps = 24
stage.frame_end = 24
def activate(o):
    stage.collection.objects.link(o)
    bpy.context.view_layer.objects.active = o
    o.select_set(True)

def ease(a,b,x):
    t = max(0,min(1,(x-a)/(b-a)))
    return t*t*(3-2*t)

def build():
    data = src.data.copy()
    data.transform(src.matrix_world)
    while len(data.uv_layers)>1: data.uv_layers.remove(data.uv_layers[-1])
    mesh = bpy.data.objects.new('Bengal',data)
    activate(mesh)
    mat = data.materials[0].copy()
    data.materials[0] = mat
    nodes = mat.node_tree
    bs = next(n for n in nodes.nodes if n.type=='BSDF_PRINCIPLED')
    for inp in bs.inputs:
        if inp.name != 'Base Color':
            for link in list(inp.links): nodes.links.remove(link)
    bs.inputs['Roughness'].default_value = .82
    bs.inputs['Metallic'].default_value = 0
    bm = bmesh.new()
    bm.from_mesh(data)
    bmesh.ops.remove_doubles(bm,verts=bm.verts[:],dist=.000035)
    bm.to_mesh(data)
    bm.free()
    dec = mesh.modifiers.new('Game silhouette','DECIMATE')
    dec.ratio = .39
    bpy.ops.object.modifier_apply(modifier=dec.name)
    for face in data.polygons: face.use_smooth=True

    sk = bpy.data.armatures.new('Panthera')
    rig = bpy.data.objects.new('TigerRig',sk)
    activate(rig)
    bpy.ops.object.mode_set(mode='EDIT')
    def joint(name,x,y,z,parent=None):
        b=sk.edit_bones.new(name)
        b.head=(x,y,z)
        b.tail=(x,y,z+.16)
        if parent: b.parent=sk.edit_bones[parent]
        mesh.vertex_groups.new(name=name)
    joint('Spine',0,0,.94)
    joint('Neck',0,-.92,1.09,'Spine')
    joint('Tail',0,.79,1.14,'Spine')
    joint('Tip',0,1.25,.55,'Tail')
    for side,x in [('L',-.17),('R',.17)]:
        for label,y,k in [('Fore',-.81,-.77),('Hind',.48,.54)]:
            tag=label+side
            joint(tag,x,y,.93,'Spine')
            joint(tag+'Lower',x,k,.46,tag)
            joint(tag+'Paw',x,y,.13,tag+'Lower')
    bpy.ops.object.mode_set(mode='OBJECT')
    for v in data.vertices:
        x,y,z=v.co
        tail=ease(.73,.98,y)*ease(.95,1.13,y+(z-.8)*.37) if y<1.05 else 1
        head=ease(-.86,-1.24,y)*ease(.68,1.12,z)
        fore=y<-.4
        tag=('Fore' if fore else 'Hind')+('L' if x<0 else 'R')
        leg=ease(1.08,.56,z)*(ease(-.32,-.61,y) if fore else ease(-.08,.28,y) if z>.55 else 1)
        leg*= (1-tail)*(1-head)
        # The source is frozen mid-stride. Center each paw below its shoulder/hip.
        low=ease(.83,.14,z)
        if fore:
            v.co.y+=leg*low*(.2 if x<0 else .035)
            if x<0: v.co.z-=leg*.078*ease(.52,.08,z)
        else:
            v.co.y+=leg*low*((.29+.14*ease(.31,.09,z)) if x<0 else -.365)
        lower=ease(.64,.32,z)
        paw=ease(.23,.07,z)
        tip=ease(1.09,1.42,y)
        weights={'Spine':1-head-leg-tail,'Neck':head,'Tail':tail*(1-tip),'Tip':tail*tip,
                 tag:leg*(1-lower),tag+'Lower':leg*(lower-paw),tag+'Paw':leg*paw}
        for key,w in weights.items():
            if w>.0001: mesh.vertex_groups[key].add([v.index],w,'REPLACE')
    mesh.parent=rig
    mesh.modifiers.new('Skin','ARMATURE').object=rig
    rig.animation_data_create()
    for name,frames in [('Walk',24),('Run',12),('Jump',16),('Attack',18),('Idle',48)]:
        action=bpy.data.actions.new(name)
        action.use_fake_user=True
        rig.animation_data.action=action
        for f in range(frames+1):
            t=f/frames
            a=2*pi*t
            leap=sin(pi*t)**2 if name=='Jump' else 0
            strike=sin(pi*min(1,max(0,(t-.12)/.76)))**2 if name=='Attack' else 0
            gait={'Walk':.37,'Run':.71}.get(name,0)
            run=name=='Run'
            def pose(key,pitch=0,yaw=0,roll=0,lift=0,reach=0):
                b=rig.pose.bones[key]
                b.rotation_mode='XYZ'
                b.rotation_euler=(pitch,yaw,roll)
                b.location=(0,lift,reach)
                b.keyframe_insert('rotation_euler',frame=f)
                b.keyframe_insert('location',frame=f)
            pitch=.05*gait*sin(a)-.2*leap+.11*strike
            pose('Spine',pitch,.05*gait*sin(a),lift=.012*sin(a)+gait*.052*cos(2*a)+.12*leap+.04*strike,reach=.24*strike)
            pose('Neck',-pitch*.7+.044*sin(a+.6)+.22*strike,.042*sin(a),-.05*strike)
            pose('Tail',.088*cos(a)-.45*leap-.23*strike,.26*sin(a))
            pose('Tip',.12*sin(a),.34*sin(a-1.1))
            for side in ['L','R']:
                for label in ['Fore','Hind']:
                    fore=label=='Fore'
                    tag=label+side
                    phase=a+(0 if side=='L' else (.89 if run else pi))+(0 if fore else (pi if run else 1.67))
                    flex=gait*max(0,sin(phase))**2
                    knee=flex*(.86 if fore else -1.04)+leap*(.54 if fore else -.48)
                    swing=gait*cos(phase)-knee*.46+leap*(-.81 if fore else .7)
                    if fore: swing-=strike*(1.37 if side=='L' else .48)
                    pose(tag,swing,roll=(-.2*strike if tag=='ForeL' else 0),lift=.16*flex)
                    pose(tag+'Lower',knee)
                    pose(tag+'Paw',-.82*(swing+knee)-.72*strike if fore else -.66*(swing+knee))
    stage.frame_set(1)
    bpy.ops.export_scene.gltf(filepath=str(dest),use_active_scene=True,use_selection=True,export_image_format='JPEG',
        export_animation_mode='ACTIONS',export_frame_range=False,export_force_sampling=True,
        export_anim_single_armature=True,export_anim_slide_to_zero=True)
    print(len(data.loop_triangles),dest.stat().st_size)
try:
    build()
finally:
    if bpy.context.mode!='OBJECT': bpy.ops.object.mode_set(mode='OBJECT')
    window.scene=original
