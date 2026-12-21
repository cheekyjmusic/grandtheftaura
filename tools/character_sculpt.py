"""Blender mesh finishing pass, in Blender coordinates (front is +Y)."""
import numpy as np


def bell(x, width):
    return np.exp(-np.square(x / width))


def face(points, kind):
    child = kind == 'kid'
    scale = 1.2 if child else 1.
    x, depth, height = points.T
    h = (height - .57) / scale
    a = abs(x) / scale
    eye, nose, mouth = (.087, .047, .0215) if child else (.098, .056, .0285)
    center = dict(man=.0345, woman=.033, kid=.0355)[kind]
    u = (a-center) / (.0188 if child else .0173)
    v = h-eye-.001*u
    arch = np.maximum(0, 1-u*u)
    # Convex globe beneath the lids, with a crease above the orbital rim.
    d = .0058 * bell(u,.82) * bell(v,.009)
    d += bell(u,1.05) * (.0025*bell(v-.006*arch,.0023)
                         - .0016*bell(v-.006*arch-.004,.0022)
                         + .0017*bell(v+.005*arch,.0025))
    d += .0023*bell(a-.045,.022)*bell(h-eye+.019,.009)
    # Alar grooves and nostrils, philtrum columns and cupid's bow.
    d -= .004*bell(a-.0095,.0038)*bell(h-nose+.007-.27*(a-.0095),.0026)
    d -= .002*bell(a-.021,.003)*bell(h-nose+.003,.007)
    d += .0016*bell(a-.004,.002)*bell(h-mouth-.014,.006)
    line = h-mouth-.0017*bell(a-.006,.004)+.001*bell(a-.016,.006)
    width = dict(man=.026, woman=.0235, kid=.0215)[kind]
    d += bell(a,width*.82)*(.002*bell(line-.003,.0026)
                            - .0024*bell(line,.0015)+.0015*bell(line+.004,.003))
    depth += d * scale * np.clip((depth/scale-.034)/.026,0,1)
    # Outer helix and recessed concha.
    r = np.hypot((h-.089)/.025,(depth/scale+.016+.22*(h-.089))/.014)
    outside = np.clip((a - dict(man=.081,woman=.078,kid=.083)[kind])/.004,0,1)
    x += np.sign(x)*scale*outside*(.0025*bell(r-.88,.19)-.005*bell(r,.48))


def tailoring(points):
    x, depth, h = points.T
    a = abs(x)
    # Paired ridges and valleys, narrowing towards each tension point.
    def fold(t, w):
        return bell(t,w) - .55*bell(t+w*1.4,w*.86)
    f = .005*fold(h-.21-.86*a,.017)*bell(a-.125,.073)
    f += .004*fold(h-.16-.73*a,.015)*bell(a-.116,.066)
    f += .004*fold(h-.11+.35*x,.021)*bell(x+.025,.13)
    f += .005*fold(h-.064-.22*x,.014)*bell(x-.06,.12)
    f += .004*fold(h-.36+.48*(a-.22),.013)*bell(a-.236,.043)
    f += .005*fold(h+.394+.27*(a-.1),.018)
    f += .004*fold(h+.461-.39*(a-.1),.016)
    f += .004*fold(h+.695+.28*(a-.1),.014)
    depth += f*np.tanh(depth/.048)


def fit_pocket(mesh, points):
    from mathutils.bvhtree import BVHTree
    # Front-panel patches have a constant atlas coordinate. Fit them to
    # the actual folded triangles so they don't cut through the chest.
    uv = np.empty((len(mesh.loops),2),dtype='f')
    mesh.uv_layers.active.data.foreach_get('uv',uv.ravel())
    indices = np.empty(len(mesh.loops),dtype='i')
    mesh.loops.foreach_get('vertex_index',indices)
    x, depth, h = points.T
    panel = np.zeros(len(points),dtype=bool)
    patch_faces = (np.abs(uv[:,0]-.03)<.00001).reshape(-1,3).all(axis=1)
    panel[indices.reshape(-1,3)[patch_faces]] = True
    panel &= (x>.025)&(x<.14)&(h>.289)&(h<.396)&(depth>.04)
    if not panel.any():
        return
    tris = indices.reshape(-1,3)
    surface = tris[~panel[tris].any(axis=1)]
    tree = BVHTree.FromPolygons(points.tolist(),surface.tolist(),all_triangles=True)
    # Separate the pocket, binding, tag and stitches by connected component.
    neighbors = {i:set() for i in np.flatnonzero(panel)}
    for tri in tris[panel[tris].all(axis=1)]:
        for i in tri:
            neighbors[i].update(tri)
    while neighbors:
        pending = {next(iter(neighbors))}
        island = set()
        while pending:
            i = pending.pop()
            island.add(i)
            pending.update(neighbors.pop(i)-island)
        base = min(h[i] for i in island)
        lift = .0018 if base<.31 else .004 if base<.38 else .0045 if base>.386 else .0033
        for i in island:
            hit = tree.ray_cast((x[i],.4,h[i]),(0,-1,0))[0]
            if hit is not None:
                depth[i] = hit.y + lift


def sculpt(mesh, skin, kind):
    points = np.empty((len(mesh.vertices),3),dtype='f')
    mesh.vertices.foreach_get('co',points.ravel())
    if skin:
        face(points,kind)
    else:
        tailoring(points)
        if mesh.name.startswith(('Outfit','clothes_tshirt_', 'clothes_longsleeve_')):
            fit_pocket(mesh,points)
    assert np.isfinite(points).all()
    mesh.vertices.foreach_set('co',points.ravel())
    mesh.update()
    return points
