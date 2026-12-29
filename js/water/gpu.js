import * as THREE from 'three';
import { GPU, TSL } from '../gpu.js';
import { compile } from '../../vendor/glsl-to-wgsl.js';

export const WaterTarget = GPU ? GPU.RenderTarget : THREE.WebGLRenderTarget;

export function canUseHalfFloatRT(renderer) {
  return !!renderer && (GPU !== null || renderer.extensions?.has('EXT_color_buffer_float') ||
    renderer.extensions?.has('EXT_color_buffer_half_float'));
}

// WebGPU supports RG32Float and RGBA16Float render attachments natively.
// Only WebGL needs to probe the active driver for framebuffer support.
export function checkFboComplete(renderer, rt) {
  if (GPU) return true;
  const gl = renderer.getContext();
  const prev = renderer.getRenderTarget();
  try {
    renderer.setRenderTarget(rt);
    return gl.checkFramebufferStatus(gl.FRAMEBUFFER) === gl.FRAMEBUFFER_COMPLETE;
  } finally {
    renderer.setRenderTarget(prev);
  }
}

// Keep FFT and wake texture row zero aligned with the simulation's origin.
export const PASS_VERTEX_SHADER = `
varying vec2 vUv;
void main() {
  vUv = uv;
#ifdef WEBGPU
  vUv.y = 1.0 - vUv.y;
#endif
  gl_Position = vec4(position.xy, 0.0, 1.0);
}
`;

// Keep a single source for the spectral simulation, buoyancy equations and
// optics. glsl-to-wgsl 0.2.0 compiles the shader bodies once per variant.
// Three supplies the actual WGSL entry points, uniforms, and bind groups.
const programs = new Map();

function translate(source, vertex, defines) {
  const key = vertex + defines + source;
  if (programs.has(key)) return programs.get(key);
  const attrs = {};
  const varyings = {};
  let prefix = defines + '\nout vec4 waterResult;\n';
  const inputs = {
    modelMatrix:'mat4', modelViewMatrix:'mat4', viewMatrix:'mat4',
    projectionMatrix:'mat4', cameraPosition:'vec3', waterFront:'bool'
  };
  if (vertex) Object.assign(attrs, {position:'vec3', normal:'vec3', color:'vec3', uv:'vec2'});
  source = source
    .replace(/\/\/[^\n]*/g, '')
    .replace(/#include\s*<(?:tonemapping|colorspace)_fragment>/g, '')
    .replace(/\b(gl_Position|gl_FragColor)\b/g, 'waterResult')
    .replace(/\bgl_FrontFacing\b/g, 'waterFront')
    .replace(/\btexture2D\b/g, 'texture')
    .replace(/\battribute\s+(\w+)\s+(\w+);/g, (_, type, name) => {
      attrs[name] = type;
      return '';
    })
    .replace(/\bvarying\s+(\w+)\s+(\w+);/g, (_, type, name) => {
      varyings[name] = type;
      return type + ' ' + name + ';';
    });
  for (const [name, type] of Object.entries({...inputs, ...attrs})) {
    if (name === 'uv' && /\bvec2\s+uv\b/.test(source)) continue;
    if (new RegExp('\\b' + name + '\\b').test(source)) prefix += 'uniform ' + type + ' ' + name + ';\n';
  }
  const {wgsl, textures, uniforms} = compile(prefix + source, {uniforms:'bind', flipY:false});
  // Only use the translated functions and their private variables, never
  // the compiler's standalone fullscreen shader or its Shadertoy bindings.
  const body = wgsl.slice(wgsl.indexOf('var<private> st__fragCoord'), wgsl.indexOf('@fragment'))
    .replace(/^@group.*$/gm, '')
    .replace(/struct st__(Out|P) \{[^}]*\}/g, '');
  const program = {body, textures, uniforms, attrs, varyings, vertex, fragCoord: source.includes('gl_FragCoord')};
  programs.set(key, program);
  return program;
}

const captures = new Set(['uRefractionTex', 'uReflectionTex', 'uRefractionDepth', 'uReflectionDepth', 'uShadowMap']);
const exact = new Set(['uSpecFwd', 'uSpecRev', 'uInput']);

function bindTexture(code, name, node, builder, vertex) {
  // The Stockham butterflies require unfiltered, full-precision complex
  // samples. Depth is read as a scalar, even for the sun comparison map.
  const load = exact.has(name) || node.value.isDepthTexture;
  if (!load) builder.addSamplerNode(node);
  const id = node.build(builder, 'property');
  const sampler = id + '_sampler';
  const uv = captures.has(name) ? 'vec2f(p.x, 1.0 - p.y)' : 'p';
  let read;
  if (load) {
    read = 'textureLoad(' + id + ', vec2i(' + uv + ' * vec2f(textureDimensions(' + id + '))), 0)';
    if (node.value.isDepthTexture) read = 'vec4f(' + read + ')';
  } else if (vertex) {
    read = 'textureSampleLevel(' + id + ', ' + sampler + ', p, 0.0)';
  } else {
    read = 'textureSample(' + id + ', ' + sampler + ', ' + uv + ')';
  }
  const pair = 'u_' + name + ', st__s_' + name + ', ';
  const fn = 'waterRead_' + name;
  return 'fn ' + fn + '(p: vec2f) -> vec4f { return ' + read + '; }\n' + code
    .replaceAll('textureSample(' + pair, fn + '(')
    .replaceAll('textureSampleBias(' + pair, 'textureSampleBias(' + id + ', ' + sampler + ', ');
}

function shaderStage(program, uniforms, varyings) {
  const {vertex, attrs} = program;
  const builtin = {
    modelMatrix: TSL.modelWorldMatrix, viewMatrix: TSL.cameraViewMatrix,
    modelViewMatrix: TSL.modelViewMatrix, projectionMatrix: TSL.cameraProjectionMatrix,
    cameraPosition: TSL.cameraPosition, waterFront: TSL.frontFacing
  };
  return new class extends GPU.Node {
    constructor() { super('vec4'); }

    setup(builder) {
      const nodes = builder.getNodeProperties(this);
      for (const {name, type, arrayLength} of program.uniforms) {
        if (attrs[name]) nodes[name] = TSL.attribute(name, type);
        else if (builtin[name]) nodes[name] = builtin[name];
        else if (arrayLength) {
          for (let i=0; i<arrayLength; i++) nodes[name+i] = TSL.uniform(uniforms[name].value[i], type);
        } else {
          const entry = uniforms[name];
          nodes[name] = TSL.uniform(entry.value).onRenderUpdate(() => entry.value);
        }
      }
      for (const {name} of program.textures) {
        const entry = uniforms[name];
        // Several empty slots initially share the same dummy image. Track
        // updates per binding, since wave and depth targets swap independently.
        const node = TSL.texture(entry.value, TSL.vec2(0)).onObjectUpdate(() => entry.value);
        node.mergeable = false;
        nodes[name] = node;
      }
      Object.assign(nodes, varyings);
    }

    generate(builder) {
      const nodes = builder.getNodeProperties(this);
      let code = program.body;
      for (const {name} of program.textures) code = bindTexture(code, name, nodes[name], builder, vertex);
      TSL.wgsl(code).build(builder, 'void');
      const line = s => builder.addLineFlowCode(s, this);
      for (const {name, type, arrayLength} of program.uniforms) {
        if (arrayLength) {
          for (let i=0; i<arrayLength; i++) line('u_' + name + '[' + i + '] = ' + nodes[name+i].build(builder, type));
        } else {
          line('u_' + name + ' = ' + nodes[name].build(builder, type));
        }
      }
      if (!vertex) {
        if (program.fragCoord) line('st__fragCoord = ' + builder.getBuiltin('position', 'fragCoord', 'vec4<f32>'));
        for (const name of Object.keys(varyings)) line('u_' + name + ' = ' + nodes[name].build(builder));
      }
      line('u_main()');
      if (vertex) {
        for (const name of Object.keys(varyings)) line(nodes[name].build(builder) + ' = u_' + name);
      }
      return 'u_waterResult';
    }
  }();
}

export function shaderMaterial(options) {
  if (!GPU) return new THREE.ShaderMaterial(options);
  const {vertexShader, fragmentShader, uniforms, defines = {}, ...settings} = options;
  const macros = '#define WEBGPU 1\n' + Object.keys(defines).map(k => '#define ' + k + ' ' + defines[k] + '\n').join('') +
    (settings.vertexColors ? '#define USE_COLOR 1\n' : '');
  const vert = translate(vertexShader, true, macros);
  const frag = translate(fragmentShader, false, macros);
  const varyings = {};
  for (const [name, type] of Object.entries(frag.varyings)) varyings[name] = TSL.varyingProperty(type, 'water_' + name);
  const material = new GPU.NodeMaterial();
  material.setValues({fog:false, forceSinglePass:true, ...settings});
  material.uniforms = uniforms;
  material.vertexNode = shaderStage(vert, uniforms, varyings);
  material.fragmentNode = shaderStage(frag, uniforms, varyings);
  return material;
}
