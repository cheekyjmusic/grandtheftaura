import * as THREE from 'three';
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

const copy = new FullScreenQuad(new THREE.ShaderMaterial({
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

export function captureCarPaint(renderer, camera, source) {
  if (!capsChecked) {
    capsChecked = true;
    ssrSupported = renderer.capabilities.isWebGL2 && (
      renderer.extensions.has('EXT_color_buffer_float') ||
      renderer.extensions.has('EXT_color_buffer_half_float')
    );
  }

  ready = ssrSupported && visible && !!source.depthTexture;
  if (!ready) return;

  const uniforms = copy.material.uniforms;
  uniforms.colorMap.value = source.texture;
  uniforms.depthMap.value = source.depthTexture;
  uniforms.clipRange.value.set(camera.near, 1 - camera.near / camera.far);

  const oldTarget = renderer.getRenderTarget();
  const oldAutoClear = renderer.autoClear;
  try {
    renderer.autoClear = false;
    renderer.setRenderTarget(history);
    copy.render(renderer);
  } finally {
    renderer.autoClear = oldAutoClear;
    renderer.setRenderTarget(oldTarget);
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
    clearcoatRoughness: options.clearcoatRoughness ?? 0.025,
    side: options.side ?? THREE.FrontSide
  });

  material.customProgramCacheKey = () => 'carPaintSSR_v3';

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
          // Expand LDR cubemap sky/horizon peaks into crisp HDR reflections while keeping darks deep.
          // Runs before SSR so real linear scene hits are not over-boosted.
          float coatPeak = max(clearcoatRadiance.r, max(clearcoatRadiance.g, clearcoatRadiance.b));
          clearcoatRadiance *= 1.15 + 2.25 * smoothstep(0.38, 1.25, coatPeak);
          float radPeak = max(radiance.r, max(radiance.g, radiance.b));
          radiance *= 1.05 + 0.95 * smoothstep(0.45, 1.35, radPeak);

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