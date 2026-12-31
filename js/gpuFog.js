import { GPU, TSL } from './gpu.js';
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
  // Group the terms in applyAir by their dependence on the local layer.
  // Only the height integral and ray length vary across the image.
  const coefficients = uniform(new GPU.Vector3()).setGroup(TSL.renderGroup).onRenderUpdate((frame, self) => {
    const density = scene.fog?.density ?? 0;
    const rain = airFogUniforms.uRainMist.value;
    const dusk = 1 - GPU.MathUtils.smoothstep(Math.abs(airFogUniforms.uAirSun.value.y), 0, .36);
    const base = density * .13 + rain * .0013;
    const layer = density * (.26 + .22 * dusk) + Math.max(0, density - .001) + rain * .0038;
    self.value.set(base, layer, density);
  });
  const extinction = uniform(new GPU.Vector3()).setGroup(TSL.renderGroup).onRenderUpdate((frame, self) => {
    const dry = 1 - GPU.MathUtils.clamp(airFogUniforms.uRainMist.value, 0, 1);
    self.value.set(1 - dry * .22, 1 - dry * .02, 1 + dry * .32);
  });
  scene.fogNode = Fn(() => {
    const surface = output.rgb.toVar();
    If(coefficients.z.greaterThan(0).or(u.uRDFade.x.lessThan(1e8)), () => {
      If(u.uAirOutdoor.lessThan(.5), () => {
        const optical = positionView.length().mul(coefficients.z);
        surface.assign(mix(u.uAirColor, surface, optical.mul(optical).negate().exp()));
      }).Else(() => {
        const delta = cameraWorldMatrix.mul(vec4(positionView, 0)).xyz.toVar();
        const range = delta.length();
        const ray = delta.div(range.max(.001));
        // Exact average of the 48 m haze layer along the whole view ray.
        const h = vec2(cameraPosition.y, cameraPosition.y.add(delta.y)).max(0).div(48);
        const dh = h.y.sub(h.x);
        const level = dh.abs().lessThan(.01);
        const e = h.negate().exp();
        const low = level.select(e.x, e.x.sub(e.y).div(level.select(1, dh)));
        const optical = range.mul(low.mul(coefficients.y).add(coefficients.x)).toVar();
        If(u.uMirage.x.greaterThan(.001).and(ray.y.abs().lessThan(.12)), () => {
          const grazing = smoothstep(.015, .12, ray.y.abs()).oneMinus();
          const wave = ray.y.mul(325).add(ray.x.mul(19).add(u.uMirage.y).sin().mul(3)).add(u.uMirage.y.mul(2)).sin();
          const heat = u.uMirage.x.mul(grazing).mul(smoothstep(35, 160, range));
          optical.addAssign(heat.mul(wave.mul(.035).add(.14)));
          surface.addAssign(vec3(.039, .021, .007).mul(heat));
        });
        // Hides the draw limit with no start distance: (r / radius)^8.
        const r = delta.xz.length().div(u.uRDFade.y);
        const r2 = r.mul(r), r4 = r2.mul(r2);
        optical.addAssign(r4.mul(r4).mul(5));
        const transmission = extinction.mul(optical.negate()).exp();
        surface.assign(mix(skyRadianceNode(ray), surface, transmission));
      });
    });
    return vec4(surface, output.a);
  })();
}
