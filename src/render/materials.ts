import * as THREE from 'three';

/** Rumore, trama e rilievo calcolati in coordinate oggetto: nitidi da vicino, senza texture né UV. */
const LIB = /* glsl */ `
varying vec3 vObj; varying vec3 vObjN;
float hash3(vec3 p){ p = fract(p * .3183099 + .1); p *= 17.; return fract(p.x * p.y * p.z * (p.x + p.y + p.z)); }
float vnoise(vec3 x){ vec3 i = floor(x), f = fract(x); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash3(i), hash3(i+vec3(1,0,0)), f.x), mix(hash3(i+vec3(0,1,0)), hash3(i+vec3(1,1,0)), f.x), f.y),
             mix(mix(hash3(i+vec3(0,0,1)), hash3(i+vec3(1,0,1)), f.x), mix(hash3(i+vec3(0,1,1)), hash3(i+vec3(1,1,1)), f.x), f.y), f.z); }
vec2 planar(){ vec3 n = abs(vObjN); return n.x > n.y && n.x > n.z ? vObj.zy : (n.y > n.z ? vObj.xz : vObj.xy); }
// Carbonio twill 2x2: 1 sul filo di trama, 0 sull'ordito; sfuma prima di creare moiré
float twill(vec2 p, float cells){ p *= cells; float w = max(fwidth(p.x), fwidth(p.y)); vec2 c = floor(p);
  return mix(step(mod(c.x + c.y, 4.), 1.5), .5, smoothstep(.35, .9, w)); }
float edge(float d){ float w = fwidth(d) + 1e-5; return clamp(d / w + .5, 0., 1.); }
`;

export interface Detail {
  /** Modifica `diffuseColor.rgb`; può scrivere `rough` e `clear` (moltiplicatori). */
  color?: string;
  /** Espressione dell'altezza in metri, per il rilievo. */
  bump?: string;
  uniforms?: Record<string, THREE.IUniform>;
  header?: string;
}

export function withDetail<T extends THREE.MeshStandardMaterial>(mat: T, d: Detail): T {
  mat.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, d.uniforms);
    s.vertexShader = s.vertexShader
      .replace('#include <common>', '#include <common>\nvarying vec3 vObj; varying vec3 vObjN;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\nvObj = position; vObjN = normal;');
    let f = s.fragmentShader
      .replace('#include <common>', `#include <common>\n${LIB}\n${d.header ?? ''}`)
      .replace('#include <color_fragment>', `#include <color_fragment>\nfloat rough = 1.; float clear = 1.;\n${d.color ?? ''}`)
      .replace('#include <roughnessmap_fragment>', '#include <roughnessmap_fragment>\nroughnessFactor *= rough;');
    if (d.bump)
      f = f.replace(
        '#include <normal_fragment_maps>',
        `#include <normal_fragment_maps>
        { float hgt = ${d.bump};
          vec3 sx = dFdx(-vViewPosition), sy = dFdy(-vViewPosition);
          vec3 r1 = cross(sy, normal), r2 = cross(normal, sx); float det = dot(sx, r1);
          normal = normalize(abs(det) * normal - sign(det) * (dFdx(hgt) * r1 + dFdy(hgt) * r2)); }`,
      );
    if (mat instanceof THREE.MeshPhysicalMaterial)
      f = f.replace('#include <lights_physical_fragment>', '#include <lights_physical_fragment>\n#ifdef USE_CLEARCOAT\nmaterial.clearcoat *= clear;\n#endif');
    s.fragmentShader = f;
  };
  mat.customProgramCacheKey = () => (d.color ?? '') + (d.bump ?? '') + (d.header ?? '');
  return mat;
}

export const carbon = (cells = 220, clearcoat = 0.7): THREE.MeshPhysicalMaterial =>
  withDetail(new THREE.MeshPhysicalMaterial({ color: '#1a1b1e', roughness: 0.46, metalness: 0.35, clearcoat, clearcoatRoughness: 0.14 }), {
    color: `{ float t = twill(planar(), ${cells.toFixed(1)}); diffuseColor.rgb *= .62 + .85 * t; rough = .82 + .4 * t; }`,
  });
