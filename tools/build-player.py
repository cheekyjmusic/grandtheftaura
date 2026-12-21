"""Run node tools/player-base.mjs hero.json then Blender -b -P tools/build-player.py from repo root."""
import bpy, json, math, numpy as np
from pathlib import Path
from mathutils import Vector

root = Path.cwd()
import runpy
sculpt = runpy.run_path(str(root/'tools/character_sculpt.py'))['sculpt']
data = json.loads((root/'hero.json').read_text())
bpy.ops.wm.read_factory_settings(use_empty=True)
scene = bpy.context.scene

def xyz(p):
    return Vector((p[0],-p[2],p[1]))

# Bake the portrait into the planar face region. Keep the edge strip plain for limbs and ears.
photo = bpy.data.images.load(str(root/'tools/player-face.png'))
w,h = photo.size
pixels = np.array(photo.pixels[:],dtype='f').reshape(h,w,4)
v,u = np.mgrid[0:768,0:768]/767
x,y = (u-.5)*.22,(v-.5)*.26+.085
px = np.clip((.502-x*3.34)*w,0,w-1).astype(int)
py = ((1-np.interp(y,[-.045,-.022,.0285,.056,.098,.1255,.167,.215],
                       [.91,.836,.67,.555,.414,.355,.19,.03]))*(h-1)).astype(int)
width = np.interp(y,[-.035,-.01,.035,.10,.17],[.020,.048,.069,.076,.064])
mask = np.clip((width-abs(x))/.017,0,1)*np.clip((y+.033)/.019,0,1)*np.clip((.168-y)/.025,0,1)
atlas = bpy.data.images.new('Complexion',768,768)
rgba = pixels[py,px].copy()
rgba[:,:,:3] = rgba[:,:,:3]*mask[:,:,None]+np.array([.735,.474,.337])*(1-mask[:,:,None])
atlas.pixels.foreach_set(rgba.ravel())
atlas.pack()

bpy.ops.object.armature_add(enter_editmode=True)
rig = bpy.context.object
rig.name = 'Mateo'
bones = rig.data.edit_bones
bones.remove(bones[0])
for name,parent,p in data['bones']:
    b = bones.new(name)
    b.head = xyz(p)
    b.tail = b.head+Vector((0,0,.06))
    if parent: b.parent = bones[parent]
bpy.ops.object.mode_set(mode='OBJECT')

for name in ['Skin','Outfit','Trainers','Hair']:
    part = data[name]
    pos = np.array(part['position']).reshape(-1,3)
    colors = np.array(part['color']).reshape(-1,3)
    uv = np.array(part['uv']).reshape(-1,2)
    if name == 'Hair':
        pos[:,1] += .57
        # Close the crown.
        pos[-161:,:] = (0,.801,0)
    if name == 'Skin':
        for i,(x,y,z) in enumerate(pos):
            if y < .53 or z > -.008 or abs(x) > .081:
                uv[i] = (.03,.03)
            elif y > .54:
                # Taper chin and strengthen the cheek and brow planes.
                pos[i,0] *= 1-.054*math.exp(-((y-.58)/.029)**2)
                pos[i,2] -= .003*math.exp(-((y-.693)/.011)**2)
    if name == 'Outfit':
        for i,(x,y,z) in enumerate(pos):
            # Directional tension folds at the hem, knees and ankle cuffs.
            strength = sum(math.exp(-((y-c)/s)**2) for c,s in [(.075,.08),(-.43,.064),(-.72,.055)])
            fold = strength*math.sin(143*y+23*x+math.sin(45*x+21*z))
            pos[i,2] += .0034*fold*np.sign(z)
            colors[i] *= 1+.19*fold
            # Round the sleeve caps and follow the slope from neck to deltoid.
            if y > .42 and abs(x) > .14:
                slope = min(1,(y-.42)/.077)
                pos[i,1] -= slope*(abs(x)-.167)*.30
            if .284 < y < .302 and abs(x) > .164:
                colors[i] *= .75
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata([xyz(p) for p in pos],[],np.array(part['index']).reshape(-1,3).tolist())
    mesh.update()
    obj = bpy.data.objects.new(name,mesh)
    scene.collection.objects.link(obj)
    obj.parent = rig
    obj.modifiers.new('Rig','ARMATURE').object = rig
    groups = [obj.vertex_groups.new(name=b[0]) for b in data['bones']]
    for i in range(len(pos)):
        if name == 'Hair':
            groups[2].add([i],1,'REPLACE')
        else:
            for j in range(i*4,i*4+4):
                if part['skinWeight'][j]:
                    groups[part['skinIndex'][j]].add([i],part['skinWeight'][j],'REPLACE')
    mesh.polygons.foreach_set('use_smooth',[True]*len(mesh.polygons))
    mesh.normals_split_custom_set_from_vertices([xyz(n) for n in np.array(part['normal']).reshape(-1,3)])
    layer = mesh.uv_layers.new()
    for loop in mesh.loops:
        layer.data[loop.index].uv = uv[loop.vertex_index]
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    tree = mat.node_tree
    shader = next(n for n in tree.nodes if n.type == 'BSDF_PRINCIPLED')
    shader.inputs['Roughness'].default_value = dict(Skin=.64,Outfit=.87,Hair=.68,Trainers=.7)[name]
    if name == 'Skin':
        src = tree.nodes.new('ShaderNodeTexImage')
        src.image = atlas
    else:
        attr = mesh.color_attributes.new(name='Dye',type='FLOAT_COLOR',domain='POINT')
        for i,c in enumerate(colors): attr.data[i].color = (*c,1)
        src = tree.nodes.new('ShaderNodeVertexColor')
        src.layer_name = 'Dye'
    tree.links.new(src.outputs[0],shader.inputs['Base Color'])
    mesh.materials.append(mat)
    if name == 'Outfit':
        import bmesh
        bm = bmesh.new()
        bm.from_mesh(mesh)
        bmesh.ops.subdivide_edges(bm, edges=list(bm.edges), cuts=2, use_grid_fill=True)
        for vert in bm.verts:
            x,z,y = vert.co
            # Soft diagonal creases across the lower back and tension at the armpits.
            if abs(x)<.22 and -.035<y<.46:
                a = math.exp(-((y-.094)/.10)**2)
                b = math.exp(-((y-.33)/.07)**2)*min(1,abs(x)/.16)**3
                d = a*math.sin(94*y+8*math.sin(7*x)+3*math.sin(19*x+y*15))
                d += b*math.sin(116*y-50*abs(x))
                fade = min(1,(.22-abs(x))/.06,(y+.035)/.05,(.46-y)/.05)
                vert.co.y += .004*d*z/.12*fade
        bm.to_mesh(mesh)
        bm.free()
        mesh.update()
    if name in ('Skin', 'Outfit'):
        sculpt(mesh, name == 'Skin', 'man')
        mesh.normals_split_custom_set_from_vertices([v.normal[:] for v in mesh.vertices])

bpy.ops.export_scene.gltf(filepath=str(root/'assets/models/mateo.glb'),export_format='GLB',export_animations=False)
scene.render.engine='CYCLES'
scene.cycles.samples=4
scene.render.resolution_x=560
scene.render.resolution_y=680
scene.render.resolution_percentage=100
scene.world=bpy.data.worlds.new('Studio')
scene.world.color=(.45,.48,.55)
bpy.ops.object.camera_add(location=(-.43,2,.49))
cam=scene.camera=bpy.context.object
cam.data.type='ORTHO'
cam.data.ortho_scale=.72
cam.rotation_euler=(Vector((0,0,.46))-cam.location).to_track_quat('-Z','Y').to_euler()
for location,power in [((1,2,2),85),((-1,-1,2),110)]:
    bpy.ops.object.light_add(type='AREA',location=location)
    light=bpy.context.object
    light.rotation_euler=(-light.location).to_track_quat('-Z','Y').to_euler()
    light.data.energy=power
    light.data.size=2
scene.render.filepath=str(root/'tools/mateo-front.png')
bpy.ops.render.render(write_still=True)

cam.location=(.65,-2,.05)
cam.rotation_euler=(Vector((0,0,-.02))-cam.location).to_track_quat('-Z','Y').to_euler()
cam.data.ortho_scale=1.87
scene.render.filepath=str(root/'tools/mateo-back.png')
bpy.ops.render.render(write_still=True)
