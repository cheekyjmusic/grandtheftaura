// High-altitude view: a curved planet, atmosphere limb, black sky, stars, sun,
// moon and city lights. It is one camera-centred shell with an analytic
// ray/sphere shader, so it costs about the same as the sky dome. Once it is
// opaque the camera's far plane drops and the 3D world is no longer drawn.
import * as THREE from 'three';
import { GPU, TSL } from './gpu.js';
import { effectMaterial, skyRadianceNode } from './gpuAtmosphere.js';
import { airUniforms, skyRadiance } from './renderDistance.js';
import { skyGroup, sunDisc, sunLight, cloudMat } from './engine.js';
import { weatherUniforms } from './weather.js';
import { BASE, TOP, noiseTexture } from './gpuClouds.js';
import { createOrbitalMap, stepOrbitalMap, EXTENT } from './orbitalMap.js';
import { gameState, pushFeed } from './state.js';
import { onMoon } from './moonBase.js';
import { updateMoon } from './space.js';

export const SPACE_ALTITUDE = TOP * 2;      // twice the height of the cloud tops
const FADE_START = TOP + 80, FADE_END = 1120;
const CLOUD_ALT = (BASE + TOP) / 2;
const SHELL = 240, SPACE_FAR = 300;
const PLANET_RADIUS = 9000;                  // small on purpose, so the curve reads

const smooth = THREE.MathUtils.smoothstep;
const clamp = THREE.MathUtils.clamp;

const uniforms = {
  uAlt: { value: 0 }, uRadius: { value: 60000 }, uAlpha: { value: 0 }, uDark: { value: 0 },
  uCam: { value: new THREE.Vector2() }, uSunDir: { value: new THREE.Vector3(0, 1, 0) },
  uMoonDir: { value: new THREE.Vector3(0, 0, 1) }, uSunCol: { value: new THREE.Color() },
  uDay: { value: 1 }, uCover: { value: .34 }, uDrift: { value: 0 }, uPixel: { value: .001 },
  uExtent: { value: new THREE.Vector4(EXTENT.minX, EXTENT.minZ,
    1 / (EXTENT.maxX - EXTENT.minX), 1 / (EXTENT.maxZ - EXTENT.minZ)) }
};

let shell = null, map = null, noise = null, boxClouds = null;
let compiled = false, inSpace = false;
export const isInSpace = () => inSpace;

const vertexShader = `
  varying vec3 vRay;
  void main() {
    vRay = position;
    gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
  }
`;

const fragmentShader = `
  uniform highp sampler3D uNoise;
  uniform sampler2D uGround, uLights, uMoonMap;
  uniform float uAlt, uRadius, uAlpha, uDark, uDay, uCover, uDrift, uPixel;
  uniform vec2 uCam;
  uniform vec3 uSunDir, uMoonDir, uSunCol;
  uniform vec4 uExtent;
  varying vec3 vRay;
  ${skyRadiance}

  float hash(vec3 p) {
    p = fract(p * 0.1031);
    p += dot(p, p.zyx + 31.32);
    return fract((p.x + p.y) * p.z);
  }
  float noiseAt(vec3 p) { return textureLod(uNoise, p, 0.0).r; }
  // World position below the point a ray strikes, measured along the curve.
  vec2 groundAt(vec3 d, float t, float oy) {
    vec3 hit = vec3(d.x * t, oy + d.y * t, d.z * t);
    float flatLen = length(hit.xz);
    return uCam + hit.xz / max(flatLen, 0.001) * atan(flatLen, hit.y) * uRadius;
  }

  void main() {
    vec3 d = normalize(vRay);
    float R = uRadius, h = max(uAlt, 1.0), oy = R + h;
    float b = oy * d.y, c = h * (2.0 * R + h), disc = b * b - c;
    float above = asin(clamp(d.y, -1.0, 1.0)) + acos(R / oy);   // angle above the limb
    vec3 air = skyRadiance(d);
    float sunlit = mix(0.12, 1.0, uDay);
    vec3 atmo = vec3(0.10, 0.34, 0.95) * sunlit;
    float limb = exp(-max(above, 0.0) / 0.05);

    vec3 sky = mix(air, vec3(0.0004, 0.0007, 0.0018), uDark);
    sky += (atmo * limb * 0.8 + vec3(0.35, 0.65, 1.0) * sunlit * exp(-abs(above) / 0.009)) * uDark;

    // Stars
    vec3 cell = floor(d * 190.0);
    float seed = hash(cell);
    if (seed > 0.982) {
      vec3 offset = fract(d * 190.0) - 0.5;
      sky += vec3(0.85, 0.9, 1.0) * smoothstep(0.34, 0.05, length(offset)) * (seed - 0.982) * 110.0
        * uDark * (1.0 - limb);
    }
    // Sun
    float mu = max(dot(d, uSunDir), 0.0);
    float sunAngle = length(d - uSunDir);
    sky += vec3(1.0, 0.93, 0.82) * uDark * ((1.0 - smoothstep(0.021, 0.025, sunAngle)) * 14.0
      + pow(mu, 1800.0) * 1.6 + pow(mu, 90.0) * 0.14);
    // Moon
    vec3 mr = normalize(cross(vec3(0.0, 1.0, 0.0), uMoonDir));
    vec3 mt = cross(uMoonDir, mr);
    vec2 mp = vec2(dot(d, mr), dot(d, mt)) / 0.05;
    if (dot(d, uMoonDir) > 0.9) {
      vec4 moon = textureLod(uMoonMap, clamp(mp * 0.5 + 0.5, 0.0, 1.0), 0.0);
      float face = (1.0 - smoothstep(0.95, 1.0, length(mp))) * moon.a;
      sky = mix(sky, moon.rgb * 1.25, face * uDark);
      sky += vec3(0.12, 0.18, 0.32) * exp(-max(length(mp) - 1.0, 0.0) * 3.0) * (1.0 - face) * 0.35 * uDark;
    }

    vec3 color = sky;
    if (disc > 0.0 && d.y < 0.0) {
      float t = c / (-b + sqrt(disc));
      vec3 n = vec3(d.x * t, oy + d.y * t, d.z * t) / R;
      float facing = clamp(dot(-d, n), 0.0, 1.0);
      vec2 g = groundAt(d, t, oy);
      vec2 uv = (g - uExtent.xy) * uExtent.zw;
      vec2 edge = smoothstep(vec2(0.0), vec2(0.07), uv) * (1.0 - smoothstep(vec2(0.93), vec2(1.0), uv));
      float inside = edge.x * edge.y;
      float lod = max(0.0, log2(t * uPixel / max(facing, 0.25) / 3.6));

      float land = noiseAt(vec3(g.x, 0.0, g.y) / 5200.0) * 0.7 + noiseAt(vec3(g.x, 300.0, g.y) / 1300.0) * 0.3;
      vec3 wild = mix(vec3(0.004, 0.019, 0.055), vec3(0.04, 0.072, 0.033), smoothstep(0.52, 0.56, land));
      vec3 albedo = mix(wild, textureLod(uGround, uv, max(lod - 1.0, 0.0)).rgb, inside);
      albedo *= 0.88 + 0.24 * noiseAt(vec3(g.x, 70.0, g.y) / 260.0);

      float lambert = 0.6 + 0.4 * clamp(dot(n, uSunDir), 0.0, 1.0);
      vec3 light = mix(vec3(0.035, 0.05, 0.095), uSunCol, uDay) * lambert;
      vec3 surface = albedo * light;

      // Sharp street and window points plus a soft glow from the mip chain.
      vec3 lamps = textureLod(uLights, uv, lod).rgb * 3.0 + textureLod(uLights, uv, lod + 4.0).rgb * 2.2;
      surface += lamps * inside * mix(2.6, 0.5, uDay);

      float ch = h - ${CLOUD_ALT.toFixed(1)};
      if (ch > 1.0) {
        float cc = ch * (2.0 * R + h + ${CLOUD_ALT.toFixed(1)});
        float cd = b * b - cc;
        if (cd > 0.0) {
          vec2 cg = groundAt(d, cc / (-b + sqrt(cd)), oy);
          vec3 q = vec3(cg.x + uDrift, ${CLOUD_ALT.toFixed(1)}, cg.y + uDrift * 0.4);
          float shape = noiseAt(q / 3900.0) * 0.62 + noiseAt(q / 1300.0) * 0.26 + noiseAt(q / 430.0) * 0.12;
          float from = mix(0.66, 0.40, uCover);
          float cloud = smoothstep(from, from + 0.14, shape) * 0.82;
          surface = mix(surface, light * 0.85 + lamps * inside * 0.25, cloud);
        }
      }

      float graze = 1.0 - facing;
      graze *= graze;
      float haze = graze * graze * 0.85;
      float near = (1.0 - uDark) * (1.0 - exp(-t / 3500.0));
      surface = mix(surface, mix(air, atmo * 0.8, uDark), clamp(max(haze, near), 0.0, 1.0));
      color = mix(sky, surface, smoothstep(0.0, uPixel * 2.0, -above));
    }
    float dither = fract(52.982 * fract(dot(gl_FragCoord.xy, vec2(0.06711, 0.005837)))) - 0.5;
    gl_FragColor = vec4(max(color + dither / 900.0, 0.0), uAlpha);
    #include <tonemapping_fragment>
    #include <colorspace_fragment>
  }
`;

// The same graph for the WebGPU renderer.
function nodes(material, u) {
  const { Fn, If, texture, texture3D, positionGeometry, screenCoordinate, float, vec2, vec3, vec4,
    mix, smoothstep, atan, asin, acos, floor, fract, max, clamp, cross, dot, exp, log2 } = TSL;
  const hash = cell => {
    const p = fract(cell.mul(.1031)).toVar();
    p.addAssign(dot(p, p.zyx.add(31.32)));
    return fract(p.x.add(p.y).mul(p.z));
  };
  const noiseAt = p => texture3D(noise, p).level(float(0)).r;

  material.fragmentNode = Fn(() => {
    const d = positionGeometry.normalize().toVar();
    const R = u.uRadius, h = max(u.uAlt, float(1)), oy = R.add(h);
    const b = oy.mul(d.y).toVar(), c = h.mul(R.mul(2).add(h)).toVar();
    const disc = b.mul(b).sub(c).toVar();
    const above = asin(clamp(d.y, -1, 1)).add(acos(R.div(oy))).toVar();
    const air = skyRadianceNode(d).toVar();
    const sunlit = mix(float(.12), float(1), u.uDay);
    const atmo = vec3(.10, .34, .95).mul(sunlit).toVar();
    const limb = exp(max(above, float(0)).div(-.05)).toVar();
    const groundAt = t => {
      const hit = vec3(d.x.mul(t), oy.add(d.y.mul(t)), d.z.mul(t)).toVar();
      const flatLen = hit.xz.length();
      return u.uCam.add(hit.xz.div(max(flatLen, float(.001))).mul(atan(flatLen, hit.y)).mul(R));
    };

    const sky = mix(air, vec3(.0004, .0007, .0018), u.uDark).toVar();
    sky.addAssign(atmo.mul(limb).mul(.8)
      .add(vec3(.35, .65, 1).mul(sunlit).mul(exp(above.abs().div(-.009)))).mul(u.uDark));

    const seed = hash(floor(d.mul(190))).toVar();
    If(seed.greaterThan(.982), () => {
      const offset = fract(d.mul(190)).sub(.5);
      sky.addAssign(vec3(.85, .9, 1).mul(smoothstep(.05, .34, offset.length()).oneMinus())
        .mul(seed.sub(.982)).mul(110).mul(u.uDark).mul(limb.oneMinus()));
    });
    const mu = max(dot(d, u.uSunDir), float(0));
    const sunAngle = d.sub(u.uSunDir).length();
    sky.addAssign(vec3(1, .93, .82).mul(u.uDark).mul(smoothstep(.021, .025, sunAngle).oneMinus().mul(14)
      .add(mu.pow(1800).mul(1.6)).add(mu.pow(90).mul(.14))));
    const mr = cross(vec3(0, 1, 0), u.uMoonDir).normalize();
    const mt = cross(u.uMoonDir, mr);
    const mp = vec2(dot(d, mr), dot(d, mt)).div(.05).toVar();
    If(dot(d, u.uMoonDir).greaterThan(.9), () => {
      const at = clamp(mp.mul(.5).add(.5), 0, 1);
      const moon = texture(map.moon, at).level(float(0));
      const face = smoothstep(.95, 1, mp.length()).oneMinus().mul(moon.a);
      sky.assign(mix(sky, moon.rgb.mul(1.25), face.mul(u.uDark)));
      sky.addAssign(vec3(.12, .18, .32).mul(exp(max(mp.length().sub(1), float(0)).mul(-3)))
        .mul(face.oneMinus()).mul(.35).mul(u.uDark));
    });

    const color = sky.toVar();
    If(disc.greaterThan(0).and(d.y.lessThan(0)), () => {
      const t = c.div(b.negate().add(disc.sqrt())).toVar();
      const n = vec3(d.x.mul(t), oy.add(d.y.mul(t)), d.z.mul(t)).div(R).toVar();
      const facing = clamp(dot(d.negate(), n), 0, 1).toVar();
      const g = groundAt(t).toVar();
      const uv = g.sub(u.uExtent.xy).mul(u.uExtent.zw).toVar();
      const edge = smoothstep(vec2(0), vec2(.07), uv).mul(smoothstep(vec2(.93), vec2(1), uv).oneMinus());
      const inside = edge.x.mul(edge.y).toVar();
      const lod = max(float(0), log2(t.mul(u.uPixel).div(max(facing, float(.25))).div(3.6))).toVar();

      const land = noiseAt(vec3(g.x, 0, g.y).div(5200)).mul(.7).add(noiseAt(vec3(g.x, 300, g.y).div(1300)).mul(.3));
      const wild = mix(vec3(.004, .019, .055), vec3(.04, .072, .033), smoothstep(.52, .56, land));
      const albedo = mix(wild, texture(map.ground, uv).level(max(lod.sub(1), float(0))).rgb, inside)
        .mul(noiseAt(vec3(g.x, 70, g.y).div(260)).mul(.24).add(.88));

      const lambert = clamp(dot(n, u.uSunDir), 0, 1).mul(.4).add(.6);
      const light = mix(vec3(.035, .05, .095), u.uSunCol, u.uDay).mul(lambert).toVar();
      const surface = albedo.mul(light).toVar();
      const lamps = texture(map.lights, uv).level(lod).rgb.mul(3)
        .add(texture(map.lights, uv).level(lod.add(4)).rgb.mul(2.2)).toVar();
      surface.addAssign(lamps.mul(inside).mul(mix(float(2.6), float(.5), u.uDay)));

      const ch = h.sub(CLOUD_ALT);
      If(ch.greaterThan(1), () => {
        const cc = ch.mul(R.mul(2).add(h).add(CLOUD_ALT));
        const cd = b.mul(b).sub(cc);
        If(cd.greaterThan(0), () => {
          const cg = groundAt(cc.div(b.negate().add(cd.sqrt()))).toVar();
          const q = vec3(cg.x.add(u.uDrift), CLOUD_ALT, cg.y.add(u.uDrift.mul(.4))).toVar();
          const shape = noiseAt(q.div(3900)).mul(.62).add(noiseAt(q.div(1300)).mul(.26)).add(noiseAt(q.div(430)).mul(.12));
          const from = mix(float(.66), float(.40), u.uCover);
          const cloud = smoothstep(from, from.add(.14), shape).mul(.82);
          surface.assign(mix(surface, light.mul(.85).add(lamps.mul(inside).mul(.25)), cloud));
        });
      });

      const graze = facing.oneMinus().pow(4).mul(.85);
      const near = u.uDark.oneMinus().mul(exp(t.div(-3500)).oneMinus());
      surface.assign(mix(surface, mix(air, atmo.mul(.8), u.uDark), clamp(max(graze, near), 0, 1)));
      color.assign(mix(sky, surface, smoothstep(float(0), u.uPixel.mul(2), above.negate())));
    });
    const dither = fract(fract(screenCoordinate.xy.dot(vec2(.06711, .005837))).mul(52.982)).sub(.5);
    return vec4(max(color.add(dither.div(900)), vec3(0)), u.uAlpha);
  })();
}

function build() {
  const lowTier = gameState.settings?.graphics === 'low';
  map = createOrbitalMap(lowTier);
  noise = noiseTexture();
  const material = effectMaterial(nodes, {
    uniforms, vertexShader, fragmentShader,
    side: THREE.BackSide, transparent: true, depthWrite: false, depthTest: true, fog: false
  });
  if (!GPU) {
    Object.assign(material.uniforms, {
      ...airUniforms,
      uNoise: { value: noise }, uGround: { value: map.ground },
      uLights: { value: map.lights }, uMoonMap: { value: map.moon }
    });
  }
  shell = new THREE.Mesh(new THREE.SphereGeometry(SHELL, 32, 20), material);
  shell.name = 'OrbitalView';
  shell.frustumCulled = false;
  shell.renderOrder = -.5;       // over the sky, under smoke and engine plumes
  shell.userData.noDetailCull = true;
  shell.visible = false;
  skyGroup.add(shell);
  boxClouds = skyGroup.children.find(o => o.isInstancedMesh && o.material === cloudMat);
}

const _sun = new THREE.Vector3(), _moon = new THREE.Vector3(), _size = new THREE.Vector2();

// From this high both bodies are kept clear of the planet: the sun rests just
// over the limb at night, and the moon takes a daytime place beside it.
function placeBodies() {
  const real = airUniforms.uAirSun.value;
  const azimuth = Math.atan2(real.z, real.x);
  const elevation = Math.asin(clamp(real.y, -1, 1));
  const set = (out, az, el) => out.set(Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az));
  set(_sun, azimuth, Math.max(elevation, -.3));
  const night = 1 - smooth(real.y, -.15, .15);
  set(_moon, azimuth + 1.9, .28).lerp(real.clone().negate(), night).normalize();
  _moon.y = Math.max(_moon.y, .28);      // always up, away from the planet
  _moon.normalize();
  uniforms.uSunDir.value.copy(_sun);
  uniforms.uMoonDir.value.copy(_moon);
}

/**
 * Call once per frame after the camera is final.
 * Returns 0 (normal world) to 1 (planet view only) for the post stack.
 */
export function updateOrbitalView(renderer, camera, { active, flying, target = null }) {
  if (onMoon() && active) {
    skyGroup.visible = false;
    if (camera.far !== 1000) {
      camera.far = 1000;
      camera.updateProjectionMatrix();
    }
    return 1;
  }
  const altitude = active ? camera.position.y : 0;
  // Prepare while the player is still low, so the climb itself never hitches.
  if (active && (flying || altitude > 250)) {
    if (!shell) build();
    if (stepOrbitalMap(map, altitude > FADE_START - 100 ? 6 : altitude > 250 ? 2 : .35) && !compiled) {
      compiled = true;
      renderer.initTexture?.(map.ground);
      renderer.initTexture?.(map.lights);
      const previous = renderer.getRenderTarget(), was = shell.visible;
      shell.visible = true;
      renderer.setRenderTarget(target);
      renderer.compileAsync?.(shell, camera, skyGroup.parent)
        .catch(error => console.warn('[orbit] shader warmup failed', error));
      renderer.setRenderTarget(previous);
      shell.visible = was;
    }
  }
  if (!shell) return 0;

  const alpha = smooth(altitude, FADE_START, FADE_END);
  shell.visible = alpha > 0;
  if (boxClouds) boxClouds.visible = alpha === 0;
  if (inSpace ? altitude < SPACE_ALTITUDE - 120 : altitude >= SPACE_ALTITUDE) {
    inSpace = !inSpace;
    if (inSpace) pushFeed('YOU HAVE REACHED SPACE', 'border-l-sky-400');
  }
  if (!alpha) {
    updateMoon(skyGroup, camera, _moon, _sun, 0, false);
    return 0;
  }

  uniforms.uAlpha.value = alpha;
  uniforms.uAlt.value = altitude;
  uniforms.uDark.value = smooth(altitude, FADE_START, SPACE_ALTITUDE);
  // The horizon starts almost flat and bends as the jet climbs.
  uniforms.uRadius.value = 60000 * Math.pow(PLANET_RADIUS / 60000, smooth(altitude, FADE_START, SPACE_ALTITUDE));
  uniforms.uCam.value.set(camera.position.x, camera.position.z);
  uniforms.uDay.value = airUniforms.uAirDay.value;
  uniforms.uCover.value = weatherUniforms.uCloudCover.value;
  uniforms.uDrift.value = (performance.now() * .006) % 3900000;
  uniforms.uSunCol.value.copy(sunLight.color).multiplyScalar(1.15);
  renderer.getDrawingBufferSize(_size);
  uniforms.uPixel.value = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) / 2) / Math.max(1, _size.y);
  placeBodies();
  updateMoon(skyGroup, camera, _moon, _sun, alpha, inSpace);
  uniforms.uMoonDir.value.copy(_moon);
  shell.position.set(0, 0, 0);
  skyGroup.position.copy(camera.position);
  sunDisc.material.opacity *= 1 - alpha;

  // Fully covered: cull the whole world. While fading: keep the ground in range.
  const far = alpha >= 1 ? SPACE_FAR : Math.max(camera.far, altitude * 1.3 + 900);
  if (camera.far !== far) {
    camera.far = far;
    camera.updateProjectionMatrix();
  }
  return alpha;
}
