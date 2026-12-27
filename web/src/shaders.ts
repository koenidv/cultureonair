import * as THREE from 'three'

/** GLSL shared between materials. */

/**
 * Value noise that is looked up instead of computed: a small tiling volume of random numbers, blended by the texture unit.
 * One fetch replaces eight hashes. Each channel is independent, so noise4 gives four fields for the price of one.
 */
export const noise = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uNoise;
vec4 noise4(vec3 p){ vec3 i = floor(p), f = p-i; return textureLod(uNoise, (i+f*f*(3.-2.*f)+.5)/64., 0.); }
float vnoise(vec3 p){ return noise4(p).r; }
#ifdef LITE
float fbm(vec3 p){ return vnoise(p)*.66 + vnoise(p*2.13+7.)*.34; }
#else
float fbm(vec3 p){ return vnoise(p)*.6 + vnoise(p*2.13+7.)*.28 + vnoise(p*4.31+3.)*.12; }
#endif
`

export function noiseTexture() {
  const N = 64, data = new Uint8Array(N ** 3 * 4)
  let s = 1
  for (let i = 0; i < data.length; i++) data[i] = (s = Math.imul(s, 1664525) + 1013904223 | 0) >>> 24
  const t = new THREE.Data3DTexture(data, N, N, N)
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return t
}

/** Everything in this file works in display-space colour, which keeps the palette exactly as picked. */
export const atmosphere = /* glsl */ `
const vec3 HAZE = vec3(.70,.90,1.);
vec3 aerial(vec3 col, vec3 pos, vec3 cam, float amount){
  vec3 v = cam-pos; float d = length(v); v /= d;
  float rim = 1.-max(dot(normalize(pos), v), 0.);
  float haze = smoothstep(180., 780., d)*.34*smoothstep(1500.,700.,d) + pow(rim, 3.2)*.62;
  col = mix(col, HAZE, clamp(haze*amount, 0., .88));
  // a little film grain in the distance, where models and textures get simpler
  float grain = fract(52.9829189*fract(dot(gl_FragCoord.xy, vec2(.06711056,.00583715))))-.5;
  return col + grain*.035*smoothstep(420., 800., d)*smoothstep(1500., 800., d);
}
vec3 aerial(vec3 col, vec3 pos, vec3 cam){ return aerial(col, pos, cam, 1.); }
`

/** Soft vinyl-toy shading: wrapped light, cool shadows, sky bounce and a rim. */
export const toy = /* glsl */ `
vec3 toyShade(vec3 base, vec3 n, vec3 v, vec3 up, vec3 sun, float gloss){
  float d = dot(n, sun);
  float lit = smoothstep(-.35, .75, d);
  vec3 col = base*mix(vec3(.68,.70,.88), vec3(1.08,1.05,.99), lit);
  col += base*vec3(.10,.14,.20)*max(dot(n, up), 0.);
  float rim = pow(1.-max(dot(n, v), 0.), 3.);
  col += vec3(.55,.75,1.)*rim*.28*(.4+.6*max(dot(n,up),0.));
  float s = max(dot(n, normalize(sun+v)), 0.);
  col += gloss*(smoothstep(.955,.985,s)*.55 + pow(s, 14.)*.18);
  return col;
}
`
