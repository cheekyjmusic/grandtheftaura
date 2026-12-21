import bpy, math
from mathutils import Vector
from pathlib import Path

OUT = Path(__file__).resolve().parent.parent / 'assets/models/items'
OUT.mkdir(parents=True, exist_ok=True)
def xyz(p): return (p[0], -p[2], p[1])
def mat(name, color, metal=0, rough=.55):
    m = bpy.data.materials.new(name); m.diffuse_color = (*color, 1)
    m.use_nodes = True
    p = m.node_tree.nodes.get('Principled BSDF')
    p.inputs['Base Color'].default_value = (*color,1)
    p.inputs['Metallic'].default_value = metal
    p.inputs['Roughness'].default_value = rough
    return m
steel=mat('Brushed steel',(.36,.41,.44),.83,.3)
dark=mat('Gunmetal',(.055,.065,.075),.7,.4)
rubber=mat('Textured grip',(.035,.028,.025),0,.88)
wood=mat('Warm ash',(.47,.22,.08),0,.47)
silver=mat('Polished edge',(.75,.8,.83),.88,.19)
red=mat('Red enamel',(.64,.035,.025),.2,.35)
white=mat('Ivory',(.85,.85,.78))
blue=mat('Blue lacquer',(.025,.31,.68),.35,.32)
green=mat('Leaf green',(.08,.36,.045))
gold=mat('Amber',(.85,.42,.035),.1)
brown=mat('Brown',(.23,.08,.025))
cream=mat('Cream',(.9,.71,.35))
cyan=mat('Turquoise',(.035,.74,.68),.2)
def finish(o,m,bevel=0,smooth=False):
    o.data.materials.append(m)
    if bevel:
        mod=o.modifiers.new('Rounded edges','BEVEL'); mod.width=bevel; mod.segments=3
        o.modifiers.new('Weighted normals','WEIGHTED_NORMAL')
    if smooth:
        for p in o.data.polygons: p.use_smooth=True
    return o
def box(p,size,m,bevel=.008):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz(p))
    o=bpy.context.object; o.dimensions=xyz((size[0],size[1],-size[2]))
    bpy.ops.object.transform_apply(location=False,rotation=False,scale=True)
    return finish(o,m,bevel)
def tube(a,b,r1,r2,m,n=32):
    a,b=Vector(xyz(a)),Vector(xyz(b)); d=b-a
    bpy.ops.mesh.primitive_cone_add(vertices=n,radius1=r1,radius2=r2,depth=d.length,location=(a+b)/2)
    o=bpy.context.object; o.rotation_euler=d.to_track_quat('Z','Y').to_euler()
    return finish(o,m,0,True)
def ell(p,size,m):
    bpy.ops.mesh.primitive_uv_sphere_add(segments=24,ring_count=12,location=xyz(p))
    o=bpy.context.object; o.scale=(size[0],size[2],size[1]); return finish(o,m,0,True)
def blade():
    # Cross sections of the tapered steel, with a thin cutting bevel.
    stations=[(.10,.065),(.28,.082),(.61,.099),(.85,.078),(.98,.006)]
    verts=[]
    for y,w in stations:
        verts.extend([xyz((-.012,y,.025)),xyz((.012,y,.025)),xyz((.010,y,-w+.025)),xyz((0,y,-w-.003)),xyz((-.010,y,-w+.025))])
    faces=[tuple(range(4,-1,-1))]
    for i in range(len(stations)-1):
        for j in range(5): faces.append((i*5+j,i*5+(j+1)%5,(i+1)*5+(j+1)%5,(i+1)*5+j))
    faces.append(tuple(range(20,25)))
    mesh=bpy.data.meshes.new('Tapered blade'); mesh.from_pydata(verts,[],faces); mesh.update()
    o=bpy.data.objects.new('Forged blade',mesh); bpy.context.collection.objects.link(o)
    mesh.materials.append(steel); mesh.materials.append(silver)
    for p in mesh.polygons:
        if p.index>0 and (p.index-1)%5 in (2,3): p.material_index=1
def grip():
    tube((0,-.12,0),(0,.17,0),.026,.031,rubber)
    for y in range(-10,15,3): tube((0,y/100,0),(0,y/100+.009,0),.032,.032,dark)
def make(id):
    if id=='bat':
        grip()
        for a,b,r,s in [(.16,.30,.026,.032),(.30,.49,.032,.046),(.49,.73,.046,.052),(.73,.77,.052,.043)]: tube((0,a,0),(0,b,0),r,s,wood)
        tube((0,-.14,0),(0,-.11,0),.043,.043,wood)
    elif id=='crowbar':
        tube((0,-.04,0),(0,.57,0),.027,.027,red,6)
        pts=[(0,.57,0),(0,.64,-.022),(0,.66,-.085),(0,.62,-.14)]
        for a,b in zip(pts,pts[1:]): tube(a,b,.027,.024,steel,12); ell(b,(.025,.025,.025),steel)
        box((0,.60,-.16),(.054,.025,.07),silver,.004)
    elif id=='pipe':
        tube((0,-.04,0),(0,.66,0),.033,.033,steel)
        for y in (.56,.59,.62): tube((0,y,0),(0,y+.025,0),.047,.047,dark)
        tube((0,-.065,0),(0,-.04,0),.04,.04,dark)
    elif id=='machete':
        blade(); grip(); box((0,.10,0),(.063,.024,.115),dark)
        for y in (-.08,.01,.07): tube((-.03,y,0),(.03,y,0),.009,.009,silver)
    elif id=='switchback':
        grip(); tube((0,.17,0),(0,.68,0),.048,.031,wood)
        box((.025,.17,0),(.19,.045,.068),dark)
        for y in (.22,.57,.64): tube((0,y,0),(0,y+.025,0),.05,.05,cyan)
        tube((0,.68,0),(0,.75,0),.05,.05,dark)
    elif id=='relay':
        box((0,.17,-.10),(.14,.15,.36),dark); box((0,.20,-.02),(.16,.09,.21),wood)
        tube((0,.0,0),(0,.15,0),.034,.034,rubber)
        for z in (-.29,-.36,-.43): tube((0,.17,z),(0,.17,z-.025),.115,.115,cyan if z==-.36 else wood)
        tube((0,.17,-.15),(0,.17,-.47),.07,.07,dark)
    elif id in ('ak47','pistol','smg','shotgun','hotdog_shooter'):
        if id=='hotdog_shooter':
            for x in (-.045,.045): ell((x,.02,-.17),(.075,.09,.25),wood)
            tube((0,.055,.04),(0,.055,-.49),.062,.052,red)
            tube((0,.055,-.45),(0,.055,-.50),.065,.065,silver)
            box((0,.115,-.2),(.025,.015,.45),gold)
            tube((0,.145,-.03),(0,.145,-.25),.024,.024,dark)
            ell((0,.055,-.50),(.048,.048,.048),red)
            return
        long=id in ('ak47','shotgun'); smg=id=='smg'
        box((0,.05,-.04),(.085 if id=='ak47' else .12,.10,.30 if not smg else .40),dark)
        box((0,.105,-.035),(.073 if id=='ak47' else .10,.035,.28),steel)
        muzzle={'ak47':-.65,'shotgun':-.88,'smg':-.62,'pistol':-.47}[id]
        tube((0,.08,-.14),(0,.08,muzzle),.021,.018,steel)
        tube((0,.08,muzzle+.04),(0,.08,muzzle),.027,.027,dark)
        box((0,-.075,.055),(.063,.15,.078),wood if id=='ak47' else rubber)
        box((0,-.046,-.045),(.064,.025,.12),dark)
        if long:
            box((0,.025,.28),(.076,.13,.37),wood if id=='ak47' else rubber)
            box((0,.025,.46),(.082,.14,.035),dark)
            box((0,.04,-.29),(.072,.075,.19),wood if id=='ak47' else rubber)
        if id in ('ak47','smg'):
            for j in range(4): box((0,-.04-j*.058,-.07-j*(.024 if id=='ak47' else .005)),(.059,.065,.09),dark)
        if id=='shotgun':
            tube((0,-.005,-.16),(0,-.005,-.65),.032,.032,dark)
            for j in range(7): box((0,.015,-.23-j*.035),(.107,.10,.023),rubber)
        for z in (-.12,.07): box((0,.13,z),(.025,.023,.022),dark,.003)
        for j in range(5): box((.061 if id!='ak47' else .044,.06,.045-j*.014),(.006,.066,.006),silver,.001)
    elif id=='surfboard':
        ell((0,0,0),(.365,.066,1.32),cyan)
        ell((0,.013,0),(.29,.056,1.27),white)
        ell((0,.028,0),(.045,.047,1.25),red)
        box((0,-.08,.84),(.038,.16,.19),dark,.018)
    elif id=='medkit':
        box((0,0,0),(.18,.14,.09),white,.014)
        for s in ((.08,.026,.012),(.026,.08,.012)): box((0,0,.05),s,red,.002)
        box((0,.082,0),(.08,.024,.025),dark)
    elif id=='soda':
        tube((0,-.07,0),(0,.07,0),.042,.042,blue)
        for y in (-.068,.066): tube((0,y,0),(0,y+.009,0),.044,.044,silver)
        box((0,.078,0),(.022,.006,.032),dark,.003)
        box((0,0,.04),(.045,.055,.005),white,.003)
    elif id=='burger':
        ell((0,.027,0),(.075,.038,.075),gold)
        tube((0,-.027,0),(0,-.007,0),.07,.074,gold)
        tube((0,-.007,0),(0,.01,0),.076,.076,brown)
        tube((0,.01,0),(0,.018,0),.078,.077,green)
        for j in range(12):
            a=j*2.4; r=.052*(j%4)/4; ell((r*math.cos(a),.062-r*r*5,r*math.sin(a)),(.004,.0015,.002),cream)
    elif id=='apple':
        ell((0,0,0),(.06,.063,.06),red)
        tube((0,.055,0),(.011,.086,0),.004,.003,brown)
        ell((.024,.072,0),(.023,.004,.01),green)
    elif id=='cereal':
        box((0,0,0),(.13,.19,.055),gold,.003)
        box((0,.05,.029),(.11,.035,.002),blue,.001)
        ell((0,-.025,.03),(.049,.032,.004),cream)
        for j in range(8): ell((.032*math.sin(j*2.1),-.018+.014*math.cos(j*2.1),.035),(.009,.006,.003),brown)
    elif id=='flashlight':
        tube((0,0,.10),(0,0,-.10),.028,.028,dark)
        for z in range(-6,8,2): tube((0,0,z/100),(0,0,z/100+.007),.031,.031,rubber)
        tube((0,0,-.09),(0,0,-.14),.033,.042,steel)
        tube((0,0,-.14),(0,0,-.145),.035,.035,cream)
    elif id=='cash':
        for j in range(7): box((0,-.025+j*.007,0),(.16,.006,.075),green if j%2 else white,.001)
        box((0,0,0),(.03,.054,.080),cream,.002)
    elif id=='gas_can':
        box((0,0,0),(.16,.19,.10),red,.018)
        for x in (-.057,.057): box((x,.109,0),(.024,.047,.028),red)
        box((0,.129,0),(.13,.024,.028),red)
        tube((.055,.09,0),(.055,.13,0),.022,.022,dark)
        for z in (-.051,.051): box((0,0,z),(.10,.105,.008),red,.008)
    elif id.endswith('_meat'):
        ell((0,0,0),(.082,.035,.054),red if id.startswith('deer') else brown)
        ell((.03,.019,.01),(.034,.018,.024),cream)
    elif id.endswith('_hide'):
        for j in range(3): box((0,j*.016-.021,0),(.14-j*.016,.017,.105),brown if j%2 else wood,.01)

ids='bat crowbar pipe machete ak47 switchback relay pistol smg shotgun hotdog_shooter surfboard medkit soda burger apple cereal flashlight gas_can cash bear_meat bear_hide deer_meat deer_hide'.split()
for id in ids:
    bpy.ops.object.select_all(action='SELECT'); bpy.ops.object.delete(use_global=False)
    make(id)
    bpy.ops.export_scene.gltf(filepath=str(OUT/f'{id}.glb'),export_format='GLB',export_apply=True)
