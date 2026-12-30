import * as THREE from 'three';

export const MAX_FLOW_PARTICLES = 500000;
const textureWidth = 1024, textureHeight = Math.ceil(MAX_FLOW_PARTICLES / textureWidth);
const samples = `
  precision highp sampler3D;
  uniform sampler3D field;
  uniform vec3 lower, upper;
  uniform ivec3 cells;
  vec3 velocity(vec3 p) { return texture(field, clamp((p - lower) / (upper - lower), 0.0, 1.0)).xyz; }
  bool wall(vec3 p) {
    ivec3 cell = clamp(ivec3(floor((p - lower) / (upper - lower) * vec3(cells))), ivec3(0), cells - 1);
    return texelFetch(field, cell, 0).w > 0.5;
  }
`;

const advance = `
  ${samples}
  uniform sampler2D lastPositions;
  uniform float motion, maxStride, cycle;
  uniform int amount;
  out vec4 paint;
  float random(vec2 p) {
    vec3 n = fract(vec3(p.xyx) * .1031);
    n += dot(n, n.yzx + 33.33);
    return fract((n.x + n.y) * n.z);
  }
  vec4 spawn(float key, float carry) {
    vec3 p = vec3(lower.x + .005 + max(0.0, carry) + random(vec2(key + 9.2, cycle)) * .036,
      mix(lower.y + .025, upper.y - .025, random(vec2(key, cycle))),
      mix(lower.z + .025, upper.z - .025, random(vec2(cycle + 51.47, key))));
    return vec4(p, fract(key * 1.636 + .3122));
  }
  void main() {
    ivec2 texel = ivec2(gl_FragCoord.xy);
    vec4 old = texelFetch(lastPositions, texel, 0);
    int number = texel.y * ${textureWidth} + texel.x;
    if (number >= amount) { paint = old; return; }
    vec3 p = old.xyz;
    float key = float(number) / 173.0 + old.w * 93.7;
    if (wall(p)) { paint = spawn(key, 0.0); return; }
    for (int sub = 0; sub < 3; sub++) {
      vec3 v = velocity(p);
      float t = min(motion / 3.0, maxStride / max(length(v), .001));
      vec3 next = p + velocity(p + .5 * t * v) * t;
      if (next.x >= upper.x) { paint = spawn(key, next.x - upper.x); return; }
      if (next.x < lower.x) { paint = spawn(key, 0.0); return; }
      next.yz = clamp(next.yz, lower.yz + .01, upper.yz - .01);
      if (!wall(next)) p = next;
      else {
        vec3 slide = vec3(p.x, next.yz);
        if (!wall(slide)) p = slide;
        slide = vec3(next.x, p.yz);
        if (!wall(slide)) p = slide;
      }
    }
    paint = vec4(p, old.w);
  }
`;

export function createLiquidTracers(renderer, domain) {
  const [nx, ny, nz] = domain.dimensions;
  const voxel = Math.min(...domain.max.map((value, axis) => (value - domain.min[axis]) / domain.dimensions[axis]));
  const data = new Float32Array(nx * ny * nz * 4);
  const field = new THREE.Data3DTexture(data, nx, ny, nz);
  field.format = THREE.RGBAFormat;
  field.type = THREE.FloatType;
  field.minFilter = field.magFilter = renderer.extensions.has('OES_texture_float_linear') ? THREE.LinearFilter : THREE.NearestFilter;
  field.unpackAlignment = 1;
  field.needsUpdate = true;
  const shared = { field: { value: field }, lower: { value: new THREE.Vector3(...domain.min) },
    upper: { value: new THREE.Vector3(...domain.max) }, cells: { value: new THREE.Vector3(nx, ny, nz) } };
  const seed = new Float32Array(textureWidth * textureHeight * 4);
  const initial = new THREE.DataTexture(seed, textureWidth, textureHeight, THREE.RGBAFormat, THREE.FloatType);
  const [dx, dy, dz] = domain.max.map((value, i) => (value - domain.min[i]) / domain.dimensions[i]);
  const supportsFloat = renderer.extensions.has('EXT_color_buffer_float');
  const options = { type: THREE.FloatType, depthBuffer: false, stencilBuffer: false, minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter };
  const targets = supportsFloat ? [0, 1].map(() => new THREE.WebGLRenderTarget(textureWidth, textureHeight, options)) : [];
  const step = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, vertexShader: 'void main() { gl_Position = vec4(position.xy, 0.0, 1.0); }',
    fragmentShader: advance, uniforms: { ...shared, amount: { value: 0 }, lastPositions: { value: initial },
      motion: { value: 0 }, maxStride: { value: voxel * .38 }, cycle: { value: 0 } }, depthTest: false, depthWrite: false });
  const compute = new THREE.Scene(), quad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), step);
  quad.frustumCulled = false;
  compute.add(quad);
  const camera = new THREE.Camera();
  const geometry = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(new Float32Array(MAX_FLOW_PARTICLES * 3), 3));
  geometry.setDrawRange(0, 0);
  const material = new THREE.ShaderMaterial({ glslVersion: THREE.GLSL3, transparent: true, depthWrite: false,
    uniforms: { ...shared, positions: { value: initial }, px: { value: 2.45 * renderer.getPixelRatio() }, inlet: { value: .45 } },
    vertexShader: `${samples}
      uniform sampler2D positions;
      uniform float px, inlet;
      out float tint, fade;
      void main() {
        vec3 p = texelFetch(positions, ivec2(gl_VertexID % ${textureWidth}, gl_VertexID / ${textureWidth}), 0).xyz;
        tint = clamp(length(velocity(p)) / max(.05, inlet) * .65, .05, 1.0);
        fade = smoothstep(0., .09, p.x - lower.x) * smoothstep(0., .09, upper.x - p.x);
        gl_PointSize = px;
        gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
      }`,
    fragmentShader: `in float tint, fade; out vec4 paint;
      void main() {
        vec3 color = mix(vec3(.045,.35,.60), vec3(.12,.76,.93), tint);
        float coverage = 1.0 - smoothstep(.19, .5, length(gl_PointCoord - .5));
        paint = vec4(color, coverage * fade * .56);
      }`,
  });
  const mesh = new THREE.Points(geometry, material);
  mesh.frustumCulled = false; mesh.renderOrder = 5;
  let visible = initial, next = 0, fieldReady = false, bound = .45;
  return {
    mesh, supportsFloat,
    resize(count) { geometry.setDrawRange(0, count); step.uniforms.amount.value = count; },
    reset(mask) {
      visible = initial; next = 0; fieldReady = false;
      material.uniforms.positions.value = initial;
      const fluidCells = [];
      for (let i = 0; i < mask.length; i++) {
        data.fill(0, i * 4, i * 4 + 3);
        data[i * 4 + 3] = mask[i];
        if (!mask[i]) fluidCells.push(i);
      }
      for (let i = 0; i < seed.length; i += 4) {
        const cell = fluidCells[Math.floor(Math.random() * fluidCells.length)] ?? 0;
        seed[i] = domain.min[0] + (cell % nx + Math.random()) * dx;
        seed[i + 1] = domain.min[1] + (Math.floor(cell / nx) % ny + Math.random()) * dy;
        seed[i + 2] = domain.min[2] + (Math.floor(cell / (nx * ny)) + Math.random()) * dz;
        seed[i + 3] = Math.random();
      }
      initial.needsUpdate = true;
      field.needsUpdate = true;
    },
    update({ u, v, w }, inlet) {
      let peak = inlet;
      const shift = fieldReady ? .60 : 1;
      for (let i = 0; i < u.length; i++) {
        const index = i * 4;
        data[index] += (u[i] - data[index]) * shift;
        data[index + 1] += (v[i] - data[index + 1]) * shift;
        data[index + 2] += (w[i] - data[index + 2]) * shift;
        peak = Math.max(peak, Math.hypot(data[index], data[index + 1], data[index + 2]));
      }
      fieldReady = true; bound = peak; field.needsUpdate = true;
      material.uniforms.inlet.value = inlet;
    },
    advance(seconds, metres) {
      if (!fieldReady || !supportsFloat) return;
      const target = targets[next];
      step.uniforms.lastPositions.value = visible;
      step.uniforms.cycle.value = (step.uniforms.cycle.value + .01) % 80;
      const speed = Math.min(.32 / metres, 4.8 / Math.max(bound, .05));
      step.uniforms.motion.value = Math.min(seconds, .05) * speed;
      const previous = renderer.getRenderTarget();
      renderer.setRenderTarget(target); renderer.render(compute, camera); renderer.setRenderTarget(previous);
      visible = target.texture; next = 1 - next;
      material.uniforms.positions.value = visible;
    },
  };
}
