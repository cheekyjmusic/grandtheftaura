"""blender -b -t 2 -P tools/build-freighter.py"""
import bpy, math
from pathlib import Path
from math import sin, cos, pi
out = Path(__file__).resolve().parents[1]/"assets/models/props"
bpy.ops.wm.read_factory_settings(use_empty=True)
colors = {}
def finish(color):
    obj = bpy.context.object
    if color not in colors:
        mat = colors[color] = bpy.data.materials.new(color)
        mat.diffuse_color = [pow(int(color[i:i+2],16)/255,2.2) for i in (0,2,4)] + [1]
        mat.use_nodes=True
        bsdf=mat.node_tree.nodes.get('Principled BSDF')
        bsdf.inputs['Base Color'].default_value=mat.diffuse_color
        bsdf.inputs['Roughness'].default_value=.56
        bsdf.inputs['Metallic'].default_value=.22
    obj.data.materials.append(colors[color])
    return obj

# Dimensions and positions in game space, +Z forward.
def box(c,x,y,z,w,h,d):
    bpy.ops.mesh.primitive_cube_add(size=1,location=(x,-z,y))
    o=finish(c)
    o.scale=(w,d,h)
    return o

def cylinder(c,x,y,z,r,h):
    bpy.ops.mesh.primitive_cylinder_add(vertices=16,radius=r,depth=h,location=(x,-z,y))
    return finish(c)

def join(name, pivot=(0,0,0)):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.join()
    bpy.context.scene.cursor.location=pivot
    bpy.ops.object.origin_set(type='ORIGIN_CURSOR')
    bpy.context.object.name=name
    bpy.ops.object.select_all(action='DESELECT')

def export(name):
    bpy.ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_format='GLB',export_yup=True)
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.object.delete()

navy,red,deck,ice,glass,gold='182F44','B6422E','476167','E2E5D8','103D50','F3AD35'
# Flared bow, stepped boot stripe and tapered keel.
outline=[(-7,-28),(-8,-25),(-8,19),(-6,24),(-3,28),(0,30),(3,28),(6,24),(8,19),(8,-25),(7,-28)]
for low,high,a,b,c in [(-3,.55,.76,.97,red),(.55,3.65,.97,1,navy),(3.65,3.82,1,1,ice),(3.82,4,1,1,deck)]:
    verts=[(x*s,-z*s,y) for y,s in [(low,a),(high,b)] for x,z in outline]
    n=len(outline)
    faces=[tuple(reversed(range(n))),tuple(range(n,n*2))]+[(i,(i+1)%n,(i+1)%n+n,i+n) for i in range(n)]
    mesh=bpy.data.meshes.new('strake')
    mesh.from_pydata(verts,[],faces)
    obj=bpy.data.objects.new('hull',mesh)
    bpy.context.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    finish(c)
for side in (-1,1):
    for start,end in [(-24,-3),(3,19)]:
        for z in range(start,end+1,2):
            box(ice,side*7.89,4.52,z,.07,1.04,.07)
        for y in (4.45,5):
            box(ice,side*7.89,y,(start+end)/2,.065,.065,end-start)
    for z in range(-23,20,3):
        box(gold,side*6.25,4.014,z,.12,.025,1.8)
        box(ice,side*1.65,4.014,z,.09,.025,1.8)
    for z in (-1,1):
        cylinder(gold,8*side,2.65,z,.075,4.9)
    for i in range(11):
        box(gold,8.05*side,.44+i*.35,0,.15,.075,2)
    for z in (-23,17):
        for k in (-.42,.42):
            cylinder(navy,side*7,4.27,z+k,.23,.54)
            cylinder(navy,side*7,4.56,z+k,.29,.07)
box(ice,0,7,-21,11,6,8)
for y in (5.6,8.4):
    for i in range(-4,5):
        box(glass,i,y,-16.96,.64,.83,.09)
    for s in (-1,1):
        for z in range(-24,-17):
            box(glass,5.52*s,y,z,.09,.85,.56)
    box(navy,0,y+1,-21,11.3,.18,8.3)
box(ice,0,11,-21,14,2.6,6)
for i in range(-6,7):
    box(glass,i,11.3,-21,.89,1.45,6.09)
for s in (-1,1):
    for i in range(-2,3):
        box(glass,7*s,11.3,-21+i,.13,1.45,.87)
    cylinder(red,s*3,11,-25,1,6)
    cylinder(navy,s*3,14,-25,1.03,1)
box(navy,0,12.4,-21,14.6,.23,6.5)
cylinder(ice,0,15,-21,.17,5)
for y in [14,16]:
    box(ice,0,y,-21,4,.12,.15)
box(gold,0,17.6,-21,2,.35,.5)
# Foredeck crane with hanging hook and a stack of corrugated containers.
for x,c in [(-3,'2F7181'),(0,red),(3,gold)]:
    box(c,x,6.6,19,2.85,5.2,6)
    for i in range(14):
        box(c,x,6.6,16+i*.45,2.98,5.12,.13)
    box(navy,x,6.6,19,2.95,.08,6.04)
cylinder(gold,0,9,24,.65,10)
box(gold,0,14,16,1.1,1,22)
box(navy,0,13,25,2,1.1,3)
for x in (-.34,.34):
    cylinder(navy,x,11,6,.035,5)
box(gold,0,8.5,6,1,.58,.5)
join('Freighter')
export('freighter')

def oval(c,y,z,a,b,d):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=20,ring_count=12,location=(0,-z,y))
    o=finish(c)
    o.scale=(a,d,b)
oval(navy,0,0,1.28,1.22,2.8)
oval('51869B',.25,.8,1.25,.94,2.15)
oval(ice,-.39,.1,1.31,.76,2.67)
box(navy,0,.31,1.93,.1,1.59,2)
for s in (-1,1):
    box(navy,s*1.2,.27,.7,.1,1.44,.15)
    box(navy,s*1.12,-1.45,0,.13,.13,4.7)
    for z in (-1,1):
        box(navy,s*1.1,-1,z,.12,.94,.13)
    box(gold,1.3*s,-.3,0,.08,.32,.58)
box(navy,0,.33,-4,.48,.54,5.8)
box(ice,0,.93,-6.6,.19,1.91,.7)
box(red,0,1.9,-6.6,.2,.28,.71)
box(ice,0,.5,-5.8,3,.12,.68)
cylinder(navy,0,1.35,0,.14,.94)
cylinder(ice,0,-1,1.55,.24,.45)
join('Airframe')
# Keep rotor pivots separate.
for i in range(4):
    a=i*pi/2
    o=box(navy,2.6*cos(a),1.85,-2.6*sin(a),5.2,.065,.24)
    o.rotation_euler.z=a
    o=box(gold,5.2*cos(a),1.85,-5.2*sin(a),.33,.07,.24)
    o.rotation_euler.z=a
bpy.data.objects['Airframe'].hide_set(True)
join('Rotor',(0,0,1.85))
bpy.data.objects['Airframe'].hide_set(False)
box(navy,.21,.9,-6.6,.1,.15,2)
box(navy,.21,.9,-6.6,.1,2,.15)
bpy.context.object.name='TailBlade'
bpy.data.objects['Cube'].name='TailCross'
export('police_heli')

# Raised traction bars and foundry markings for the existing street cover.
for i in range(-5,6):
    w=math.sqrt(.36-(i*.11)**2)*2
    box('50575C',0,.036,i*.11,w,.012,.034)
for r in (.63,.7):
    bpy.ops.mesh.primitive_torus_add(major_radius=r,minor_radius=.012,location=(0,0,.034))
    finish('757A7E')
for s in (-1,1):
    box(navy,.44*s,.046,0,.15,.012,.066)
box(gold,0,.049,.33,.28,.012,.065)
join('DrainGrille')
export('drain_grille')
