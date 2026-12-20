"""Build Eastgate GLBs and the editable Blender asset library."""
import bpy
import math
import random
from pathlib import Path
from mathutils import Vector
import numpy as np

root = Path(__file__).resolve().parents[1]
out = root / "assets/models/props"
textures = root / "assets/textures"
random.seed(22)
bpy.ops.object.select_all(action="SELECT")
bpy.ops.object.delete(use_global=False)

# Derive grayscale height directly from the supplied cardboard image.
source = bpy.data.images.load(str(textures / "cardboard.png"), check_existing=True)
w, h = source.size
pixels = np.empty(w*h*4, dtype=np.float32)
source.pixels.foreach_get(pixels)
pixels = pixels.reshape(-1, 4)
height = np.clip(pixels[:, :3] @ np.array([.2126, .7152, .0722], dtype=np.float32), 0, 1)
pixels[:, :3] = height[:, None]
pixels[:, 3] = 1
bump = bpy.data.images.new("Cardboard brightness", width=w, height=h, alpha=False)
bump.colorspace_settings.name = "Non-Color"
bump.pixels.foreach_set(pixels.ravel())
bump.filepath_raw = str(textures / "cardboard_bump.png")
bump.file_format = "PNG"
bump.save()

cardmat = bpy.data.materials.new("Corrugated cardboard")
cardmat.use_nodes = True
nodes = cardmat.node_tree.nodes
links = cardmat.node_tree.links
shader = nodes.get("Principled BSDF")
shader.inputs["Roughness"].default_value = .95
base = nodes.new("ShaderNodeTexImage"); base.image = source
height_node = nodes.new("ShaderNodeTexImage"); height_node.image = bump
relief = nodes.new("ShaderNodeBump"); relief.inputs["Strength"].default_value=.65; relief.inputs["Distance"].default_value=.025
paint = nodes.new("ShaderNodeVertexColor"); paint.layer_name = "Paint"
mix = nodes.new("ShaderNodeMixRGB"); mix.blend_type="MULTIPLY"; mix.inputs[0].default_value=1
links.new(base.outputs["Color"], mix.inputs[1]); links.new(paint.outputs["Color"], mix.inputs[2]); links.new(mix.outputs["Color"], shader.inputs["Base Color"])
links.new(height_node.outputs["Color"], relief.inputs["Height"]); links.new(relief.outputs["Normal"], shader.inputs["Normal"])
paintmat = bpy.data.materials.new("Painted surfaces")
paintmat.use_nodes = True
pn = paintmat.node_tree.nodes.new("ShaderNodeVertexColor"); pn.layer_name="Paint"
paintmat.node_tree.links.new(pn.outputs["Color"], paintmat.node_tree.nodes.get("Principled BSDF").inputs["Base Color"])

# Work in the game's coordinate convention (x, height, z).
def xyz(p): return (p[0], -p[2], p[1])

def finish(obj, color, bevel=0, cardboard=False):
    if bevel:
        mod = obj.modifiers.new("Soft worn edges", "BEVEL"); mod.width=bevel; mod.segments=2
        bpy.context.view_layer.objects.active=obj
        bpy.ops.object.modifier_apply(modifier=mod.name)
        normal=obj.modifiers.new("Weighted normals", "WEIGHTED_NORMAL")
        bpy.ops.object.modifier_apply(modifier=normal.name)
    uv = obj.data.uv_layers.active or obj.data.uv_layers.new(name="UVMap")
    for poly in obj.data.polygons:
        axis = max(range(3), key=lambda i: abs(poly.normal[i]))
        axes = [i for i in range(3) if i != axis]
        for li in poly.loop_indices:
            v = obj.data.vertices[obj.data.loops[li].vertex_index].co
            uv.data[li].uv = (v[axes[0]]/.72, v[axes[1]]/.72)
    attr=obj.data.color_attributes.new(name="Paint", type="BYTE_COLOR", domain="CORNER")
    rgba=[v/255 for v in bytes.fromhex(color)]+[1]
    for pt in attr.data: pt.color_srgb=rgba
    obj.data.materials.append(cardmat if cardboard else paintmat)
    return obj

def box(color, p, size, bevel=.006, angle=0, cardboard=False):
    bpy.ops.mesh.primitive_cube_add(size=1, location=xyz(p), rotation=(0,0,-angle))
    obj=bpy.context.object; obj.scale=(size[0],size[2],size[1]); bpy.ops.object.transform_apply(location=False, rotation=False, scale=True)
    return finish(obj,color,bevel,cardboard)

def mesh(name, vertices, faces, color, cardboard=False):
    data=bpy.data.meshes.new(name); data.from_pydata([xyz(v) for v in vertices],[],faces); data.update()
    obj=bpy.data.objects.new(name,data); bpy.context.collection.objects.link(obj); bpy.context.view_layer.objects.active=obj; obj.select_set(True)
    return finish(obj,color,cardboard=cardboard)

def rod(color, a, b, radius=.019, sides=10):
    start,end=Vector(xyz(a)),Vector(xyz(b)); delta=end-start
    bpy.ops.mesh.primitive_cylinder_add(vertices=sides,radius=radius,depth=delta.length,location=(start+end)*.5)
    obj=bpy.context.object; obj.rotation_euler=delta.to_track_quat("Z","Y").to_euler()
    return finish(obj,color)

def cone(color,p,bottom,top,h,vertices=24):
    bpy.ops.mesh.primitive_cone_add(vertices=vertices,radius1=bottom,radius2=top,depth=h,location=xyz(p))
    obj=bpy.context.object; finish(obj,color,.005)
    for poly in obj.data.polygons: poly.use_smooth = len(poly.vertices)==4
    return obj

library=[]
def save(name, display):
    bpy.ops.object.select_all(action="DESELECT")
    # Previously exported assets are moved to their own collections.
    objects=[obj for obj in bpy.context.scene.objects if obj not in library]
    for obj in objects: obj.select_set(True)
    bpy.context.view_layer.objects.active=objects[0]
    bpy.ops.object.join()
    obj=bpy.context.object; obj.name=name
    bpy.ops.object.transform_apply(location=True,rotation=True,scale=True)
    bpy.ops.export_scene.gltf(filepath=str(out/(name+".glb")),use_selection=True,export_materials="NONE",export_vertex_color="ACTIVE",export_all_vertex_colors=True,export_active_vertex_color_when_no_material=True)
    collection=bpy.data.collections.new(name); bpy.context.scene.collection.children.link(collection)
    for previous in list(obj.users_collection): previous.objects.unlink(obj)
    collection.objects.link(obj)
    obj.location=xyz(display); library.append(obj)
    bpy.ops.object.select_all(action="DESELECT")

# Shelter: layered panels, actual square openings, door gap, tape and folded roof seams.
C="ffffff"; D="b8a58d"; T="d4bc91"
def card(p,size,color=C,b=.006,angle=0): return box(color,p,size,b,angle,True)
card((0,.04,0),(4.6,.08,3.6),D)
for z in [-1.8,1.8]:
    card((0,.42,z),(4.6,.84,.055)); card((0,1.89,z),(4.6,.62,.055))
    for x in [-1.8,0,1.8]: card((x,1.21,z),(1.1 if x==0 else 1,.74,.055))
    for x in [-2.27,2.27]: card((x,1.1,z),(0.045,2.18,.075),T)
    card((0,.8,z+math.copysign(.032,z)),(4.55,.045,.008),T)
    for x in [-.925,.925]:
        for dx in [-.37,.37]: card((x+dx,1.21,z),(.03,.74,.068),D,.002)
        for y in [.84,1.58]: card((x,y,z),(.74,.025,.068),D,.002)
card((-2.3,1.1,0),(.055,2.2,3.6))
for z in [-1.25,1.25]: card((2.3,1.1,z),(.055,2.2,1.1))
card((2.3,2.08,0),(.055,.24,1.4))
for z in [-.715,.715]: card((2.31,.99,z),(.075,1.97,.035),D)
for z in [-.925,.925]: card((0,2.23,z),(4.7,.06,1.85))
card((0,2.27,0),(4.65,.015,.10),T)
for x in [-1.5,1.5]: card((x,2.273,0),(.085,.015,3.68),T)
for z in [-1.78,1.78]: card((0,2.17,z),(4.65,.07,.06),D)
save("cardboard_house",(0,0,0))

# Twin flattened boxes, creased edge, layered mattress and folded cardboard pillow.
card((-1.15,.21,0),(1,.26,2.12),D,.018)
for z in [-.52,.52]: card((-1.15,.35,z),(1.06,.045,1.08),C,.008)
card((-1.15,.39,0),(1.04,.025,.075),T)
for z in [-.8,.2,.8]: card((-1.15,.2,z),(1.025,.028,.07),T)
card((-1.15,.43,-.79),(.78,.12,.45),"cbbb9f",.025)
for x in [-1.62,-.68]: card((x,.28,0),(.025,.045,2.01),D,.003)
save("cardboard_bed",(6,0,0))

# Newspaper fire: warped, individually folded newsprint pages, charred edges,
# printed headlines/columns and red glowing coals amongst the ashes.
for k in range(12):
    a=random.uniform(0,math.tau); cx=random.uniform(-.37,.37); cz=random.uniform(-.28,.28); cy=.037+k*.012
    W=random.uniform(.24,.47); Dp=random.uniform(.24,.42)
    def page(u,v,extra=0):
        px=(u-.5)*W; pz=(v-.5)*Dp
        return (cx+px*math.cos(a)+pz*math.sin(a),cy+.065*math.sin(u*math.pi)*math.sin(v*math.pi)+.019*math.sin(u*9+v*3+k)+extra,cz-px*math.sin(a)+pz*math.cos(a))
    verts=[page(j/6,i/6) for i in range(7) for j in range(7)]
    faces=[(i*7+j,i*7+j+1,(i+1)*7+j+1,(i+1)*7+j) for i in range(6) for j in range(6)]
    obj=mesh("Folded newsprint",verts,faces,random.choice(["c8c1a6","b8b3a0","998a76","91836b","53433a"]))
    attr=obj.data.color_attributes["Paint"]
    for poly in obj.data.polygons:
        if random.random()<.18:
            for li in poly.loop_indices: attr.data[li].color_srgb=(.17,.12,.09,1)
    for u in [.11,.4,.68]:
        for j in range(7):
            v=.19+j*.075
            if random.random()<.85:
                mesh("Print",[page(u,v,.002),page(u+.2,v,.002),page(u+.2,v+.014,.002),page(u,v+.014,.002)],[(0,1,2,3)],"484541")
    if k%3==0:
        mesh("Headline",[page(.09,.07,.003),page(.89,.07,.003),page(.89,.115,.003),page(.09,.115,.003)],[(0,1,2,3)],"383633")
for i in range(22):
    x=random.uniform(-.46,.46); z=random.uniform(-.36,.36)
    box(random.choice(["2f2927","4b3830","ad4929","eb6728"]),(x,.035,z),(random.uniform(.04,.13),.034,random.uniform(.04,.12)),.014,random.uniform(0,math.tau))
save("newspaper_fire",(8,0,0))

# Sagging fabric A-frame tent, open flap, stitched ridges, stakes and guy ropes.
for side in [-1,1]:
    verts=[]
    for j in range(9):
        along=-1.2+j*.3
        for i in range(7):
            u=i/6; verts.append((-.7+side*(1.05*u+.025*math.sin(j*1.7)*u),1.4*(1-u)+.035*math.sin(j*math.pi/8)*math.sin(u*math.pi),-.5+along))
    faces=[(j*7+i,j*7+i+1,(j+1)*7+i+1,(j+1)*7+i) for j in range(8) for i in range(6)]
    obj=mesh("Tarp",verts,faces,"53634d" if side<0 else "63715c")
    mod=obj.modifiers.new("Fabric thickness","SOLIDIFY");mod.thickness=.012;bpy.context.view_layer.objects.active=obj;bpy.ops.object.modifier_apply(modifier=mod.name)
    rod("a3a18d",(-.7,1.39,-1.72),(-.7+side*1.05,.025,-1.72),.017)
    rod("a3a18d",(-.7,1.39,.72),(-.7+side*1.05,.025,.72),.017)
    mesh("Front flap",[(-.7,1.38,.73),(-.7+side*1.05,.025,.73),(-.7+side*.45,.025,.73)],[(0,1,2)],"3d493a")
    rod("6e6d5d",(-.7,1.4,.68),(-.7+side*1.42,.03,1.1),.008)
    rod("686b60",(-.7+side*1.42,0,1.1),(-.7+side*1.42,.15,1.1),.022)
mesh("Rear cloth",[(-1.75,.025,-1.7),(.35,.025,-1.7),(-.7,1.4,-1.7)],[(0,1,2)],"3b463c")
box("343b37",(-.7,.025,-.5),(2.12,.036,2.42),.014)
rod("aaa998",(-.7,1.4,-1.72),(-.7,1.4,.72),.019)
save("homeless_tent",(0,0,5))

# Sleeping bag and a wire shopping cart filled with belongings.
box("70634b",(-2.1,.07,-.3),(.76,.12,1.52),.055)
box("928567",(-2.1,.15,-.83),(.72,.16,.4),.075)
for k in range(6): box("615642",(-2.1,.138,-.5+k*.18),(.69,.015,.022),.005)
save("sleeping_bag",(5,0,5))
for x in [.92,1.48]:
    for z in [-1.5,-.7]:
        rod("777b79",(x,.12,z),(x,.62,z),.023)
        rod("292c2c",(x-.032,.082,z),(x+.032,.082,z),.075,18)
        rod("a3a4a1",(x-.038,.082,z),(x+.038,.082,z),.025,12)
for y in [.53,.94]:
    for x in [.92,1.48]: rod("969b9a",(x,y,-1.52),(x,y,-.66),.018)
    for z in [-1.52,-.66]: rod("969b9a",(.92,y,z),(1.48,y,z),.018)
for x in [.92,1.48]:
    for z in np.linspace(-1.5,-.67,10): rod("858b87",(x,.54,float(z)),(x,.94,float(z)),.009,6)
for z in [-1.52,-.66]:
    for x in np.linspace(.94,1.46,8): rod("858b87",(float(x),.54,z),(float(x),.94,z),.009,6)
for x in [.92,1.48]: rod("969b9a",(x,.94,-1.52),(x,1.04,-1.62),.022)
rod("343b40",(.87,1.04,-1.62),(1.53,1.04,-1.62),.027)
box("3e454d",(1.2,.69,-1.1),(.48,.31,.66),.06)
save("shopping_cart",(7,0,5))

# Barrel, staves, ribs and an open dark interior.
for j in range(24):
    a=j*math.tau/24
    box("714735" if j%3 else "89604b",(1.6+.29*math.cos(a),.45,1.2+.29*math.sin(a)),(.04,.85,.078),.004,-a)
for y in [.08,.47,.87]:
    for j in range(24):
        a=j*math.tau/24; b=(j+1)*math.tau/24
        rod("43403c",(1.6+.31*math.cos(a),y,1.2+.31*math.sin(a)),(1.6+.31*math.cos(b),y,1.2+.31*math.sin(b)),.019)
cone("311e19",(1.6,.76,1.2),.27,.27,.035)
for j in range(12): box("bc4922",(1.6+random.uniform(-.17,.17),.79,1.2+random.uniform(-.17,.17)),(.07,.03,.055),.009)
save("fire_barrel",(9,0,5))

# Rubber traffic cone with thick square base and reflective bands.
box("353738",(0,.04,0),(.48,.08,.48),.032)
cone("d96727",(0,.34,0),.195,.065,.60)
cone("e0ddd0",(0,.32,0),.141,.118,.11)
cone("dfdcd1",(0,.48,0),.105,.089,.085)
cone("a94820",(0,.646,0),.07,.068,.028)
save("traffic_cone",(4,0,-4))

# Folding road barrier with worn striped reflective face and amber beacon.
for x in [-1.4,1.4]:
    for z in [-.29,.29]: rod("53565a",(x,.045,z),(x,.86,0),.035)
    box("444748",(x,.035,0),(.23,.07,.68),.035)
    box("77776f",(x,.58,0),(.10,.55,.11),.015)
box("bcbaa9",(0,.8,0),(3.02,.25,.065),.015)
for i in range(6):
    x=-1.5+i*.5
    for z in [-.034,.034]:
        mesh("Reflective stripe",[(x,.675,z),(x+.3,.675,z),(x+.5,.925,z),(x+.2,.925,z)],[(0,1,2,3)],"e3672a")
for x in [-1.4,1.4]:
    for z in [-.041,.041]: cone("474749",(x,.8,z),.028,.028,.025,8)
box("414343",(-1.4,.945,0),(.17,.06,.17),.012)
cone("eaa640",(-1.4,1.035,0),.08,.07,.13,16)
save("road_barrier",(0,0,-4))

# Slatted loading pallets and wooden crates, with handles and corner blocks.
def crate(cx,cy,cz,w,h,d):
    box("9a805a",(cx,cy,cz),(w,h,d),.013)
    for sx in [-1,1]:
        x=cx+sx*w/2
        for z in [cz-d*.4,cz+d*.4]: box("b49b72",(x,cy,z),(.028,h,.10),.006)
        for j in range(4): box("6c593d",(x+sx*.015,cy-h*.35+j*h*.23,cz),(.015,.012,d*.91),.002)
    for sz in [-1,1]:
        z=cz+sz*d/2
        for x in [cx-w*.4,cx+w*.4]: box("b49b72",(x,cy,z),(.10,h,.028),.006)
        for j in range(4): box("6c593d",(cx,cy-h*.35+j*h*.23,z+sz*.015),(w*.91,.012,.015),.002)
        box("4e4436",(cx,cy+h*.22,z+sz*.019),(w*.28,.06,.015),.014)
for j in range(5): box("8d7654",(-.6+j*.30,.12,0),(.25,.07,1.2),.008)
for z in [-.45,0,.45]: box("655641",(0,.05,z),(1.45,.10,.12),.008)
crate(-.35,.65,0,.8,.9,.9); crate(.5,.45,.1,.7,.7,.7)
save("crate_stack",(7,0,-4))
crate(-.2,1.4,0,.7,.6,.7)
save("crate_top",(9,0,-4))

# A weathered newspaper vending box, including a display page and handle.
box("9e463b",(0,.55,0),(.50,1,.42),.035)
box("4d4d46",(0,.035,0),(.54,.07,.46),.014)
box("3f4140",(0,.80,.22),(.40,.35,.02),.013)
box("bab7a5",(0,.80,.236),(.33,.29,.012),.004)
box("494744",(0,.90,.245),(.29,.028,.005),.002)
for i in range(5): box("75726b",(0,.85-i*.03,.246),(.26,.009,.003),.001)
box("43413c",(0,.45,.22),(.30,.20,.024),.02)
rod("aaa99e",(-.12,.50,.25),(.12,.50,.25),.016)
save("newspaper_box",(11,0,-4))

# Low industrial concrete wall with chipped edges and a painted, layered tag.
box("92908a",(0,1.3,0),(5,2.6,.30),.045)
box("aaa8a0",(0,2.59,0),(5.05,.085,.35),.018)
for x in [-2.18,-.73,.73,2.18]: box("73736f",(x,.13,0),(.18,.24,.37),.014)
for x in [-1.6,1.15]: box("797772",(x,1.28,.152),(.012,2.43,.005),.001)
# Hand-painted elongated lettering, with a shadow, outline, and highlight.
def stroke(points, width, color, z):
    for a,b in zip(points,points[1:]):
        dx,dy=b[0]-a[0],b[1]-a[1]; n=math.hypot(dx,dy)
        if n==0: continue
        nx,ny=-dy/n*width*.5,dx/n*width*.5
        mesh("Paint stroke",[(a[0]+nx,a[1]+ny,z),(b[0]+nx,b[1]+ny,z),(b[0]-nx,b[1]-ny,z),(a[0]-nx,a[1]-ny,z)],[(0,1,2,3)],color)
letters=[([(-2.03,1.92),(-2.18,.75),(-1.34,.8)],"5b9eaa"),([(-2.0,1.86),(-1.29,1.96)],"5b9eaa"),([(-2.07,1.36),(-1.5,1.43)],"5b9eaa"),([(-1.0,.76),(-.7,1.98),(.02,.88),(.36,1.96)],"d3a058"),([(.55,1.88),(1.42,1.93),(1.55,1.57),(1.11,1.31),(.65,1.31),(.60,.80),(1.57,.84)],"b76f8f"),([(1.72,1.88),(2.26,1.98)],"7eb0a0"),([(1.99,1.98),(1.87,.81)],"7eb0a0")]
for points,color in letters:
    stroke([(x+.035,y-.055) for x,y in points],.29,"423e42",.158)
    stroke(points,.23,"292d35",.163)
    stroke(points,.165,color,.168)
    stroke([(x-.02,y+.02) for x,y in points],.035,"dfd4b5",.172)
for i in range(12):
    x=random.uniform(-2.25,2.25); y=random.uniform(.17,.57)
    stroke([(x,y),(x+.06,y-.055),(x+.04,y-.105)],.015,"615e59",.155)
save("graffiti_wall",(0,0,9))

# Loose cardboard sheets and small campsite belongings, kept in their own
# meshes so the paper receives the same texture and relief as the shelter.
card((.9,.035,.6),(1.4,.045,1.0),"d4c1a0",.012,-.11)
card((1.1,.076,.4),(1.2,.036,.9),"bfa98c",.009,.12)
card((.98,.099,.35),(.055,.006,.85),T,.001,.12)
save("discarded_cardboard",(11,0,5))
crate(-.2,.2,1.1,.4,.4,.4)
for x,z,color in [(.4,1.4,"476b4d"),(.55,1.5,"825c3c")]:
    cone(color,(x,.09,z),.043,.038,.18,14)
    cone(color,(x,.194,z),.038,.015,.055,14)
    cone("bab1a1",(x,.237,z),.016,.016,.025,12)
    cone("b6b1a0",(x,.11,z),.044,.044,.055,14)
save("camp_supplies",(13,0,5))

# Visual inspection layout, editable source with packed images.
source.pack(); bump.pack()
bpy.context.preferences.filepaths.save_version = 0
bpy.ops.wm.save_as_mainfile(filepath=str(out/"eastgate-props.blend"))
print("EASTGATE ASSETS COMPLETE")
