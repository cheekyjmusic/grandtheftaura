import { GPU, TSL } from './gpu.js';

// Conservatively bin the 64 unshadowed points in view space. Each slab has
// two 32-bit words for X and two for depth. Intersecting them in the fragment
// shader gives the local light list, with no depth prepass or compute dispatch.
// Clamp both ends so the edge bins extend to infinity.
const capacity = 64;
const slabs = 64, invWidth = 1 / 4;
const bin = n => Math.max(0, Math.min(slabs - 1, Math.floor(n)));
function addInterval(masks, axis, index, center, radius) {
  const offset = axis + (index >>> 5);
  const bit = 1 << (index & 31);
  const end = bin(center + radius) * 4 + offset;
  for (let p = bin(center - radius) * 4 + offset; p <= end; p += 4) masks[p] |= bit;
}

export function installCityLighting(renderer) {
  const { uniformArray, uniform, renderGroup, NodeUpdateType, positionView, Loop, If,
    uint, countTrailingZeros, getDistanceAttenuation } = TSL;
  class PointPool extends GPU.Node {
    constructor() {
      super();
      this.updateType = NodeUpdateType.RENDER;
      this.lights = [];
      this.frustum = new GPU.Frustum();
      this.bounds = new GPU.Sphere();
      const vectors = () => Array.from({length: capacity}, () => new GPU.Vector4());
      this.positions = vectors();
      this.colors = vectors();
      this.positionRange = uniformArray(this.positions, 'vec4').setGroup(renderGroup);
      this.colorDecay = uniformArray(this.colors, 'vec4').setGroup(renderGroup);
      this.bins = TSL.buffer(new Uint32Array(slabs * 4), 'uvec4', slabs).setGroup(renderGroup);
      this.count = uniform(0, 'int').setGroup(renderGroup);
      this.maxDepth = uniform(0).setGroup(renderGroup);
    }
    isCacheable() { return false; }
    update({camera}) {
      let i = 0, maxDepth = 0;
      const masks = this.bins.value;
      masks.fill(0);
      // Test the influence volume in view space, including offscreen
      // lamps whose light reaches visible surfaces.
      this.frustum.setFromProjectionMatrix(camera.projectionMatrix, camera.coordinateSystem, camera.reversedDepth);
      for (const light of this.lights) {
        if (!light.intensity) continue;
        const e = light.matrixWorld.elements;
        const pos = this.positions[i].set(e[12], e[13], e[14], 1).applyMatrix4(camera.matrixWorldInverse);
        if (light.distance > 0 && !camera.isArrayCamera) {
          this.bounds.center.copy(pos);
          this.bounds.radius = light.distance;
          if (!this.frustum.intersectsSphere(this.bounds)) continue;
        }
        pos.w = light.distance;
        // A zero cutoff means infinite reach. Include a millimetre of
        // padding for view-space rounding at exact bin boundaries.
        const radius = light.distance > 0 ? (light.distance + .001) * invWidth : Infinity;
        maxDepth = light.distance > 0 ? Math.max(maxDepth, light.distance - pos.z + .001) : 1e9;
        addInterval(masks, 0, i, pos.x * invWidth + slabs / 2, radius);
        addInterval(masks, 2, i, -pos.z * invWidth, radius);
        const {r, g, b} = light.color;
        // A negative exponent slot flags a shielded luminaire in this
        // existing buffer. The actual distance exponent stays positive.
        const decay = light.userData.downlight ? -light.decay : light.decay;
        this.colors[i++].set(r * light.intensity, g * light.intensity, b * light.intensity, decay);
      }
      this.count.value = i;
      this.maxDepth.value = maxDepth;
    }
    setup(builder) {
      const surface = builder.context.positionView || positionView;
      // Most fragments at a long view distance lie behind every lamp.
      If(surface.z.greaterThan(this.maxDepth.negate()), () => {
        const x = surface.x.mul(invWidth).add(slabs / 2).clamp(0, slabs - 1);
        const depth = surface.z.mul(-invWidth).clamp(0, slabs - 1);
        const masks = this.bins.element(uint(x)).xy.bitAnd(this.bins.element(uint(depth)).zw).toVar();
        Loop(this.count.add(TSL.int(31)).shiftRight(uint(5)), ({i}) => {
          const bits = masks.element(i).toVar();
          Loop(bits.notEqual(uint(0)), () => {
            const index = countTrailingZeros(bits).add(uint(i).mul(uint(32))).toVar();
            this.shade(builder, surface, index);
            bits.assign(bits.bitAnd(bits.sub(uint(1))));
          });
        });
      });
    }
    shade(builder, surface, i) {
      const { lightingModel, reflectedLight } = builder.context;
      const pos = this.positionRange.element(i);
      const v = pos.xyz.sub(surface).toVar();
      const d2 = v.dot(v);
      If(pos.w.lessThanEqual(0).or(d2.lessThan(pos.w.mul(pos.w))), () => {
        const c = this.colorDecay.element(i);
        const direction = v.normalize().toVar();
        const falloff = getDistanceAttenuation({
          lightDistance: d2.sqrt(), cutoffDistance: pos.w, decayExponent: c.w.abs()
        }).toVar();
        If(c.w.lessThan(0), () => {
          // World up in view coordinates. A broad shoulder illuminates
          // the roadway, with a soft cutoff above the fixture.
          const cosine = direction.dot(TSL.cameraViewMatrix[1].xyz);
          const beam = TSL.smoothstep(.22, .64, cosine);
          falloff.mulAssign(beam.mul(cosine.mul(-.46).add(1.46)));
        });
        lightingModel.direct({
          lightDirection: direction, lightColor: c.rgb.mul(falloff),
          lightNode: {light: {}, shadowNode: null}, reflectedLight
        }, builder);
      });
    }
  }
  class CityLights extends GPU.LightsNode {
    pool = new PointPool();
    builtin = [];
    setLights(lights) {
      this.pool.lights.length = this.builtin.length = 0;
      for (const light of lights) {
        if (light.isPointLight && !light.castShadow && this.pool.lights.length < capacity) this.pool.lights.push(light);
        else this.builtin.push(light);
      }
      return super.setLights(lights);
    }
    getBuiltinLights() { return this.builtin; }
    setupLightsNode(builder) {
      const nodes = super.setupLightsNode(builder);
      nodes.push(this.pool);
      return nodes;
    }
  }
  renderer.lighting.createNode = (lights = []) => new CityLights().setLights(lights);
}
