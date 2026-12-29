import { TSL } from './gpu.js';
import { airFogUniforms } from './renderDistance.js';
import { skyRadianceNode } from './gpuAtmosphere.js';

// Match applyAir in renderDistance.js in scene-linear space. Computing delta
// from view coordinates keeps distant buildings stable when the camera moves.
export function installAirFog(scene) {
  const { uniform, vec2, vec3, vec4, cameraWorldMatrix, cameraPosition, positionView,
    smoothstep, output, mix, Fn, If } = TSL;
  const u = {};
  for (const [key, source] of Object.entries(airFogUniforms)) {
    u[key] = uniform(source.value).setGroup(TSL.renderGroup).onRenderUpdate(() => source.value);
  }
  const density = uniform(0).setGroup(TSL.renderGroup).onRenderUpdate(() => scene.fog?.density ?? 0);
  scene.fogNode = Fn(() => {
    const delta = cameraWorldMatrix.mul(vec4(positionView, 0)).xyz;
    const range = delta.length();
    const optical = range.mul(density).toVar();
    const surface = output.rgb.toVar();
    If(density.greaterThan(0).or(u.uRDFade.x.lessThan(1e8)), () => {
      If(u.uAirOutdoor.lessThan(.5), () => {
        surface.assign(mix(u.uAirColor, surface, optical.mul(optical).negate().exp()));
      }).Else(() => {
        const ray = delta.div(range.max(.001));
        const heights = vec2(.211325, .788675).mul(delta.y).add(cameraPosition.y).max(0);
        const layer = heights.mul(-1 / 48).exp();
        const low = layer.x.add(layer.y).mul(.5);
        const dusk = smoothstep(0, .36, u.uAirSun.y.abs()).oneMinus();
        optical.mulAssign(low.mul(dusk.mul(.22).add(.285)).add(.145));
        const grazing = smoothstep(.015, .12, ray.y.abs()).oneMinus();
        optical.addAssign(range.mul(density.sub(.001).max(0).mul(low)
          .add(u.uRainMist.mul(low.mul(.0038).add(.0013)))));
        If(u.uMirage.x.greaterThan(.001).and(grazing.greaterThan(0)), () => {
          const wave = ray.y.mul(325).add(ray.x.mul(19).add(u.uMirage.y).sin().mul(3)).add(u.uMirage.y.mul(2)).sin();
          const heat = u.uMirage.x.mul(grazing).mul(smoothstep(35, 160, range));
          optical.addAssign(heat.mul(wave.mul(.035).add(.14)));
          surface.addAssign(vec3(.039, .021, .007).mul(heat));
        });
        const edge = smoothstep(u.uRDFade.x, u.uRDFade.y, delta.xz.length());
        const extinction = mix(vec3(.78, .98, 1.32), vec3(1), u.uRainMist.clamp());
        const transmission = extinction.mul(optical.negate()).exp();
        surface.assign(mix(skyRadianceNode(ray), surface, transmission.mul(edge.oneMinus())));
      });
    });
    return vec4(surface, output.a);
  })();
}
