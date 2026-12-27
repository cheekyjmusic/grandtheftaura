"""Blender MCP export. Geometry is specified in game coordinates, in metres."""
import bpy, random
from pathlib import Path
from math import pi, sin, cos
from mathutils import Vector, Matrix
folder=Path(__file__).resolve().parents[1]/'assets/models/props'
rng=random.Random(962)
verts,faces,colors=[],[],[]
window=bpy.context.window
original=window.scene
stage=bpy.data.scenes.get('Verdant • Architecture and dress') or bpy.data.scenes.new('Verdant • Architecture and dress')
window.scene=stage

def face(points,c,gain=1):
    faces.append(list(range(len(verts),len(verts)+len(points))))
    verts.extend((x,-z,y) for x,y,z in points)
    colors.append(tuple(min(1,(int(c[i:i+2],16)/255)**2.2*gain) for i in (0,2,4))+(1,))

def block(x,y,z,w,h,d,c,angle=0,taper=1):
    rot=Matrix.Rotation(angle,3,'Z')
    p=[Vector((x,y,z))+rot@Vector((i*w*.5*(taper if j>0 else 1),j*h*.5,k*d*.5*(taper if j>0 else 1)))
       for j in (-1,1) for i,k in [(-1,-1),(-1,1),(1,1),(1,-1)]]
    for i in range(4):
        n=(i+1)%4
        face([p[i],p[n],p[n+4],p[i+4]],c,.89)
    face(p[4:],c)
    face(p[3::-1],c,.64)

def rod(a,b,r,s,c,n=7,aspect=1):
    a,b=Vector(a),Vector(b)
    axis=(b-a).normalized()
    u=axis.cross(Vector((0,0,1))).normalized()
    v=axis.cross(u)
    ring=[cos(i*2*pi/n)*u+sin(i*2*pi/n)*v*aspect for i in range(n)]
    for i,q in enumerate(ring):
        p=ring[i-1]
        face([a+p*r,a+q*r,b+q*s,b+p*s],c,rng.uniform(.78,1.06))
    face([b+p*s for p in ring],c)
    face([a+p*r for p in reversed(ring)],c,.7)

def save(name):
    me=bpy.data.meshes.new(name)
    me.from_pydata(verts,[],faces)
    me.update()
    a=me.color_attributes.new(name='Paint',type='FLOAT_COLOR',domain='CORNER')
    for poly,c in zip(me.polygons,colors):
        for k in poly.loop_indices: a.data[k].color=c
    if name in ['maya_temple','maya_stela']:
        uv=me.uv_layers.new()
        for p in me.polygons:
            axis=max(range(3),key=lambda i:abs(p.normal[i]))
            for k in p.loop_indices:
                point=me.vertices[me.loops[k].vertex_index].co
                uv.data[k].uv=[point[i]/4 for i in range(3) if i!=axis]
    obj=stage.objects.get(name)
    if obj:
        obj.data=me
    else:
        obj=bpy.data.objects.new(name,me)
        stage.collection.objects.link(obj)
    bpy.context.view_layer.objects.active=obj
    for other in stage.objects: other.select_set(other==obj)
    bpy.ops.export_scene.gltf(filepath=str(folder/(name+'.glb')),use_active_scene=True,use_selection=True,
        export_vertex_color='ACTIVE',export_materials='NONE',export_animations=False)
    obj.select_set(False)
    print(name,len(me.loop_triangles))
    verts.clear()
    faces.clear()
    colors.clear()

jade,red,cream,gold,ink='199984','b04029','f1d496','e8ae45','202d3a'
def dress():
    rod((0,.02,0),(0,.118,0),.213,.203,red,16,.77)
    for y in [.028,.098]: rod((0,y,0),(0,y+.012,0),.218,.218,gold,16,.77)
    for s in [-1,1]:
        block(0,-.122,s*.164,.223,.416,.022,ink)
        for i in range(3):
            y=-.246+i*.116
            block(0,y,s*.179,.084,.084,.009,red,pi/4)
            block(0,y,s*.186,.052,.052,.009,cream,pi/4)
            block(0,y,s*.192,.027,.027,.008,jade,pi/4)
            for side in [-1,1]:
                block(.094*side,y,s*.18,.017,.116,.009,gold)
        for i in range(10): block(-.096+i*.021,-.344,s*.163,.012,.042,.012,cream)
    for i in range(-8,9):
        x=i*.021
        y=.32+.115*(i/8)**2
        depth=-.157+.088*(i/8)**2
        rod((x,y,depth),(x,y+.032,depth),.018,.016,jade if i%3 else gold)
    block(0,.29,-.162,.081,.081,.023,gold,pi/4)
    block(0,.29,-.179,.056,.056,.023,jade,pi/4)
    save('maya_sash')
    rod((0,.144,0),(0,.219,0),.142,.145,red,18,1.14)
    for y in [.144,.202]: rod((0,y,0),(0,y+.013,0),.148,.148,cream,18,1.14)
    for s in [-1,1]:
        for i in range(3):
            x=s*(.086+i*.022)
            rod((x,.18,.055),(x*1.7,.36-i*.043,.105),.024,.004,[jade,gold,ink][i],5,.45)
        rod((s*.125,.027,0),(s*.125,.079,0),.031,.025,jade)
        rod((s*.125,.011,0),(s*.125,.03,0),.016,.022,gold)
    block(0,.181,-.168,.057,.057,.017,gold,pi/4)
    block(0,.181,-.181,.034,.034,.016,jade,pi/4)
    save('maya_wrap')
    rod((0,-.74,0),(0,1.15,0),.023,.018,'84512d',10)
    for y in [-.74,-.1,1.02]:
        for i in range(9):
            k=y+i*.014
            rod((0,k,0),(0,k+.014,0),.027,.026,cream if i%3 else red)
    for s in [-1,1]:
        rod((0,1.03,0),(s*.064,.847,0),.018,.003,jade,5)
    rod((0,1.14,0),(0,1.24,0),.022,.076,ink,6,.42)
    rod((0,1.24,0),(0,1.49,0),.076,.001,'374454',6,.42)
    save('maya_spear')

def stela():
    limestone='c5b290'
    block(0,.12,0,2.13,.72,1.48,'736751',taper=.88)
    block(0,.55,0,1.96,.19,1.27,limestone)
    block(0,2.17,0,1.52,3.14,.84,'9a8967',taper=.9)
    block(0,3.73,0,1.65,.28,1.08,limestone)
    block(0,4.02,0,1.41,.3,.84,'877859',taper=.68)
    for s in [-1,1]:
        block(0,2.15,.428*s,1.26,2.78,.112,'625540')
        for i in [-1,1]:
            for j in range(3):
                x=.289*i
                y=1.055+j*.493
                block(x,y,s*.5,.526,.448,.096,limestone)
                block(x,y,s*.568,.213,.213,.078,'716448',pi/4)
                block(x,y,s*.619,.123,.123,.045,'a59977',pi/4)
            block(.46*i,2.75,s*.541,.232,.48,.201,limestone)
            block(.2*i,2.995,s*.578,.367,.156,.215,limestone,.19*i)
            block(.19*i,2.804,s*.57,.17,.17,.16,jade,pi/4)
            block(.23*i,2.463,s*.566,.1,.18,.144,cream)
        block(0,2.668,s*.66,.17,.33,.192,limestone)
        block(0,2.299,s*.541,.74,.123,.168,limestone)
        for k in range(-3,4):
            block(k*.168,3.29,s*.543,.141,.224,.137,red if k%2 else limestone)
    save('maya_stela')

def pyramid():
    stone=['a79f82','978f72','8c8b71','bab397','a69e88','797e5e']
    dark='555441'
    for i in range(9):
        y=i*2
        half=24-2*i-(1 if i>=7 else 0)
        block(0,y+.93,0,2*half,2.1,2*half,dark,taper=1-.57/half)
        for course in range(3):
            span=half-.16*course
            count=int(span*.86)
            w=2*span/count
            for k in range(count):
                a=-span+(k+.5)*w
                for s in [-1,1]:
                    for side in [True,False]:
                        if not side and s==1 and abs(a)<3.9: continue
                        b=(span-.19+rng.uniform(-.044,.044))*s
                        block(b if side else a,y+course*.54+.26,a if side else b,
                              .64 if side else w-.025,.522,w-.025 if side else .64,rng.choice(stone))
        block(0,y+1.66,0,half*2-.24,.12,half*2-.24,dark)
        block(0,y+1.86,0,half*2+.10,.28,half*2+.10,rng.choice(stone[:4]))
    for i in range(72):
        h=(i+1)*.25
        z=31-(i+.5)/3
        block(0,h/2,z,8,h,.338,rng.choice(stone[:4]))
        for s in [-1,1]:
            block(4.36*s,h/2+.32,z,.79,h+.64,.338,stone[i//4%3])
    for s in [-1,1]:
        x=s*4.36
        block(x,.77,31.4,1.49,1.55,2.76,stone[1])
        block(x,.52,32.68,1.33,.38,.38,dark)
        block(x,1.32,32.4,1.62,.53,1.39,stone[0])
        for t in [-1,1]:
            block(x+t*.44,.81,32.95,.22,.41,.22,cream,taper=1.6)
            block(x+t*.4,1.39,33.11,.19,.19,.06,jade,pi/4)
    # Open summit sanctuary with recessed portals, stepped key frieze and perforated roof comb.
    block(0,20.1,-4.65,11,4.2,.7,stone[0])
    for s in [-1,1]:
        block(5*s,20.1,-.35,1,4.2,8.6,stone[2])
        for x in [1.94,4.5]:
            block(s*x,20.1,3.68,1.04,4.2,1.16,stone[3])
            for y in [18.27,21.93]: block(s*x,y,3.68,1.33,.54,1.46,red)
    for y,w,h,c in [(22.28,11.9,.57,stone[3]),(22.99,11.4,.88,red),(23.66,12.2,.48,stone[0])]:
        block(0,y,-.35,w,h,9.8,c)
    for i in range(-5,6):
        for s in [-1,1]:
            block(i,23,s*4.97-.35,.58,.58,.19,cream,pi/4)
            block(i,23,s*5.07-.35,.32,.32,.09,jade,pi/4)
    for i in range(3):
        for j in range(i-4,5-i): block(j,24.4+i*1.12,-1,.53,1.05,1.28,stone[1])
        block(0,24.96+i*1.12,-1,9.7-2*i,.23,1.68,stone[0])
    save('maya_temple')

def undergrowth():
    for i in range(14):
        a=i*2.399
        l=rng.uniform(.74,1.65)
        u=Vector((sin(a),0,cos(a)))
        v=Vector((cos(a),0,-sin(a)))
        prev=[Vector((0,-.14,0))]*3
        for j in range(1,5):
            t=j/4
            mid=u*l*t+Vector((0,(1.24*t-.93*t*t)*l*(1+i%3*.48),0))
            edge=v*l*.119*sin(pi*t)
            row=[mid-edge,mid+Vector((0,.049,0)),mid+edge]
            for k in range(2):
                face([prev[k],row[k],row[k+1],prev[k+1]],['417337','65923c','286343'][i%3],.61+.16*j-.23*k)
            prev=row
    for i in [-1,1]:
        rod((0,0,0),(.165*i,.94,0),.018,.012,'436131',4)
        for j in range(6):
            y=.68+j*.061
            rod((.165*i*y,y,0),(.165*i*y+(-1)**j*.12,y+.085,0),.046,.003,'e75424' if j<4 else gold,4)
    save('heliconia')

def lianas():
    # Trailing stems emerge from the trunk, droop and coil back into the canopy.
    for i in range(4):
        a=2.4*i
        radial=Vector((sin(a),0,cos(a)))
        lateral=Vector((cos(a),0,-sin(a)))
        prev=Vector((0,5+i*.62,0))
        for j in range(1,14):
            t=j/13
            y=5+i*.62-(3.7+i*.36)*sin(pi*t)+2*t
            p=radial*((1.24+i*.33)*sin(t*pi)+.05*sin(26*t))+Vector((0,y,0))+lateral*(t-.4)
            rod(prev,p,.026,.028,'53552a',3)
            if j%2==0:
                for s in [-1,1]:
                    u=p+radial*.12+s*lateral*.09
                    tip=p+radial*.16+Vector((0,-.31,0))+lateral*.13*s
                    face([p,u-lateral*.095,tip,u+lateral*.095],['497731','507931','728935'][j%3])
            prev=p
    save('lianas')

try:
    dress()
    pyramid()
    undergrowth()
    lianas()
    stela()
finally:
    window.scene=original
