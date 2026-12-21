"""After node tools/build-character-library.mjs run blender -b -P tools/finish-characters.py."""
import bpy
import json
import numpy as np
from pathlib import Path
import runpy
import struct

root = globals().get('project', Path.cwd())
sculpt = runpy.run_path(str(root/'tools/character_sculpt.py'))['sculpt']


def finish(path, scene):
    data = bytearray(path.read_bytes())
    size = struct.unpack_from('<I', data, 12)[0]
    doc = json.loads(data[20:20+size])
    if doc['asset'].get('extras', {}).get('sculpted'):
        return
    bpy.ops.import_scene.gltf(filepath=str(path), merge_vertices=False)

    # The runtime pairs vertices with colors by index. Write the edited
    # coordinates and normals directly to avoid glTF exporter reordering.
    def vectors(index):
        a = doc['accessors'][index]
        view = doc['bufferViews'][a['bufferView']]
        assert a['componentType'] == 5126 and a['type'] == 'VEC3'
        offset = 28+size+view['byteOffset']+a.get('byteOffset',0)
        return np.frombuffer(data,'<f4',a['count']*3,offset).reshape(-1,3)

    for part in doc['meshes']:
        name = part['name']
        if not name.startswith(('skin_', 'clothes_')):
            continue
        mesh = scene.objects[name].data
        attrs = part['primitives'][0]['attributes']
        pos = vectors(attrs['POSITION'])
        normal = vectors(attrs['NORMAL'])
        original = np.empty_like(pos)
        mesh.vertices.foreach_get('co',original.ravel())
        assert np.allclose(original, pos[:,[0,2,1]]*[1,-1,1], atol=1e-6), name
        edited = sculpt(mesh,name.startswith('skin_'),path.stem.split('-')[0])
        changed = np.any(abs(edited-original)>1e-7,axis=1)
        pos[:] = edited[:,[0,2,1]]*[1,1,-1]
        normals = np.empty_like(pos)
        mesh.vertices.foreach_get('normal',normals.ravel())
        changed &= np.linalg.norm(normals,axis=1) > .9
        normal[changed] = normals[changed][:,[0,2,1]]*[1,1,-1]
        doc['accessors'][attrs['POSITION']].update(min=pos.min(0).tolist(),max=pos.max(0).tolist())
        doc['accessors'][attrs['NORMAL']].update(min=normal.min(0).tolist(),max=normal.max(0).tolist())

    doc['asset']['extras'] = {'sculpted': True}
    header = json.dumps(doc,separators=(',',':')).encode()
    header += b' '*(-len(header)%4)
    path.write_bytes(struct.pack('<4sIII4s',b'glTF',2,len(data)-size+len(header),
                                 len(header),b'JSON')+header+data[20+size:])
    print('Finished',path.name)


def process(path):
    window = bpy.context.window
    previous = window.scene
    blocks = (bpy.data.objects,bpy.data.meshes,bpy.data.armatures,bpy.data.materials,
              bpy.data.collections,bpy.data.scenes)
    before = {item for group in blocks for item in group}
    try:
        window.scene = bpy.data.scenes.new('Character fitting')
        finish(path,window.scene)
    finally:
        window.scene = previous
        bpy.data.batch_remove(ids=[item for group in blocks for item in group if item not in before])


if __name__ == '__main__':
    for path in (root/'assets/models/characters').glob('*.glb'):
        process(path)
