import * as THREE from 'three';

// A stand keeps its own matrices, damage indices, bounds and collision.
// For the distant view compact just the visible stands into one persistent
// draw per species, material and LOD. No per-tree work in the camera loop.
class TreeDraw {
  constructor(geometry, material) {
    this.geometry = geometry;
    this.material = material;
    this.capacity = 0;
    this.sources = [];
    this.used = 0;
    this.changed = false;
  }

  build() {
    const mesh = this.mesh = new THREE.InstancedMesh(this.geometry, this.material, this.capacity);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(this.capacity * 3), 3);
    mesh._batchBox = new THREE.Box3();
    mesh._memberRadius = Infinity; // The stands were already tested individually.
    mesh.boundingSphere = new THREE.Sphere();
    mesh.count = 0;
    return mesh;
  }

  append(source) {
    const mesh = this.mesh, matrix = source.instanceMatrix, color = source.instanceColor;
    // Stable traversal means an unchanged prefix is already resident. Once
    // a stand enters or leaves, the remaining offsets can all have shifted.
    if (this.sources[this.used] !== source || source._lastTreeDraw !== this ||
        source._treeMatrixVersion !== matrix.version ||
        source._treeColorVersion !== color.version) this.changed = true;
    if (this.changed) {
      this.sources[this.used] = source;
      source._lastTreeDraw = this;
      source._treeMatrixVersion = matrix.version;
      source._treeColorVersion = color.version;
      mesh.instanceMatrix.array.set(matrix.array, mesh.count * 16);
      mesh.instanceColor.array.set(color.array, mesh.count * 3);
    }
    this.used++;
    mesh.count += source.count;
    mesh._batchBox.union(source._batchBox);
  }

  finish() {
    const mesh = this.mesh;
    this.sources.length = this.used;
    this.used = 0;
    mesh.visible = mesh.count > 0;
    if (!mesh.visible) return;
    mesh._batchBox.getBoundingSphere(mesh.boundingSphere);
    if (this.changed) {
      // Upload only the populated prefix. A skipped water pass can leave a
      // pending range, so replace it on each new selection.
      for (const attr of [mesh.instanceMatrix, mesh.instanceColor]) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(0, mesh.count * attr.itemSize);
        attr.needsUpdate = true;
      }
      this.changed = false;
    }
  }
}

export class TreeBatches {
  constructor() {
    this.draws = new Map();
    this.group = new THREE.Group();
    this.group.visible = false;
    this.group.userData.studioSelectable = false;
    this.group.name = 'Distant trees';
  }

  bucket(geometry, source) {
    let material = source.material.distantFoliage ?? source.material;
    if (geometry.crownMap) {
      const cache = geometry.crownMaterials ??= new Map();
      if (!cache.has(material)) {
        const crown = material.clone();
        crown.map = geometry.crownMap;
        // A distant conifer averages about 20% needle coverage at the
        // coarsest mip. Account for the shader's 1.58x distance gain.
        crown.alphaTest = .30;
        cache.set(material, crown);
      }
      material = cache.get(material);
    }
    const key = geometry.id + '/' + material.id;
    let draw = this.draws.get(key);
    if (!draw) this.draws.set(key, draw = new TreeDraw(geometry, material));
    draw.capacity += source.count;
    return draw;
  }

  register(stand, source) {
    source._midTrees = this.bucket(source.geometry.distant, source);
    source._farTrees = this.bucket(source.geometry.farTree, source);
    // A large kapok keeps its individual sprays farther out than a sapling.
    const cache = stand._batchCache;
    cache.treeRangeSq = Math.max(cache.treeRangeSq || 145 ** 2, (source._memberRadius * 13) ** 2);
  }

  install(root) {
    if (!this.draws.size) return;
    for (const draw of this.draws.values()) {
      if (draw.mesh?.instanceMatrix.count === draw.capacity) continue;
      if (draw.mesh) {
        this.group.remove(draw.mesh);
        draw.mesh.dispose();
        draw.sources.length = 0;
      }
      this.group.add(draw.build());
    }
    if (this.group.parent === root) return;
    root._treeBatches = this;
    root.add(this.group);
    this.group.addEventListener('removed', () => {
      if (root._treeBatches === this) delete root._treeBatches;
      for (const draw of this.draws.values()) draw.mesh.dispose();
    });
  }

  begin() {
    for (const draw of this.draws.values()) {
      draw.mesh._batchBox.makeEmpty();
      draw.mesh.count = 0;
    }
  }

  append(stand, view, far) {
    for (const source of stand.children) {
      if (!source.visible || !view.intersectsBox(source._batchBox)) continue;
      const draw = far ? source._farTrees : source._midTrees;
      draw.append(source);
    }
  }

  finish(roots) {
    for (const draw of this.draws.values()) draw.finish();
    this.group.visible = true;
    roots.push(this.group);
  }
}
