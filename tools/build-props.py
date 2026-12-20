"""Run with Blender --background --factory-startup --python tools/build-props.py"""
import bpy
from math import pi, sin, cos
from pathlib import Path

out = Path(__file__).resolve().parents[1] / 'assets/models/props'
out.mkdir(parents=True, exist_ok=True)
ops = bpy.ops
ops.object.select_all(action='SELECT')
ops.object.delete()
iron, steel, gold = '28343b', '63747a', 'e7b25c'
red, dark = 'd83a27', '942b22'
front = (pi/2, 0, 0)

def finish(color, bevel=0):
    obj = bpy.context.object
    if bevel:
        mod = obj.modifiers.new('Edge', 'BEVEL')
        mod.width = bevel
        ops.object.modifier_apply(modifier=mod.name)
    attr = obj.data.color_attributes.new(name='Paint', type='BYTE_COLOR', domain='CORNER')
    rgba = [v/255 for v in bytes.fromhex(color)] + [1]
    for point in attr.data:
        point.color_srgb = rgba

def box(c, p, size, b=0, rot=(0,0,0)):
    ops.mesh.primitive_cube_add(size=1, location=p, rotation=rot)
    bpy.context.object.scale = size
    ops.object.transform_apply(location=False, rotation=False, scale=True)
    finish(c,b)

def drum(c,z,r,h,x=0,y=0,n=16,rot=(0,0,0),b=0):
    ops.mesh.primitive_cylinder_add(vertices=n,radius=r,depth=h,location=(x,y,z),rotation=rot)
    finish(c,b)

def save(name):
    ops.object.select_all(action='SELECT')
    ops.object.join()
    ops.object.transform_apply(location=True,rotation=True,scale=True)
    bpy.context.object.name = name
    ops.export_scene.gltf(filepath=str(out/(name+'.glb')),export_materials='NONE',
                          export_vertex_color='ACTIVE',export_all_vertex_colors=True,
                          export_active_vertex_color_when_no_material=True)
    ops.object.delete()

drum(iron,.045,.2,.09,b=.012)
drum(red,.36,.145,.59)
for z,r,h,c in [(.1,.174,.05,dark),(.18,.15,.019,red),(.59,.157,.026,dark),
                (.63,.183,.05,red),(.665,.168,.02,iron),(.79,.081,.048,red),(.827,.046,.046,gold)]:
    drum(c,z,r,h,n=6 if c==gold else 16,b=.005)
ops.mesh.primitive_uv_sphere_add(segments=16, ring_count=8,radius=.146,location=(0,0,.654))
finish(red)
for i in range(8):
    a=i*pi/4
    drum(gold,.663,.014,.022,.161*cos(a),.161*sin(a),6)
for a in [-pi/2,0,pi/2]:
    for d,r,h,c in [(.157,.084,.12,red),(.216,.104,.035,iron),(.247,.091,.04,red),(.279,.042,.036,gold)]:
        drum(c,.415 if a else .345,r,h,d*sin(a),-d*cos(a),6 if c==gold else 12,(pi/2,0,a),.005)
save('hydrant')

drum('131e20',.45,.249,.8)
for i in range(18):
    a=i*pi/9
    box('286252' if i%2 else '307362',(.26*sin(a),-.26*cos(a),.46),(.073,.025,.78),0,(0,0,a))
for z,r,h,c in [(.05,.285,.1,iron),(.14,.28,.034,steel),(.775,.28,.032,steel),(.85,.302,.085,iron)]:
    drum(c,z,r,h,b=.008)
for r,z,c in [(.27,.9,'337464'),(.247,.932,iron),(.208,.931,'0c1415')]:
    ops.mesh.primitive_torus_add(major_segments=20,minor_segments=6,major_radius=r,minor_radius=.035,location=(0,0,z))
    finish(c)
drum('0c1415',.892,.225,.008)
box(iron,(0,-.275,.58),(.184,.02,.15),.009)
for z,w in [(.607,.11),(.565,.075)]:
    box(gold,(0,-.288,z),(w,.006,.015))
save('trashcan')

wood=['b86432','da8b49','c67839']
for i in range(5):
    box(wood[i%3],(0,-.296+i*.132,.46),(2.2,.122,.08),.009)
for i in range(3):
    box(wood[2-i],(0,.267+i*.022,.595+i*.149),(2.2,.072,.138),.008,(-.14,0,0))
for x in [-.88,.88]:
    for y in [-.24,.22]:
        box(iron,(x,y,.2),(.086,.086,.4),.009)
        box(steel,(x,y,.023),(.145,.15,.046),.006)
    box(iron,(x,0,.39),(.105,.7,.068),.008)
    box(iron,(x,.332,.676),(.074,.052,.59),.006,(-.14,0,0))
    box(iron,(x,-.22,.555),(.055,.055,.24),.006)
    box(iron,(x,0,.68),(.075,.56,.053),.009)
    for i in range(3):
        drum(gold,.595+i*.149,.013,.012,x,.229+i*.022,8,front)
box(iron,(0,.22,.21),(1.8,.055,.065))
save('bench')

yellow,blue,cream='ffbf22','14316d','fff4cd'
box(yellow,(0,0,.23),(.34,.14,.46),.004)
box('ed7320',(0,0,.459),(.33,.009,.003))
for s in [-1,1]:
    box(cream,(s*.17,0,.24),(.002,.105,.31))
    for i in range(8):
        box(blue,(s*.172,0,.36-i*.033),(.002,.083,.014 if i==0 else .005))
def label(word,z,size,c,y):
    ops.object.text_add(location=(0,y,z),rotation=front)
    t=bpy.context.object.data
    t.body,t.align_x,t.align_y,t.size,t.resolution_u=word,'CENTER','CENTER',size,2
    ops.object.convert(target='MESH')
    finish(c)
drum('ef542c',.193,.145,.003,0,-.071,24,front)
box(blue,(0,-.073,.365),(.34,.004,.112))
label('POP!',.367,.115,cream,-.076)
label('CRUNCH',.277,.051,cream,-.075)
for i in range(7):
    ops.mesh.primitive_torus_add(major_segments=10,minor_segments=4,major_radius=.021,minor_radius=.007,
        location=((i%4-1.5)*.052+(.026 if i>3 else 0),-.076,.169+.041*(i//4)),rotation=front)
    finish([yellow,'91d965',cream][i%3])
box(blue,(0,-.079,.12),(.21,.006,.074),.003)
box(cream,(0,-.08,.157),(.23,.005,.015))
label('CORN RINGS',.041,.032,blue,-.075)
save('cereal')
