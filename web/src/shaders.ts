/** GLSL shared between materials. */

export const noise = /* glsl */ `
float hash(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p, p.yxz+33.33); return fract((p.x+p.y)*p.z); }
float vnoise(vec3 p){
  vec3 i = floor(p), f = fract(p); f = f*f*(3.-2.*f);
  return mix(mix(mix(hash(i),hash(i+vec3(1,0,0)),f.x),mix(hash(i+vec3(0,1,0)),hash(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash(i+vec3(0,0,1)),hash(i+vec3(1,0,1)),f.x),mix(hash(i+vec3(0,1,1)),hash(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ return vnoise(p)*.6 + vnoise(p*2.13+7.)*.28 + vnoise(p*4.31+3.)*.12; }
`

/** Everything in this file works in display-space colour, which keeps the palette exactly as picked. */
export const atmosphere = /* glsl */ `
const vec3 HAZE = vec3(.70,.90,1.);
vec3 aerial(vec3 col, vec3 pos, vec3 cam, float amount){
  vec3 v = cam-pos; float d = length(v); v /= d;
  float rim = 1.-max(dot(normalize(pos), v), 0.);
  float haze = smoothstep(180., 780., d)*.34*smoothstep(1500.,700.,d) + pow(rim, 3.2)*.62;
  return mix(col, HAZE, clamp(haze*amount, 0., .88));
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
