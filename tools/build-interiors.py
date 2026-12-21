"""Generate reusable residential furniture in game coordinates with Blender."""
import bpy
from math import sin, cos, pi
from pathlib import Path
from mathutils import Vector

OUT = Path(__file__).resolve().parents[1] / 'assets/models/interiors'
OUT.mkdir(parents=True, exist_ok=True)

def mat(name, color, rough=.65, metal=0):
    m = bpy.data.materials.new(name)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color, 1)
    p.inputs['Roughness'].default_value = rough
    p.inputs['Metallic'].default_value = metal
    return m

wood = mat('Walnut', (.28,.13,.065))
dark = mat('Dark trim', (.045,.038,.032))
cloth = mat('Tint fabric', (.7,.7,.7), .96)
linen = mat('Linen', (.88,.84,.74), .95)
metal = mat('Brushed metal', (.55,.58,.63), .26,.75)
white = mat('Porcelain', (.93,.94,.92), .19)
black = mat('Black plastic', (.025,.03,.035), .45)
screen = mat('Screen', (.018,.035,.065), .18,.25)
cab = mat('Tint cabinet', (.78,.76,.71))
green = mat('Leaves', (.09,.33,.085), .87)
soil = mat('Soil', (.08,.045,.024))
pot = mat('Terracotta', (.47,.17,.08))
gold = mat('Brass', (.62,.36,.10), .3,.7)
mirror = mat('Mirror surface', (.72,.78,.82), .05,.95)
def xyz(p): return (p[0], -p[2], p[1])
def finish(m, bevel=0, smooth=False):
    o = bpy.context.object
    o.data.materials.append(m)
    if bevel:
        mod = o.modifiers.new('Rounded edges','BEVEL')
        mod.width = bevel
        mod.segments = 2
        bpy.ops.object.modifier_apply(modifier=mod.name)
        o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    if smooth:
        for p in o.data.polygons: p.use_smooth=True
    return o
def box(m,p,s,b=.012):
    bpy.ops.mesh.primitive_cube_add(size=1,location=xyz(p))
    o=bpy.context.object
    o.scale=(s[0],s[2],s[1])
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    return finish(m,b)
def tube(m,a,b,r1,r2=None,n=16):
    a,b=Vector(xyz(a)),Vector(xyz(b))
    d=b-a
    bpy.ops.mesh.primitive_cone_add(vertices=n,radius1=r1,radius2=r1 if r2 is None else r2,depth=d.length,location=(a+b)/2)
    bpy.context.object.rotation_euler=d.to_track_quat('Z','Y').to_euler()
    return finish(m,0,True)
def ell(m,p,s):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=16,ring_count=8,location=xyz(p))
    bpy.context.object.scale=(s[0],s[2],s[1])
    return finish(m,0,True)
def basin(m, cx, cz, rings, n=32):
    # Connected concentric profiles form a genuine hollow bowl with a rolled rim.
    vs=[xyz((cx+rx*cos(i*2*pi/n),y,cz+rz*sin(i*2*pi/n))) for y,rx,rz in rings for i in range(n)]
    fs=[]
    for j in range(len(rings)-1):
        for i in range(n): fs.append(((j+1)*n+i,(j+1)*n+(i+1)%n,j*n+(i+1)%n,j*n+i))
    mesh=bpy.data.meshes.new('Bowl')
    mesh.from_pydata(vs,[],fs); mesh.update()
    o=bpy.data.objects.new('Bowl',mesh); bpy.context.collection.objects.link(o)
    bpy.context.view_layer.objects.active=o; o.select_set(True)
    mesh.materials.append(m)
    for p in mesh.polygons: p.use_smooth=True
def faucet(x,y,z):
    tube(metal,(x,y,z),(x,y+.15,z),.021)
    tube(metal,(x,y+.15,z),(x,y+.15,z+.105),.02)
    tube(metal,(x,y+.15,z+.105),(x,y+.11,z+.105),.02)
    box(metal,(x+.04,y+.05,z),(.09,.018,.025))
def legs(w,d,h):
    for x in (-w,w):
        for z in (-d,d): box(dark,(x,h/2,z),(.055,h,.055))
def table(w,d,h):
    legs(w/2-.08,d/2-.08,h-.055)
    box(wood,(0,h-.027,0),(w,.055,d),.022)
def save(name):
    bpy.ops.object.select_all(action='SELECT')
    bpy.ops.export_scene.gltf(filepath=str(OUT/(name+'.glb')),export_format='GLB',use_selection=True)
    bpy.ops.object.delete()
bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete()
for name,w,n in [('sofa',2.1,3),('armchair',1,1)]:
    legs(w/2-.15,.33,.12)
    box(cloth,(0,.22,0),(w,.24,.9),.065)
    box(cloth,(0,.61,-.33),(w,.62,.25),.075)
    for x in (-w/2+.10,w/2-.10): box(cloth,(x,.46,.02),(.20,.5,.89),.07)
    for i in range(n):
        s=(w-.42)/n
        x=(i-(n-1)/2)*s
        box(cloth,(x,.43,.08),(s-.015,.15,.64),.055)
        box(cloth,(x,.72,-.21),(s-.015,.30,.14),.045)
    save(name)
box(wood,(0,.23,0),(1.55,.31,2.05),.04)
box(linen,(0,.45,.04),(1.45,.20,1.95),.065)
box(cloth,(0,.58,.32),(1.47,.105,1.35),.04)
for x in (-.36,.36): box(linen,(x,.61,-.78),(.55,.16,.34),.065)
box(wood,(0,.72,-1.04),(1.62,.95,.08),.03)
save('bed')
box(wood,(0,.27,0),(.45,.54,.40),.024)
for y in (.17,.39):
    box(dark,(0,y,.205),(.39,.18,.018))
    box(gold,(0,y,.23),(.10,.022,.03))
save('nightstand')
def lamp(height,r):
    tube(dark,(0,0,0),(0,.04,0),r)
    tube(metal,(0,.04,0),(0,height-.12,0),.018)
    tube(linen,(0,height-.26,0),(0,height,0),r*1.2,r*.72)
lamp(.31,.12); save('table_lamp')
lamp(1.77,.16); save('floor_lamp')
box(cab,(0,1.05,0),(1.30,2.10,.55),.025)
for x in (-.32,.32):
    box(cab,(x,1.05,.288),(.61,1.96,.038),.02)
    box(gold,(x/7,1.08,.33),(.028,.23,.04))
save('wardrobe')
box(wood,(0,.26,0),(1.7,.52,.45),.025)
for x in (-.55,0,.55):
    box(dark,(x,.29,.235),(.51,.36,.02))
    box(gold,(x,.38,.26),(.13,.02,.03))
save('tv_stand')
box(black,(0,.02,0),(.41,.04,.24))
box(black,(0,.13,-.02),(.10,.20,.08))
box(black,(0,.42,0),(1.22,.84,.065),.018)
box(screen,(0,.42,.038),(1.16,.78,.015),.008)
ell(green,(.54,.035,.048),(.007,.007,.003))
save('television')
table(1,.55,.42)
box(linen,(.1,.443,.02),(.27,.025,.20))
box(screen,(.1,.462,.02),(.27,.012,.20))
save('coffee_table')
table(1.3,.85,.78)
box(linen,(0,.785,0),(.48,.012,.50))
basin(white,.1,.05,[(.79,.045,.045),(.85,.083,.083),(.855,.078,.078),(.81,.035,.035),(.81,.001,.001)],20)
save('dining_table')
legs(.17,.17,.44)
box(wood,(0,.45,0),(.42,.07,.42),.025)
for x in (-.18,.18): box(wood,(x,.74,-.19),(.045,.57,.045))
box(wood,(0,.91,-.19),(.42,.20,.06),.025)
save('chair')
tube(metal,(0,0,0),(0,.035,0),.16)
tube(metal,(0,.035,0),(0,.32,0),.045)
box(cloth,(0,.34,0),(.34,.075,.34),.04)
save('stool')
box(cab,(0,.45,0),(.60,.9,.62),.018)
box(dark,(0,.05,.28),(.56,.10,.025))
box(cab,(0,.47,.318),(.55,.76,.04),.015)
box(metal,(.18,.70,.35),(.12,.025,.035))
box(dark,(0,.925,.02),(.64,.055,.68),.012)
save('counter')
box(cab,(0,.35,0),(.60,.70,.34),.012)
box(cab,(0,.35,.19),(.55,.62,.04),.012)
box(metal,(.18,.13,.218),(.09,.022,.027))
save('upper_cabinet')
box(metal,(0,.91,0),(.78,1.82,.72),.045)
for y,h in ((.62,1.16),(1.54,.55)):
    box(metal,(0,y,.37),(.75,h,.045),.028)
    box(dark,(-.29,y,.407),(.03,h*.44,.035))
save('fridge')
box(metal,(0,.45,0),(.62,.9,.62),.025)
box(black,(0,.925,0),(.60,.035,.60),.012)
for x in (-.15,.15):
    for z in (-.15,.15):
        tube(dark,(x,.94,z),(x,.955,z),.115)
        tube(metal,(x,.955,z),(x,.965,z),.085)
box(black,(0,.5,.32),(.51,.33,.035),.015)
box(metal,(0,.72,.35),(.48,.04,.05))
for x in (-.21,-.07,.07,.21): tube(black,(x,.83,.32),(x,.83,.36),.032)
save('stove')
basin(metal,0,.02,[(.78,.19,.14),(.95,.25,.19),(.965,.255,.195),(.965,.23,.17),(.82,.15,.10),(.82,.001,.001)])
tube(dark,(0,.82,.02),(0,.824,.02),.025)
faucet(0,.95,-.17); save('kitchen_sink')
tube(white,(0,.02,-.08),(0,.70,-.08),.10,.073)
basin(white,0,0,[(.67,.12,.1),(.75,.24,.18),(.84,.275,.21),(.86,.275,.21),(.86,.24,.18),(.73,.11,.08),(.73,.001,.001)])
tube(metal,(0,.73,0),(0,.735,0),.022)
faucet(0,.84,-.15); save('bath_sink')
tube(white,(0,.02,.06),(0,.28,.06),.14,.16)
basin(white,0,.09,[(.22,.10,.14),(.32,.17,.22),(.43,.20,.245),(.45,.20,.245),(.45,.17,.21),(.30,.10,.12),(.30,.001,.001)])
basin(linen,0,.09,[(.45,.199,.244),(.475,.20,.245),(.475,.161,.203),(.45,.161,.203)])
box(white,(0,.66,-.20),(.4,.42,.18),.035)
box(white,(0,.88,-.20),(.42,.045,.20),.018)
box(metal,(-.14,.79,-.095),(.06,.025,.035))
save('toilet')
basin(white,0,0,[(.04,.70,.29),(.18,.75,.34),(.59,.80,.39),(.62,.80,.39),(.62,.72,.32),(.18,.64,.26),(.17,.001,.001)])
faucet(-.66,.62,-.27); save('bathtub')
box(metal,(0,0,0),(.52,.72,.035),.018)
box(mirror,(0,0,.022),(.48,.68,.012),.006)
save('mirror')
for x in (-.58,.58): box(wood,(x,1,0),(.04,2,.32))
box(wood,(0,1,-.15),(1.18,2,.025))
for y in (.07,.46,.84,1.22,1.60,1.98):
    box(wood,(0,y,0),(1.12,.045,.32))
    if y<1.9:
        for i in range(7): box([cloth,linen,screen,pot][i%4],(-.49+i*.15,y+.12,.015),(.115,.19+.02*(i%3),.21),0)
save('bookshelf')
tube(pot,(0,.02,0),(0,.40,0),.13,.20)
tube(soil,(0,.39,0),(0,.405,0),.18)
for i in range(9):
    a=i*2.4; x=.22*cos(a); z=.22*sin(a); y=.65+(i%4)*.11
    tube(green,(0,.4,0),(x,y,z),.009)
    ell(green,(x,y,z),(.13,.045,.10))
save('plant')
box(dark,(0,.012,0),(1.06,.024,1.06),.008)
box(cloth,(0,.025,0),(1,.012,1),.006)
save('rug')
box(wood,(0,0,0),(1.06,1.06,.045),.018)
box(linen,(0,0,.028),(1,1,.012),.008)
box(cloth,(.13,-.1,.039),(.56,.45,.008),.004)
save('wall_art')
box(white,(0,0,0),(1,.06,.70),.02)
box(linen,(0,-.035,0),(.91,.015,.61),.016)
save('ceiling_light')
verts = []
faces = []
for j in range(5):
    for i in range(33):
        x = i/32-.5
        y = j/4-.5
        z = .05*cos(i*pi/4) * (1+.2*sin(j*pi/4))
        verts.append(xyz((x,y,z)))
for j in range(4):
    for i in range(32):
        a = j*33+i
        faces.append((a,a+1,a+34,a+33))
mesh = bpy.data.meshes.new('Pleated cloth')
mesh.from_pydata(verts,[],faces)
mesh.update()
obj = bpy.data.objects.new('Curtain',mesh)
bpy.context.collection.objects.link(obj)
bpy.context.view_layer.objects.active=obj
obj.select_set(True)
mesh.materials.append(cloth)
for polygon in mesh.polygons: polygon.use_smooth=True
mod = obj.modifiers.new('Fabric thickness','SOLIDIFY')
mod.thickness = .004
bpy.ops.object.modifier_apply(modifier=mod.name)
save('curtain')
for i in range(12): box(linen,(0,(i/11-.5),0),(1,.075,.035),0)
save('blind')
box(cab,(-.5, .5,0),(1,1,.07),.012)
for y,h in ((.27,.32),(.72,.27)):
    for x in (-.27,-.73):
        for z in (-.042,.042): box(cab,(x,y,z),(.36,h,.023),.009)
for z in (-.065,.065):
    box(gold,(-.86,.5,z),(.055,.065,.025))
    ell(gold,(-.86,.5,z*1.65),(.041,.022,.045))
save('door')
tube(pot,(0,0,0),(0,.47,0),.19,.15)
tube(dark,(0,.47,0),(0,.51,0),.12)
tube(pot,(0,.51,0),(0,.55,0),.15)
save('clay_pot')
# Dedicated sink cabinet: leave the worktop open around the inset basin.
box(cab,(0,.38,0),(.60,.76,.62),.018)
box(cab,(0,.43,.318),(.55,.66,.04),.015)
box(metal,(.18,.64,.35),(.12,.025,.035))
for x in (-.28,.28): box(dark,(x,.925,.02),(.08,.055,.68),.007)
for z in (-.25,.28): box(dark,(0,.925,z),(.49,.055,.13),.007)
save('sink_counter')
# A marble-free freestanding grand piano and pool table for the mansion.
for x,z in [(-.70,.70),(.70,.70),(0,-.86)]: tube(black,(x,0,z),(x,.70,z),.07,.10)
box(black,(0,.80,0),(1.55,.26,2.0),.12)
box(black,(0,1.0,-.20),(1.55,.13,1.62),.10)
box(linen,(0,.84,.91),(1.38,.055,.24),.006)
for i in range(36):
    x=-.65+i*.036
    box(white,(x,.872,1.0),(.033,.025,.10),.001)
    if i%7 in (0,1,3,4,5): box(black,(x+.017,.894,.95),(.020,.045,.09),.001)
box(black,(0,1.16,.60),(.73,.25,.06),.015)
save('piano')
legs(.58,1.23,.68)
box(wood,(0,.77,0),(1.7,.24,3),.055)
box(green,(0,.90,0),(1.43,.035,2.74),.012)
for x in (-.79,.79): box(wood,(x,.95,0),(.12,.11,2.96),.025)
for z in (-1.43,1.43): box(wood,(0,.95,z),(1.6,.11,.12),.025)
for x in (-.68,.68):
    for z in (-1.32,0,1.32): tube(black,(x,.90,z),(x,.93,z),.068)
for i in range(6):
    ell([white,gold,pot,black][i%4],((i%3-1)*.09,.96,.2+(i//3)*.09),(.035,.035,.035))
save('pool_table')
# Mansion's custom props.
table(1.4,.7,.76)
box(wood, (.43,.43,0),(.45,.63,.60),.018)
for y in (.25,.46,.58):
    box(dark,(.43,y,.31),(.40,.09,.018))
    box(gold,(.43,y,.33),(.13,.022,.03))
save('desk')
box(black,(0,.55,0),(1.1,1.10,.90),.04)
box(gold,(0,.55,.46),(1.02,1.01,.08),.028)
box(dark,(0,.55,.51),(.86,.84,.04),.025)
tube(metal,(.18,.55,.54),(.18,.55,.59),.12)
for i in range(3):
    a=i*2*pi/3
    tube(metal,(.18,.55,.595),(.18+.14*cos(a),.55+.14*sin(a),.595),.017)
box(black,(-.24,.82,.54),(.20,.17,.06),.01)
for i in range(9):
    box(gold,(-.30+(i%3)*.055,.77+(i//3)*.045,.579),(.032,.025,.012),.003)
save('safe')
box(dark,(0,.27,0),(1,.54,.4),.018)
for x in (-.43,.43): box(wood,(x,.57,.08),(.16,1.14,.44),.018)
box(wood,(0,1.12,.08),(1.05,.11,.47),.018)
box(black,(0,.42,.25),(.70,.66,.035),.025)
for x in (-.18,0,.18): tube(pot,(x,.15,.30),(x+.2,.17,.30),.045)
save('fireplace')
