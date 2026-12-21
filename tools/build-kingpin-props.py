import bpy, math, random
from pathlib import Path
from mathutils import Vector
exec(Path(__file__).with_name('build-items.py').read_text().split('def make(id):')[0])
ROOT=Path(__file__).resolve().parent.parent/'assets/models'
props=ROOT/'props'; props.mkdir(exist_ok=True)
random.seed(43)
rust=mat('Oxidized steel',(.22,.15,.10),.55,.82)
orange=mat('Rust flakes',(.38,.13,.045),.2,.88)
charcoal=mat('Dark steel',(.095,.10,.10),.7,.65)
paper=mat('Aged paper',(.84,.76,.58),0,.9)
ink=mat('Print ink',(.035,.026,.021),0,.9)
cork=mat('Cork board',(.32,.16,.065),0,.94)
photo=mat('Photo sky',(.27,.40,.47),0,.8)
concrete=mat('Photo building',(.58,.55,.48),0,.85)
string=mat('Red thread',(.65,.02,.02),0,.7)
def clear():
    bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
def export(folder,name):
    bpy.ops.export_scene.gltf(filepath=str(folder/(name+'.glb')),export_format='GLB')
def text(label,p,size,m):
    bpy.ops.object.text_add(location=xyz(p),rotation=(math.pi/2,0,0))
    o=bpy.context.object; o.data.body=label; o.data.size=size; o.data.align_x='CENTER'; o.data.align_y='CENTER'; o.data.extrude=.0004
    o.data.materials.append(m); bpy.ops.object.convert(target='MESH'); return o
def stick(p):
    x,y,z=p
    tube((x,y,z-.15),(x,y,z+.15),.047,.047,red)
    tube((x,y,z-.065),(x,y,z+.065),.048,.048,paper)
    tube((x,y,z-.152),(x,y,z-.145),.045,.045,brown)
    tube((x,y,z+.145),(x,y,z+.152),.045,.045,brown)
clear(); stick((0,0,0)); export(ROOT/'items','dynamite')
clear()
for y,xs in [(0,[-.10,0,.10]),(.086,[-.05,.05])]:
    for x in xs: stick((x,y,0))
for z in [-.085,.085]: box((0,.043,z),(.31,.19,.028),dark,.004)
export(props,'dynamite_pack')
clear()
# Hinge at x=0, front is +z in game space.
box((-.735,1.235,0),(1.47,2.47,.075),rust,.009)
for side in [-1,1]:
    for x in [-.055,-1.415]: box((x,1.235,side*.049),(.065,2.39,.024),charcoal,.004)
    for y in [.055,2.415]: box((-.735,y,side*.049),(1.39,.055,.024),charcoal,.004)
for i in range(65):
    x=random.uniform(-1.39,-.08); y=random.uniform(.12,2.34)
    box((x,y,.042),(random.uniform(.018,.11),random.uniform(.02,.12),.01),orange if i%2 else charcoal,.002)
box((-1.25,1.13,.08),(.12,.28,.028),charcoal,.006)
box((-1.23,1.14,.13),(.15,.045,.10),steel,.012)
box((-.735,1.83,.064),(1.07,.45,.025),paper,.005)
for x in [-1.24,-.23]: box((x,1.83,.081),(.025,.42,.012),red,.001)
for y in [1.63,2.03]: box((-.735,y,.081),(1.02,.025,.012),red,.001)
text('KEEP OUT',(-.735,1.83,.09),.147,ink)
export(props,'rusty_keep_out_door')
clear()
box((0,0,0),(3.35,1.6,.10),wood,.025); box((0,0,.064),(3.18,1.43,.035),cork,.004)
for x in [-1.64,1.64]: box((x,0,.082),(.075,1.58,.05),brown,.012)
for y in [-.76,.76]: box((0,y,.082),(3.31,.075,.05),brown,.012)
points=[(-1.12,.35),(-.35,.35),(.52,.35),(1.12,-.28),(.10,-.36),(-.92,-.36)]
for i,(x,y) in enumerate(points):
    box((x,y,.102),(.63,.5,.018),paper,.002)
    box((x,y+.035,.115),(.54,.34,.008),photo,.001)
    for j in range(2+(i%2)):
        bx=x-.21+j*.17; h=.12+((i+j)%3)*.047
        box((bx,y-.125+h/2,.121),(.135,h,.008),concrete,.001)
        for k in range(2): box((bx-.026+k*.05,y-.10+h*.55,.129),(.026,.036,.004),charcoal,.001)
    text('EASTGATE '+str(i+1),(x,y-.197,.122),.038,ink)
    ell((x,y+.22,.143),(.024,.024,.024),red)
for a,b in [(0,1),(1,3),(0,5),(5,4),(2,4),(2,3),(1,4)]:
    x,y=points[a]; u,v=points[b]; tube((x,y+.22,.15),(u,v+.22,.15),.006,.006,string,10)
export(props,'kingpin_billboard')
# Character-only pocket props, using the same Blender mesh helpers.
clear(); tube((0,-.044,0),(0,.044,0),.004,.004,paper); tube((0,-.044,0),(0,-.022,0),.0041,.0041,brown); export(props,'cigarette')
clear(); box((0,0,0),(.024,.06,.012),charcoal,.003); box((0,.022,0),(.023,.017,.012),steel,.002); export(props,'lighter')
# Fictional game prop, modeled solely as a stylized exterior.
clear()
box((0,0,.05),(.22,.22,.34),charcoal,.025)
box((0,-.09,.07),(.16,.13,.25),dark,.012)
tube((0,0,-.14),(0,0,-.22),.11,.11,steel)
for i in range(6):
    angle=i*math.tau/6; x=.071*math.cos(angle); y=.071*math.sin(angle)
    tube((x,y,-.16),(x,y,-.57),.019,.019,charcoal)
tube((0,0,-.44),(0,0,-.47),.108,.108,steel)
box((0,.14,.12),(.14,.055,.15),dark,.012)
box((0,-.13,.1),(.12,.12,.07),dark,.012)
export(props,'kingpin_minigun')
