// Three uses a single uniform diameter for PointsMaterial. The extra attribute
// lets a marker grow between the lead and the cutaway without another draw call.
export function usePointSizeAttribute(material) {
  const compile = material.onBeforeCompile;
  const cacheKey = material.customProgramCacheKey();
  material.onBeforeCompile = function (shader, renderer) {
    compile.call(this, shader, renderer);
    shader.vertexShader = `attribute float pointSizeScale;\n${shader.vertexShader}`.replace(
      'gl_PointSize = size;', 'gl_PointSize = size * pointSizeScale;',
    );
  };
  material.customProgramCacheKey = () => `${cacheKey}-per-marker-size`;
}
