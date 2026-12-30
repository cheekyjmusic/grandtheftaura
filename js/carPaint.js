import * as THREE from 'three';
import { GPU, TSL, addMaterialEffect } from './gpu.js';
import { FullScreenQuad } from 'three/addons/postprocessing/Pass.js';

const HISTORY_W = 320;
const HISTORY_H = 180;
const MAX_SSR_DIST = 32;

const history = new THREE.WebGLRenderTarget(HISTORY_W, HISTORY_H, {
  depthBuffer: false,
  generateMipmaps: false,
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  type: THREE.HalfFloatType
});

const sceneMap = { value: history.texture };
const historySize = { value: new THREE.Vector2(HISTORY_W, HISTORY_H) };
const projection = { value: new THREE.Vector2() };
const nearClip = { value: 0.1 };
const previousView = { value: new THREE.Matrix4() };
const captureView = new THREE.Matrix4();
const _camPos = new THREE.Vector3();
const _lastCapPos = new THREE.Vector3();
const _spherePos = new THREE.Vector3();

let activeCamera = null;
let visible = false;
let ready = false;
let capsChecked = false;
let ssrSupported = true;

const copy = GPU ? null : new FullScreenQuad(new THREE.ShaderMaterial({
  depthWrite: false,
  depthTest: false,
  uniforms: {
    colorMap: { value: null },
    depthMap: { value: null },
    clipRange: { value: new THREE.Vector2() }
  },
  vertexShader: `
    varying vec2 coord;
    void main() {
      coord = uv;
      gl_Position = vec4(position.xy, 0., 1.);
    }`,
  fragmentShader: `
    varying vec2 coord;
    uniform sampler2D colorMap, depthMap;
    uniform vec2 clipRange;
    void main() {
      vec3 c = clamp(texture2D(colorMap, coord).rgb, 0., 64.);
      float denom = max(1e-5, 1. - texture2D(depthMap, coord).r * clipRange.y);
      float z = min(clipRange.x / denom, 60000.);
      gl_FragColor = vec4(c, z);
    }`
}));

export function prepareCarPaint(camera, enabled) {
  activeCamera = camera;
  visible = false;
  if (!enabled || !ssrSupported) {
    ready = false;
    projection.value.set(0, 0);
    return;
  }

  camera.updateWorldMatrix(true, false);
  _camPos.setFromMatrixPosition(camera.matrixWorld);
  if (ready && _camPos.distanceToSquared(_lastCapPos) > 100) ready = false;

  if (!ready) {
    projection.value.set(0, 0);
  } else {
    nearClip.value = camera.near;
    previousView.value.multiplyMatrices(captureView, camera.matrixWorld);
  }
}

export function captureCarPaint(renderer, camera, source, warmup = false) {
  if (!capsChecked) {
    capsChecked = true;
    ssrSupported = !!GPU || renderer.capabilities.isWebGL2 && (
      renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float')
    );
  }

  ready = ssrSupported && visible && !!source.depthTexture;
  if (!ready && !warmup) return;

  const quad = GPU ? historyQuad(source) : copy;
  const uniforms = quad.material.uniforms;
  uniforms.colorMap.value = source.texture;
  uniforms.depthMap.value = source.depthTexture;
  uniforms.clipRange.value.set(camera.near, 1 - camera.near / camera.far);

  const oldTarget = renderer.getRenderTarget();
  const oldAutoClear = renderer.autoClear;
  try {
    renderer.autoClear = false;
    renderer.setRenderTarget(history);
    quad.render(renderer);
  } finally {
    renderer.autoClear = oldAutoClear;
    renderer.setRenderTarget(oldTarget);
  }

  if (warmup) {
    ready = false;
    return;
  }
  captureView.copy(camera.matrixWorldInverse);
  _lastCapPos.setFromMatrixPosition(camera.matrixWorld);
  const p = camera.projectionMatrix.elements;
  projection.value.set(p[0], p[5]);
}

export function carPaint(color, options = {}) {
  const material = new THREE.MeshPhysicalMaterial({
    color,
    metalness: options.metalness ?? 0.46,          // Rich color + metallic glint (0.72+ for silver/chrome)
    roughness: options.roughness ?? 0.14,          // Tight base flake lobe instead of broad satin fog
    clearcoat: options.clearcoat ?? 1.0,
    clearcoatRoughness: options.clearcoatRoughness ?? 0.065,
    side: options.side ?? THREE.FrontSide
  });

  material.customProgramCacheKey = () => 'carPaintSSR_v4';

  material.onBeforeRender = (_renderer, _scene, cam, geometry, object) => {
    if (cam !== activeCamera || visible) return;
    if (!object || !object.matrixWorld || object.isInstancedMesh || !geometry?.boundingSphere) {
      visible = true;
      return;
    }
    const bs = geometry.boundingSphere;
    _spherePos.copy(bs.center).applyMatrix4(object.matrixWorld);
    const maxDist = MAX_SSR_DIST + bs.radius * object.matrixWorld.getMaxScaleOnAxis();
    if (_spherePos.distanceToSquared(_camPos) <= maxDist * maxDist) visible = true;
  };

  if (GPU) {
    addMaterialEffect(material, carReflections, 'carPaint');
    return material;
  }

  material.onBeforeCompile = shader => {
    Object.assign(shader.uniforms, {
      carScene: sceneMap,
      carHistorySize: historySize,
      carProjection: projection,
      carNear: nearClip,
      carView: previousView
    });

    shader.fragmentShader = `
      uniform sampler2D carScene;
      uniform vec2 carHistorySize;
      uniform vec2 carProjection;
      uniform float carNear;
      uniform mat4 carView;
    ` + shader.fragmentShader
      // Subtle candy-coat deepening only near extreme silhouettes (never crushes the hood face).
      .replace('#include <lights_physical_fragment>', `
        float carEdge = smoothstep(0.0, 0.35, clamp(dot(normal, normalize(vViewPosition)), 0., 1.));
        diffuseColor.rgb = mix(diffuseColor.rgb * (.78 + .22 * diffuseColor.rgb), diffuseColor.rgb, carEdge);
        #include <lights_physical_fragment>
      `)
      .replace('#include <lights_fragment_maps>', `
        #include <lights_fragment_maps>
        #if defined( USE_ENVMAP ) && defined( RE_IndirectSpecular ) && defined( USE_CLEARCOAT )
          // The sky probe is already HDR. Let ACES roll off the sun instead
          // of expanding bright reflections a second time on the clear coat.
          if (carProjection.x > 0. && vViewPosition.z < ${MAX_SSR_DIST}.) {
            float carNoV = clamp(dot(geometryClearcoatNormal, geometryViewDir), 0., 1.);
            if (carNoV < .95) {
              vec3 origin = (carView * vec4(geometryPosition, 1.)).xyz;
              vec3 ray = mat3(carView) * reflect(-geometryViewDir, geometryClearcoatNormal);
              float distFade = 1. - smoothstep(18., ${MAX_SSR_DIST}., vViewPosition.z);
              float angleFade = 1. - smoothstep(.75, .95, carNoV);
              float prevStride = 0.;
              float prevGap = 1.;
              float stride = 1.0;

              for (int i = 0; i < 4; ++i) {
                vec3 samplePos = origin + ray * stride;
                if (samplePos.z >= -carNear) break;
                vec2 uvCar = .5 - .5 * carProjection * samplePos.xy / samplePos.z;
                vec2 edge = min(uvCar, 1. - uvCar);
                float border = min(edge.x, edge.y);
                if (border <= 0.) break;

                ivec2 tc = clamp(ivec2(uvCar * carHistorySize), ivec2(0), ivec2(carHistorySize) - 1);
                float gap = texelFetch(carScene, tc, 0).a + samplePos.z;
                float tol = .45 + .25 * stride;

                if (abs(gap) < tol * .6 || (i > 0 && prevGap > 0. && gap <= 0. && -gap < tol * 2.2)) {
                  float bestStride = stride;
                  vec2 bestUv = uvCar;
                  float bestBorder = border;
                  float bestGap = gap;

                  if (i > 0 && prevGap > 0. && gap <= 0.) {
                    float midStride = .5 * (prevStride + stride);
                    vec3 midPos = origin + ray * midStride;
                    vec2 midUv = .5 - .5 * carProjection * midPos.xy / midPos.z;
                    vec2 midEdge = min(midUv, 1. - midUv);
                    float midBorder = min(midEdge.x, midEdge.y);
                    if (midBorder > 0. && midPos.z < -carNear) {
                      ivec2 mtc = clamp(ivec2(midUv * carHistorySize), ivec2(0), ivec2(carHistorySize) - 1);
                      float midGap = texelFetch(carScene, mtc, 0).a + midPos.z;
                      if (abs(midGap) < abs(bestGap)) {
                        bestStride = midStride;
                        bestUv = midUv;
                        bestBorder = midBorder;
                        bestGap = midGap;
                      }
                    }
                  }

                  float finalTol = .45 + .25 * bestStride;
                  float weight = (1. - smoothstep(.2 * finalTol, finalTol, abs(bestGap)))
                    * smoothstep(0., .09, bestBorder) * distFade * angleFade;
                  if (weight > .01) {
                    vec3 reflected = texture2D(carScene, bestUv).rgb;
                    clearcoatRadiance = mix(clearcoatRadiance, reflected, weight);
                    radiance = mix(radiance, reflected, weight * .42);
                  }
                  break;
                }
                prevStride = stride;
                prevGap = gap;
                stride *= 2.55;
              }
            }
          }
        #endif
      `);
  };

  return material;
}
let historyCopy;
function historyQuad(source) {
  if (!historyCopy) {
    const { texture, uniform, vec4 } = TSL;
    const colorMap = texture(source.texture), depthMap = texture(source.depthTexture);
    const clipRange = uniform(new THREE.Vector2());
    const m = new GPU.NodeMaterial();
    m.depthWrite = m.depthTest = m.fog = false;
    m.uniforms = { colorMap, depthMap, clipRange };
    const z = clipRange.x.div(depthMap.r.mul(clipRange.y).oneMinus().max(.00001)).min(60000);
    m.fragmentNode = vec4(colorMap.rgb.clamp(0, 64), z);
    historyCopy = new GPU.QuadMesh(m);
  }
  return historyCopy;
}

// March in the previous camera's space. History stores linear distance in
// alpha, so a ray crossing can be refined without sampling the main depth.
const tracePaint = /* wgsl */ `
fn tracePaint(tex: texture_2d<f32>, texSampler: sampler, proj: vec2f, clip: f32,
              view: mat4x4f, pos: vec3f, n: vec3f) -> vec4f {
  let dir = normalize(-pos);
  let facing = clamp(dot(n, dir), 0., 1.);
  if (proj.x <= 0. || -pos.z >= 32. || facing >= .95) { return vec4f(0.); }
  let origin = (view * vec4f(pos, 1.)).xyz;
  let ray = (view * vec4f(reflect(-dir, n), 0.)).xyz;
  let fade = (1. - smoothstep(18., 32., -pos.z)) * (1. - smoothstep(.75, .95, facing));
  let scale = proj * vec2f(-.5, .5);
  let size = vec2f(textureDimensions(tex));
  var prev = 0.;
  var oldGap = 1.;
  var stride = 1.;
  for (var i = 0; i < 4; i++) {
    let p = origin + ray * stride;
    if (p.z >= -clip) { break; }
    var coord = vec2f(.5) + scale * p.xy / p.z;
    let edge = min(coord, 1. - coord);
    var border = min(edge.x, edge.y);
    if (border <= 0.) { break; }
    var gap = textureLoad(tex, vec2i(coord * size), 0).a + p.z;
    let tol = .45 + .25 * stride;
    let crossed = i > 0 && oldGap > 0. && gap <= 0.;
    if (abs(gap) < tol * .6 || (crossed && -gap < tol * 2.2)) {
      if (crossed) {
        let mid = (prev + stride) * .5;
        let q = origin + ray * mid;
        let sampleUV = vec2f(.5) + scale * q.xy / q.z;
        let e = min(sampleUV, 1. - sampleUV);
        let b = min(e.x, e.y);
        if (b > 0. && q.z < -clip) {
          let delta = textureLoad(tex, vec2i(sampleUV * size), 0).a + q.z;
          if (abs(delta) < abs(gap)) { stride = mid; coord = sampleUV; border = b; gap = delta; }
        }
      }
      let limit = .45 + .25 * stride;
      let w = (1. - smoothstep(.2 * limit, limit, abs(gap))) * smoothstep(0., .09, border) * fade;
      if (w > .01) { return vec4f(textureSampleLevel(tex, texSampler, coord, 0.).rgb, w); }
      break;
    }
    prev = stride;
    oldGap = gap;
    stride *= 2.55;
  }
  return vec4f(0.);
}`;

function carReflections(m) {
  const { uniform, texture, wgslFn, positionView, positionViewDirection, clearcoatNormalView,
    normalView, mix, smoothstep, materialColor } = TSL;
  const edge = smoothstep(0, .35, normalView.dot(positionViewDirection).clamp());
  const base = materialColor.rgb;
  m.colorNode = mix(base.mul(base.mul(.22).add(.78)), base, edge);
  const setup = m.setupLightingModel;
  m.setupLightingModel = function(builder) {
    const model = setup.call(this, builder);
    const specular = model.indirectSpecular;
    model.indirectSpecular = function(b) {
      if (this.clearcoat) {
        const tex = texture(history.texture);
        const hit = wgslFn(tracePaint)(tex, tex, uniform(projection.value),
          uniform(.1).onRenderUpdate(() => nearClip.value), uniform(previousView.value),
          positionView, clearcoatNormalView).toVar();
        this.clearcoatRadiance.assign(mix(this.clearcoatRadiance, hit.rgb, hit.a));
        b.context.radiance.assign(mix(b.context.radiance, hit.rgb, hit.a.mul(.42)));
      }
      specular.call(this, b);
    };
    return model;
  };
}
