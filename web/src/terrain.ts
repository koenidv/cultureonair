import * as THREE from 'three'
import { chunkOf, CHUNKS, ChunkGrid, FACES, HEIGHT_MAX, RADIUS, shared, toDirection } from './world'
import { atmosphere, noise, noiseTexture } from './shaders'
import type { CountryMap } from './countries'

/** Chunks closer than `distance` get `cells`² quads. */
const LODS = [
  { distance: 430, cells: 64 },
  { distance: 760, cells: 36 },
  { distance: Infinity, cells: 12 },
]
const RING_TIME = 1.6

const vertexShader = /* glsl */ `
in vec3 aGrid;                     // u, v in 0..1 and skirt flag
in vec3 aN, aU, aV; in vec3 aCell; // face axes; u0, v0, size
uniform sampler2D uShape;
out vec3 vPos;
const float QPI = .7853981634, PI = 3.14159265359;
void main(){
  vec2 q = tan((aCell.xy + aGrid.xy*aCell.z)*QPI);
  vec3 dir = normalize(aN + aU*q.x + aV*q.y);
  vec2 uv = vec2(atan(dir.x, dir.z)/(2.*PI)+.5, asin(clamp(dir.y,-1.,1.))/PI+.5);
  float g = max(textureLod(uShape, uv, 0.).g*2.-1., 0.);
  vec3 p = dir*(${RADIUS.toFixed(1)} + g*g*${HEIGHT_MAX.toFixed(1)} - aGrid.z*5.);
  vPos = p;
  gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
}`

const fragmentShader = /* glsl */ `
precision highp float;
precision highp usampler2D;
in vec3 vPos;
out vec4 outColor;
uniform sampler2D uColor, uShape, uRelief;
uniform usampler2D uCountries;
uniform vec3 uSun, uPlayer;
uniform float uTime, uPulse, uAltitude, uSignal;
uniform uint uSelected;
const float PI = 3.14159265359;
const float DEG = ${((RADIUS * Math.PI) / 180).toFixed(5)}; // world units per degree
${noise}
${atmosphere}

// 1 inside the tuned country, filtered by hand because ids cannot be interpolated
float tuned(vec2 uv){
  vec2 size = vec2(textureSize(uCountries,0));
  vec2 p = uv*size-.5; vec2 f = fract(p); ivec2 i = ivec2(floor(p)), s = ivec2(size);
  #define ID(o) float(texelFetch(uCountries, ivec2((i.x+o.x+s.x)%s.x, clamp(i.y+o.y,0,s.y-1)), 0).r==uSelected)
  return mix(mix(ID(ivec2(0,0)),ID(ivec2(1,0)),f.x), mix(ID(ivec2(0,1)),ID(ivec2(1,1)),f.x), f.y);
}

void main(){
  vec3 dir = normalize(vPos);
  vec3 p = dir*${RADIUS.toFixed(1)};
  float dist = distance(cameraPosition, vPos);

  // Equirectangular lookup; choosing the smoother of two longitudes hides the date-line seam.
  float lon = atan(dir.x, dir.z)/(2.*PI);
  vec2 uv = vec2(lon+.5, asin(clamp(dir.y,-1.,1.))/PI+.5);
  float alt = fract(uv.x+.5);
  vec2 gx = vec2(dFdx(uv.x), dFdx(alt)), gy = vec2(dFdy(uv.x), dFdy(alt));
  vec2 dx = vec2(abs(gx.x)<abs(gx.y)?gx.x:gx.y, dFdx(uv.y));
  vec2 dy = vec2(abs(gy.x)<abs(gy.y)?gy.x:gy.y, dFdy(uv.y));
  float soft = 1.+1.2*smoothstep(520., 950., dist)*smoothstep(1500., 800., dist); // distant ground is read from blurrier mip levels
  vec3 shape = textureGrad(uShape, uv, dx, dy).rgb;
  vec3 relief = textureGrad(uRelief, uv, dx*soft, dy*soft).rgb;
  vec3 land = textureGrad(uColor, uv, dx*soft, dy*soft).rgb;

  float px = length(fwidth(p));                     // world units per pixel
  float near = smoothstep(2.2, .5, px);             // fade fine detail with distance
  float coast = (shape.r*2.-1.)*1.5*DEG;            // signed distance to shore in units
  if (near > 0.) coast += (vnoise(p*.55)-.5)*1.3*near + (vnoise(p*1.9)-.5)*.4*near;
  float aa = max(px*.8, .06);

  vec3 up = dir;
  vec3 east = normalize(vec3(dir.z, 0., -dir.x)+vec3(1e-5,0.,0.));
  vec3 north = cross(dir, east);

  float n1 = fbm(p*.085);
  vec3 lit = vec3(0.), sea = vec3(0.);

  // ---- land ----
  if (coast > -aa) {
  float n2 = vnoise(p*.42);
  vec3 ground = land;
  float patchy = smoothstep(.50-aa*.02, .53+aa*.02, n1);
  ground *= mix(.972, 1.03, patchy);                                   // big painterly patches
  ground *= 1. + (smoothstep(.62,.66,n2)*.05 - smoothstep(.36,.32,n2)*.04)*near; // small dabs
  float ice = smoothstep(.9,.97, min(land.r, land.b));
  ground = mix(ground, ground*vec3(.77,.86,.82), relief.b*.55*(1.-near*.45));    // woodland floor
  vec2 slope = (relief.rg*255.-127.5)/127.5;
  slope *= step(.012, length(slope));
  vec3 n = normalize(east*slope.x*1.35 + north*slope.y*1.35 + up*sqrt(max(1.-dot(slope,slope),.05)));
  float beach = smoothstep(2.1+aa, 2.1-aa, coast + (n2-.5)*1.4);
  ground = mix(ground, mix(vec3(1.,.925,.72), vec3(.93,.97,1.), ice), beach*smoothstep(8.,1.5,px));
  float wet = smoothstep(.75+aa,.75-aa,coast)*near;
  ground = mix(ground, ground*vec3(.90,.86,.82), wet);

  float d = dot(n, uSun);
  float flatD = dot(up, uSun);
  float relative = d-flatD;                                             // hillshade against level ground
  lit = ground*mix(vec3(.60,.62,.86), vec3(1.), smoothstep(-.62,-.02,relative));
  lit *= 1.+max(relative,0.)*.38;

  // ---- the tuned country is lit a touch brighter, its outline is drawn by borders.ts ----
  if (uSelected > 0u) lit = mix(lit, lit*1.05+vec3(.045,.032,0.), tuned(uv)*(1.-ice));
  }

  // ---- sea ----
  if (coast < aa) {
  float depth = max(-(shape.g*2.-1.), 0.);
  float off = -coast;
  float shelf = 1.-exp(-off*.11);
  float t = clamp(depth*.9*shelf + shelf*.18 + (n1-.5)*.07, 0., 1.);
  sea = mix(vec3(.55,.95,.90), vec3(.25,.80,.92), smoothstep(0.,.20,t));
  sea = mix(sea, vec3(.13,.60,.90), smoothstep(.16,.46,t));
  sea = mix(sea, vec3(.12,.42,.80), smoothstep(.46,.92,t));
  float swell = fbm(p*.05+vec3(0.,uTime*.03,uTime*.02));
  sea *= 1.+(smoothstep(.5,.54,swell)-.5)*.045;
  // ripples: thin moving strokes, broken up so they read as hand drawn
  if (px < 1.) {
    float w1 = vnoise(p*vec3(.24,.62,.24)+vec3(uTime*.12,uTime*.16,0.));
    float stroke = smoothstep(.035,.012,abs(w1-.5))*smoothstep(.52,.70,vnoise(p*.16-uTime*.05));
    sea = mix(sea, vec3(.86,.98,1.), stroke*.42*smoothstep(1.,.25,px));
  }
  // shore foam: one solid line and two travelling rings
  if (off < 10.) {
  float wob = near > 0. ? (vnoise(p*.7+uTime*.2)-.5)*1.1*near : 0.;
  float foam = smoothstep(.95+aa,.95-aa, off+wob*.7);
  float travel = off*.36-uTime*.32+wob*.5;
  float ring = abs(fract(travel)-.5)/.36;
  float fade = smoothstep(9.,1.5,off);
  foam = max(foam, smoothstep(.30*fade+aa*.6, .30*fade-aa*.6, ring)*fade*.55*smoothstep(4.,1.2,px)*step(.02,fade));
  sea = mix(sea, vec3(1.), foam);
  }
  // glitter
  vec3 view = normalize(cameraPosition-vPos);
  vec3 halfway = normalize(uSun+view);
  if (dot(up, halfway) > .84) {
    vec3 wn = up;
    if (px < .8) wn = normalize(up + (mix(noise4(p*.9+uTime*.5).gba, noise4(p*.9+9.-uTime*.4).gba, .5)-.5)*.42*smoothstep(.8,.2,px));
    float spec = max(dot(wn, halfway),0.);
    sea += smoothstep(.990,.996,spec)*.45*smoothstep(.42,.16,px) + pow(spec,40.)*.12;
  }
  // drifting ice near the poles
  float lat = abs(dir.y);
  if (lat > .95) {
    float floe = vnoise(p*.13+4.)*.62+vnoise(p*.5+uTime*.01)*.3 - mix(.98,.37,smoothstep(.95,.998,lat));
    sea = mix(sea, vec3(.62,.88,.96), smoothstep(-.05,.0,floe)*.8);
    sea = mix(sea, vec3(.955,.985,1.), smoothstep(.0,.03,floe));
  }
  }

  vec3 col = mix(sea, lit, smoothstep(-aa, aa, coast));

  // Gentle day side, so the globe still feels round from far away
  float day = smoothstep(-.55,.75, dot(up,uSun));
  col *= mix(vec3(.50,.56,.86), vec3(1.), day);

  // ---- under the helicopter: soft shadow, landing ring, radio waves ----
  vec3 pd = normalize(uPlayer);
  float r = acos(clamp(dot(dir,pd),-1.,1.))*${RADIUS.toFixed(1)};
  if (r < 160.){
    float s = clamp(uAltitude/62., .7, 5.);
    col *= 1.-.32*smoothstep(4.6*s, 1.2*s, r);
    float w = max(.22*s, px);
    float ringA = smoothstep(w+aa, w-aa*.3, abs(r-6.4*s));
    float ang = atan(dot(dir,normalize(cross(pd,vec3(.3,1.,.2)))), dot(dir,cross(pd,normalize(cross(pd,vec3(.3,1.,.2))))));
    ringA *= smoothstep(-.1,.1, sin(ang*8.+uTime*1.1)+.35);
    col = mix(col, vec3(1.), ringA*.8);
    float wave = fract(uTime*.38);
    col = mix(col, vec3(1.,.82,.38), uSignal*smoothstep(w*2.2+aa,0.,abs(r-(6.4+wave*34.)*s))*(1.-wave)*.55);
    float k = uPulse/${RING_TIME.toFixed(2)};
    if (k < 1.) col = mix(col, vec3(1.,.86,.45), smoothstep(5.*s,0.,abs(r-k*130.))*(1.-k)*.75);
  }

  outColor = vec4(aerial(col, vPos, cameraPosition), 1.);
}`

function gridGeometry(cells: number) {
  const pos: number[] = [], idx: number[] = [], n = cells + 3
  // One extra ring of vertices folds down as a skirt and hides cracks between LODs.
  for (let j = -1; j <= cells + 1; j++)
    for (let i = -1; i <= cells + 1; i++) {
      const skirt = i < 0 || j < 0 || i > cells || j > cells ? 1 : 0
      pos.push(Math.min(Math.max(i / cells, 0), 1), Math.min(Math.max(j / cells, 0), 1), skirt)
    }
  for (let j = 0; j < n - 1; j++)
    for (let i = 0; i < n - 1; i++) {
      const a = j * n + i
      idx.push(a, a + 1, a + n, a + 1, a + n + 1, a + n)
    }
  const g = new THREE.InstancedBufferGeometry()
  g.setAttribute('aGrid', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  return g
}

/** Which chunks have any land? Open sea is flat, so it gets by with the simplest grid. */
function findLand(shape: THREE.Texture) {
  const w = 1024, h = 512, land = new Uint8Array(6 * CHUNKS * CHUNKS), dir = new THREE.Vector3()
  const pen = Object.assign(document.createElement('canvas'), { width: w, height: h }).getContext('2d', { willReadFrequently: true })!
  pen.drawImage(shape.image as CanvasImageSource, 0, 0, w, h)
  const { data } = pen.getImageData(0, 0, w, h)
  for (let y = 0; y < h; y++)
    for (let x = 0; x < w; x++) {
      if (data[(y * w + x) * 4 + 1] < 124) continue // green is the height, 128 is sea level
      toDirection({ lat: 90 - ((y + 0.5) / h) * 180, lon: ((x + 0.5) / w) * 360 - 180 }, dir)
      land[chunkOf(dir.x, dir.y, dir.z)] = 1
    }
  return land
}

export class Terrain {
  private land: Uint8Array
  readonly group = new THREE.Group()
  readonly material: THREE.ShaderMaterial
  private meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[]

  constructor(maps: { color: THREE.Texture; shape: THREE.Texture; relief: THREE.Texture }, countries: CountryMap, small: boolean) {
    this.material = new THREE.ShaderMaterial({
      glslVersion: THREE.GLSL3,
      defines: small ? { LITE: 1 } : {},
      vertexShader,
      fragmentShader,
      uniforms: {
        ...shared,
        uColor: { value: maps.color },
        uShape: { value: maps.shape },
        uRelief: { value: maps.relief },
        uNoise: { value: noiseTexture() },
        uCountries: { value: countries.texture() },
        uSelected: { value: 0 },
        uPulse: { value: 99 },
        uAltitude: { value: 100 },
        uSignal: { value: 0 },
      },
    })
    this.land = findLand(maps.shape)
    const max = 6 * CHUNKS * CHUNKS
    this.meshes = LODS.map(({ cells }) => {
      const g = gridGeometry(small ? Math.ceil(cells * 0.65) : cells)
      for (const name of ['aN', 'aU', 'aV', 'aCell'])
        g.setAttribute(name, new THREE.InstancedBufferAttribute(new Float32Array(max * 3), 3).setUsage(THREE.DynamicDrawUsage))
      const mesh = new THREE.Mesh(g, this.material)
      mesh.frustumCulled = false
      mesh.renderOrder = 1 // after everything that stands on it, so hidden ground is never shaded
      this.group.add(mesh)
      return mesh
    })
  }

  select(id: number) {
    this.material.uniforms.uSelected.value = id
    this.material.uniforms.uPulse.value = 0
  }

  update(grid: ChunkGrid, dt: number, altitude: number, signal: number) {
    const u = this.material.uniforms
    u.uPulse.value += dt
    u.uAltitude.value = altitude
    u.uSignal.value += (signal - u.uSignal.value) * Math.min(1, dt * 2)
    const counts = LODS.map(() => 0)
    for (const i of [...grid.visible].sort((a, b) => grid.chunks[a].distance - grid.chunks[b].distance)) { // near to far
      const c = grid.chunks[i], lod = this.land[i] ? LODS.findIndex((l) => c.distance < l.distance) : LODS.length - 1
      const a = this.meshes[lod].geometry.attributes as Record<string, THREE.InstancedBufferAttribute>
      const k = counts[lod]++
      FACES[c.face].forEach((v, j) => a[['aN', 'aU', 'aV'][j]].setXYZ(k, v.x, v.y, v.z))
      a.aCell.setXYZ(k, c.u, c.v, 2 / CHUNKS)
    }
    this.meshes.forEach((m, i) => {
      m.geometry.instanceCount = counts[i]
      m.visible = counts[i] > 0
      for (const name of ['aN', 'aU', 'aV', 'aCell']) {
        const a = m.geometry.attributes[name] as THREE.InstancedBufferAttribute
        a.clearUpdateRanges()
        a.addUpdateRange(0, counts[i] * 3)
        a.needsUpdate = true
      }
    })
  }
}
