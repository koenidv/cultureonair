import * as THREE from 'three'

/** GLSL shared between materials. */

/** Mountains get their small and big ridges within these distances of the camera. */
const CRAGS = 260
export const FAR_CRAGS = 1300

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

/**
 * The height map has one sample per 1.2 world units, too coarse to look at from nearby. This carves ridges and gullies
 * into the mountains on top of it. Everything that touches the ground uses the same function, so trees and borders stay put.
 * `p` is a point on the unit sphere times RADIUS, `h` the height from the map, both in world units.
 */
export const crags = /* glsl */ `
precision highp sampler3D;
uniform sampler3D uSlopes;
// Smooth noise as xyz: slope, w: value, minus its middle. One fetch where comparing neighbours would take three.
vec4 slopes(vec3 p){ return (textureLod(uSlopes, p/16., 0.)*255.-128.)*vec4(vec3(4./127.), 1./254.); }
// w: height, xyz: its slope. Averages out near zero, so fading it does not lift or sink the ground.
vec4 ridges(vec3 p, vec2 left){
  vec4 a = slopes(p*.21), b = left.y > 0. ? slopes(p*.47+5.) : vec4(0.);
  return vec4(-2.6*.21*left.x*a.xyz*clamp(a.w*40.,-1.,1.) - 1.1*.47*left.y*b.xyz*clamp(b.w*40.,-1.,1.),
    left.x*(.42-2.6*abs(a.w)) + left.y*(.18-1.1*abs(b.w)));
}
float rugged(float h){ return smoothstep(1.5, 5., h); }
/** How much of both is left at a distance. The long range is on purpose: nothing should change at once when climbing. */
vec2 carved(float d){ return vec2(smoothstep(${FAR_CRAGS.toFixed(1)}, 200., d), smoothstep(${CRAGS.toFixed(1)}, 90., d)); }
float carve(vec3 p, float h, float d){
  float k = rugged(h);
  return k > 0. && d < ${FAR_CRAGS.toFixed(1)} ? k*ridges(p, carved(d)).w*1.5 : 0.;
}`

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

let slopeVolume: THREE.Data3DTexture | undefined
/** 16 tiling cells of smooth noise with 4 samples each, stored with their slopes. See crags. */
export function slopeTexture() {
  if (slopeVolume) return slopeVolume
  const CELLS = 16, N = 64, grid = new Float32Array(CELLS ** 3), data = new Uint8Array(N ** 3 * 4)
  let s = 7
  for (let i = 0; i < grid.length; i++) grid[i] = ((s = Math.imul(s, 1664525) + 1013904223 | 0) >>> 8) / 2 ** 24
  const at = (x: number, y: number, z: number) => grid[((z % CELLS) * CELLS + (y % CELLS)) * CELLS + (x % CELLS)]
  // position in the cell, blend weight and its derivative for each of the samples
  const steps = Array.from({ length: N }, (_, i) => {
    const t = ((i + 0.5) / N) * CELLS, c = Math.floor(t), f = t - c
    return { c, w: f * f * (3 - 2 * f), d: 6 * f * (1 - f) }
  })
  let o = 0
  for (const z of steps) for (const y of steps) for (const x of steps) {
    let v = 0, dx = 0, dy = 0, dz = 0
    for (let k = 0; k < 8; k++) {
      const i = k & 1, j = (k >> 1) & 1, l = k >> 2, h = at(x.c + i, y.c + j, z.c + l)
      const a = i ? x.w : 1 - x.w, b = j ? y.w : 1 - y.w, c = l ? z.w : 1 - z.w
      v += h * a * b * c
      dx += h * (i ? x.d : -x.d) * b * c
      dy += h * (j ? y.d : -y.d) * a * c
      dz += h * (l ? z.d : -z.d) * a * b
    }
    for (const g of [dx, dy, dz]) data[o++] = Math.min(255, Math.max(0, Math.round(128 + (g / 4) * 127)))
    data[o++] = Math.round(128 + (v - 0.5) * 254)
  }
  const t = new THREE.Data3DTexture(data, N, N, N)
  t.wrapS = t.wrapT = t.wrapR = THREE.RepeatWrapping
  t.minFilter = t.magFilter = THREE.LinearFilter
  t.needsUpdate = true
  return (slopeVolume = t)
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
