import * as THREE from 'three'
import { chunkOf, ChunkGrid, CHUNKS, clamp, HEIGHT_MAX, RADIUS, shared } from './world'
import { cloudPuff, PROPS } from './models'
import { atmosphere, crags, slopeTexture, toy } from './shaders'

/** Beyond each DETAIL distance props use their next simpler model. Beyond FULL they gradually thin out, and those that stay get bigger to make up for it. */
const FULL = 380, DETAIL = [200, 480, 720]
const share = (distance: number, full: number) => Math.min(1, (full / distance) ** 1.3)
/** Values per instance: x, y, z, height as int16 and scale, seed, rank as uint8. The lower its rank, the longer a prop stays. */
const PLACE = 4, MISC = 4

const place = /* glsl */ `
mat3 basis(vec3 up, float a){
  vec3 t = normalize(abs(up.y)<.99 ? cross(vec3(0,1,0),up) : cross(vec3(1,0,0),up));
  vec3 b = cross(t,up);
  float c = cos(a), s = sin(a);
  return mat3(t*c+b*s, up, b*c-t*s);
}`

const unpack = /* glsl */ `${crags}
float groundAt(vec3 up, float w){ float h = w*${HEIGHT_MAX.toFixed(1)}; return h + carve(up*${RADIUS.toFixed(1)}, h, distance(cameraPosition, up*(${RADIUS.toFixed(1)}+h))); }
attribute vec4 aPlace, aPacked; vec3 misc(){ return vec3(aPacked.x*(255./128.), aPacked.y, aPacked.y*40.); }
float thin(float d, float full){ float keep = min(1., pow(full/d, 1.3)); return smoothstep(0., .12, keep*1.12-aPacked.z)*pow(keep, -.38); }`

type Lod = { count: number; meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[]; place: THREE.InstancedBufferAttribute; misc: THREE.InstancedBufferAttribute }

/** Trees, cacti and towns. Only chunks on screen are uploaded, everything pops in with a little bounce. */
export class Props {
  readonly group = new THREE.Group()
  private types: { place: Int16Array; misc: Uint8Array; starts: Uint32Array; lods: Lod[] }[] = []
  private key = -1
  private keep = new Float32Array(6 * CHUNKS * CHUNKS)
  private full: number
  private detail: number[]

  constructor(buffer: ArrayBuffer, small: boolean) {
    const view = new DataView(buffer), STRIDE = 10, n = buffer.byteLength / STRIDE, chunks = 6 * CHUNKS * CHUNKS
    const full = small ? FULL * 0.7 : FULL, density = small ? 0.6 : 1
    this.full = full
    this.detail = DETAIL.map((d) => small ? d * 0.75 : d)
    const lists: number[][][] = PROPS.map(() => Array.from({ length: chunks }, () => []))
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, type = view.getUint8(o + 8)
      if (type < 4 && (i * 0.618034) % 1 > density) continue
      lists[type][chunkOf(view.getInt16(o, true), view.getInt16(o + 2, true), view.getInt16(o + 4, true))].push(i)
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { ...shared, uSlopes: { value: slopeTexture() } },
      vertexShader: /* glsl */ `
        attribute vec4 aColor; ${unpack}
        uniform float uTime; uniform vec3 uPlayer;
        varying vec3 vN, vPos, vC, vUp; varying float vH;
        ${place}
        vec3 pick(float s, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e){ return s<.2?a:s<.4?b:s<.6?c:s<.8?d:e; }
        void main(){
          vec3 up = normalize(aPlace.xyz); vec3 aMisc = misc(); mat3 m = basis(up, aMisc.z);
          vec3 root = up*(${RADIUS.toFixed(1)}+groundAt(up, aPlace.w)-.08);
          float d = distance(cameraPosition, root);
          float grow = thin(d, ${full.toFixed(1)});
          vec3 q = position; float sway = aColor.a==1. ? 1. : 0.;
          // rotor wash bends the trees right below
          float wash = smoothstep(26.,0.,distance(root, normalize(uPlayer)*length(root)))*smoothstep(130.,50.,length(uPlayer)-${RADIUS.toFixed(1)});
          float bend = sway*q.y*q.y*(.012*sin(uTime*1.4+aMisc.y*30.+root.x*.05) + .02*wash*sin(uTime*13.+aMisc.y*40.));
          q.x += bend;
          vec3 p = root + m*(q*aMisc.x*grow*1.18);
          vec3 c = aColor.rgb;
          if (aColor.a==1.) c *= mix(vec3(.90,.98,1.02), vec3(1.16,1.05,.86), aMisc.y);
          if (aColor.a==2.) c = pick(aMisc.y, vec3(1.,.50,.40), vec3(1.,.67,.29), vec3(.35,.70,.86), vec3(.93,.42,.48), vec3(.99,.80,.40));
          if (aColor.a==3.) c = pick(aMisc.y, vec3(1.,.90,.76), vec3(.79,.90,.98), vec3(1.,.79,.70), vec3(.98,.96,.90), vec3(.80,.91,.83));
          vC = c; vN = m*normal; vPos = p; vUp = up; vH = position.y;
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; varying vec3 vN, vPos, vC, vUp; varying float vH;
        ${toy} ${atmosphere}
        void main(){
          vec3 v = normalize(cameraPosition-vPos);
          vec3 c = toyShade(vC*mix(.80,1.05,smoothstep(0.,2.6,vH)), normalize(vN), v, vUp, uSun, 0.);
          gl_FragColor = vec4(aerial(c, vPos, cameraPosition), 1.);
        }`,
    })
    const shadeMaterial = new THREE.ShaderMaterial({
      uniforms: { ...shared, uSlopes: { value: slopeTexture() } }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      vertexShader: /* glsl */ `
        ${unpack} uniform vec3 uSun; varying vec2 vUv; varying float vA; ${place}
        void main(){
          vec3 up = normalize(aPlace.xyz); vec3 aMisc = misc(); mat3 m = basis(up, 0.);
          vec3 side = normalize(uSun-up*dot(uSun,up));
          vec3 root = up*(${RADIUS.toFixed(1)}+groundAt(up, aPlace.w)+.12);
          float d = distance(cameraPosition, root);
          float size = aMisc.x*thin(d, ${full.toFixed(1)});
          vA = clamp((${(full * 2).toFixed(1)}-d)/200., 0., 1.);
          vUv = position.xy;
          vec3 p = root - side*size*.75 + m*vec3(position.x,0.,position.y)*size*1.9;
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying float vA;
        void main(){ gl_FragColor = vec4(.07,.20,.33, .30*vA*smoothstep(1.,.45,length(vUv))); }`,
    })
    const flat = new THREE.PlaneGeometry(2, 2)
    flat.setIndex([0, 1, 2, 2, 1, 3]) // faces +Y once laid down by the vertex shader
    PROPS.forEach((models, type) => {
      const list = lists[type], total = list.reduce((a, c) => a + c.length, 0)
      const starts = new Uint32Array(chunks + 1), place = new Int16Array(total * PLACE), misc = new Uint8Array(total * MISC)
      let k = 0
      list.forEach((c, chunk) => {
        c.sort((a, b) => ((a * 0.5698403) % 1) - ((b * 0.5698403) % 1)) // well spread at any share
        c.forEach((i, rank) => {
          const o = i * STRIDE
          for (let a = 0; a < 3; a++) place[k * PLACE + a] = view.getInt16(o + a * 2, true)
          place[k * PLACE + 3] = view.getUint16(o + 6, true) >> 1
          misc[k * MISC] = view.getUint8(o + 9)
          misc[k * MISC + 1] = ((i * 0.754877) % 1) * 256
          misc[k * MISC + 2] = (rank / c.length) * 256
          k++
        })
        starts[chunk + 1] = k
      })
      const lods = models.map((model): Lod => {
        const aPlace = new THREE.InstancedBufferAttribute(new Int16Array(place.length), PLACE, true).setUsage(THREE.DynamicDrawUsage)
        const aPacked = new THREE.InstancedBufferAttribute(new Uint8Array(misc.length), MISC, true).setUsage(THREE.DynamicDrawUsage)
        const meshes = ([[model, material], [flat, shadeMaterial]] as const).map(([g, mat]) => {
          const ig = new THREE.InstancedBufferGeometry()
          ig.index = g.index
          for (const name in g.attributes) ig.setAttribute(name, g.attributes[name])
          ig.setAttribute('aPlace', aPlace).setAttribute('aPacked', aPacked)
          ig.instanceCount = 0
          const mesh = new THREE.Mesh(ig, mat)
          mesh.frustumCulled = mesh.visible = false
          this.group.add(mesh)
          return mesh
        })
        meshes[1].renderOrder = 1
        return { count: 0, meshes, place: aPlace, misc: aPacked }
      })
      this.types.push({ place, misc, starts, lods })
    })
  }

  /** Copies the chunks on screen into the instance buffers, but only when that set has changed. */
  update(grid: ChunkGrid) {
    let key = 17
    const levels: number[][] = [[], [], [], []]
    for (const i of grid.visible) {
      const d = grid.chunks[i].distance
      const level = this.detail.filter((far) => d >= far).length
      levels[level].push(i)
      // in steps, so the buffers are not filled again every frame; the shader does the smooth part
      const steps = Math.ceil(share(Math.max(1, d - 60), this.full) * 1.12 * 12)
      this.keep[i] = Math.min(1, steps / 12)
      key = Math.imul(key, 31) + i * 64 + steps * 4 + level | 0
    }
    if (key === this.key) return
    this.key = key
    for (const { place, misc, starts, lods } of this.types) {
      for (const lod of lods) lod.count = 0
      const add = (chunks: number[], lod: Lod) => {
        for (const c of chunks) {
          const from = starts[c], to = from + Math.ceil((starts[c + 1] - from) * this.keep[c])
          if (from === to) continue
          ;(lod.place.array as Int16Array).set(place.subarray(from * PLACE, to * PLACE), lod.count * PLACE)
          ;(lod.misc.array as Uint8Array).set(misc.subarray(from * MISC, to * MISC), lod.count * MISC)
          lod.count += to - from
        }
      }
      levels.forEach((chunks, level) => add(chunks, lods[Math.min(level, lods.length - 1)]))
      for (const { count, meshes, place: p, misc: m } of lods) {
        for (const a of [p, m]) { a.clearUpdateRanges(); a.addUpdateRange(0, count * a.itemSize); a.needsUpdate = count > 0 }
        for (const mesh of meshes) { mesh.geometry.instanceCount = count; mesh.visible = count > 0 }
      }
    }
  }
}

/** Puffy clouds that drift around the globe and drop soft shadows. */
export class Clouds {
  readonly group = new THREE.Group()
  private kinds: { pos: Float32Array; misc: Float32Array; live: THREE.InstancedBufferAttribute[]; meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[] }[] = []

  constructor(count = 330) {
    const VARIANTS = 4, per = Math.ceil(count / VARIANTS)
    const uniforms = { ...shared }
    const drift = /* glsl */ `
      vec3 drift(vec3 d, float speed){ float a = uTime*speed; float c=cos(a), s=sin(a); return vec3(d.x*c+d.z*s, d.y, d.z*c-d.x*s); }`
    const material = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: /* glsl */ `
        attribute vec4 aPlace; attribute vec3 aMisc; uniform float uTime;
        varying vec3 vN, vPos, vUp; varying float vY; ${place} ${drift}
        void main(){
          vec3 up = drift(normalize(aPlace.xyz), .0016+aMisc.y*.0014); mat3 m = basis(up, aMisc.z);
          vec3 q = position; q *= 1.+.025*sin(uTime*.6+aMisc.y*40.+position.x*2.);
          vec3 p = up*(${RADIUS.toFixed(1)}+aPlace.w) + m*(q*aMisc.x);
          vN = m*normal; vPos = p; vUp = up; vY = position.y;
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun, uPlayer; varying vec3 vN, vPos, vUp; varying float vY; ${atmosphere}
        float bayer(vec2 p){ ivec2 i = ivec2(p)&3; int k = i.x+i.y*4;
          int m[16] = int[16](0,8,2,10,12,4,14,6,3,11,1,9,15,7,13,5); return (float(m[k])+.5)/16.; }
        void main(){
          // melt away in front of the camera and wherever they would hide the helicopter
          float d = distance(cameraPosition, vPos);
          vec3 axis = normalize(uPlayer-cameraPosition); vec3 rel = vPos-cameraPosition;
          float along = dot(rel,axis), off = length(rel-axis*along);
          float hide = smoothstep(14.,30.,off)+step(distance(uPlayer,cameraPosition)-6., along);
          if (min(smoothstep(18.,60.,d), hide) < bayer(gl_FragCoord.xy)) discard;
          vec3 n = normalize(vN), v = normalize(cameraPosition-vPos);
          float l = smoothstep(-.35,.95,dot(n,uSun)*.95+vY*.10-.08);
          vec3 c = mix(vec3(.66,.77,.97), vec3(1.), l);
          c = mix(c, vec3(1.,.92,.88), smoothstep(.40,.62,l)*(1.-smoothstep(.62,.92,l))*.5);
          c += pow(1.-max(dot(n,v),0.),3.)*.12;
          gl_FragColor = vec4(aerial(c, vPos, cameraPosition, .3), 1.);
        }`,
    })
    const shadow = new THREE.ShaderMaterial({
      uniforms, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -40,
      vertexShader: /* glsl */ `
        attribute vec4 aPlace; attribute vec3 aMisc; uniform float uTime; uniform vec3 uSun; varying vec2 vUv; ${place} ${drift}
        void main(){
          vec3 up = drift(normalize(aPlace.xyz), .0016+aMisc.y*.0014);
          vec3 side = uSun-up*dot(uSun,up);
          vec3 g = normalize(up*${RADIUS.toFixed(1)}-side*aPlace.w*.35); mat3 m = basis(g, aMisc.z);
          vUv = position.xy*1.15;
          vec3 p = g*${(RADIUS + 1.6).toFixed(1)} + m*vec3(position.x*3.5,0.,position.y*1.9)*aMisc.x;
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; void main(){ gl_FragColor = vec4(.06,.20,.42,.20*smoothstep(1.,.35,length(vUv))); }`,
    })
    for (let v = 0; v < VARIANTS; v++) {
      const pos = new Float32Array(per * 4), misc = new Float32Array(per * 3)
      for (let i = 0; i < per; i++) {
        const k = i * VARIANTS + v, y = 1 - (2 * (k + 0.5)) / (per * VARIANTS), a = k * 2.39996 + Math.sin(k * 7.1) * 0.5
        const r = Math.sqrt(1 - y * y)
        pos.set([r * Math.cos(a), clamp(y + Math.sin(k * 3.7) * 0.03, -1, 1), r * Math.sin(a), 25 + 9 * Math.abs(Math.sin(k * 1.7))], i * 4)
        misc.set([3.6 + 3.6 * Math.abs(Math.sin(k * 5.3)) ** 2, Math.abs(Math.sin(k * 9.1)), k * 1.3], i * 3)
      }
      const flat = new THREE.PlaneGeometry(2, 2)
      flat.setIndex([0, 1, 2, 2, 1, 3])
      const live = [new THREE.InstancedBufferAttribute(pos.slice(), 4), new THREE.InstancedBufferAttribute(misc.slice(), 3)]
      for (const a of live) a.setUsage(THREE.DynamicDrawUsage)
      const meshes: THREE.Mesh<THREE.InstancedBufferGeometry>[] = []
      for (const [g, mat] of [[cloudPuff(v + 1), material], [flat, shadow]] as const) {
        const ig = new THREE.InstancedBufferGeometry()
        ig.index = g.index
        for (const key in g.attributes) ig.setAttribute(key, g.attributes[key])
        ig.setAttribute('aPlace', live[0]).setAttribute('aMisc', live[1])
        ig.instanceCount = per
        const mesh = new THREE.Mesh(ig, mat)
        mesh.frustumCulled = false
        if (mat === shadow) mesh.renderOrder = 2
        this.group.add(mesh)
        meshes.push(mesh)
      }
      this.kinds.push({ pos, misc, live, meshes })
    }
  }

  /** Leaves out the clouds that are off screen or behind the globe. */
  update(grid: ChunkGrid) {
    for (const { pos, misc, live, meshes } of this.kinds) {
      let k = 0
      for (let i = 0; i < pos.length / 4; i++) {
        const [x, y, z, h] = pos.subarray(i * 4, i * 4 + 4)
        const a = shared.uTime.value * (0.0016 + misc[i * 3 + 1] * 0.0014), c = Math.cos(a), s = Math.sin(a) // drift(), see above
        if (!grid.sees((x * c + z * s), y, (z * c - x * s), RADIUS + h, 48)) continue
        ;(live[0].array as Float32Array).set([x, y, z, h], k * 4)
        ;(live[1].array as Float32Array).set(misc.subarray(i * 3, i * 3 + 3), k * 3)
        k++
      }
      for (const a of live) { a.clearUpdateRanges(); a.addUpdateRange(0, k * a.itemSize); a.needsUpdate = k > 0 }
      for (const m of meshes) { m.geometry.instanceCount = k; m.visible = k > 0 }
    }
  }
}

/** Sky gradient, atmosphere glow and stars, all from one full-screen triangle. */
export function createSky() {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 1, 3, -1, 1, -1, 3, 1], 3))
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { ...shared, uInv: { value: new THREE.Matrix4() } },
    depthWrite: false,
    vertexShader: /* glsl */ `
      uniform mat4 uInv; varying vec3 vRay;
      void main(){ vec4 w = uInv*vec4(position.xy,1.,1.); vRay = w.xyz/w.w-cameraPosition; gl_Position = vec4(position.xy,1.,1.); }`,
    fragmentShader: /* glsl */ `
      uniform float uTime; varying vec3 vRay;
      float h(vec3 p){ p = fract(p*vec3(.1031,.1030,.0973)); p += dot(p,p.yxz+33.33); return fract((p.x+p.y)*p.z); }
      float stars(vec3 d, float scale, float cut){
        vec3 p = d*scale, i = floor(p); float s = h(i); if (s < cut) return 0.;
        vec3 c = i+.5+(vec3(h(i+3.),h(i+7.),h(i+11.))-.5)*.5;
        float r = length(p-c);
        return smoothstep(.17,.0,r)*(.65+.35*sin(uTime*(1.+s*3.)+s*90.))*(s-cut)/(1.-cut);
      }
      void main(){
        vec3 d = normalize(vRay);
        float t = max(-dot(cameraPosition,d),0.);
        float alt = length(cameraPosition+d*t)-${RADIUS.toFixed(1)};      // closest approach to the ground
        float a = max(alt,0.);
        vec3 c = mix(vec3(.075,.085,.24), vec3(.13,.20,.50), exp(-a/420.));
        c = mix(c, vec3(.24,.52,.92), exp(-a/115.));
        c = mix(c, vec3(.56,.85,1.), exp(-a/42.)*.95);
        c = mix(c, vec3(.93,.985,1.), exp(-a/11.)*.75);
        float night = smoothstep(40.,380.,a);
        c += (stars(d,70.,.955)*1.5+stars(d,130.,.965)*.8)*night*vec3(1.,.97,.88);
        gl_FragColor = vec4(c,1.);
      }`,
  }))
  mesh.frustumCulled = false
  mesh.renderOrder = 2 // last of the solid things: only pixels that are still empty
  mesh.onBeforeRender = (_r, _s, camera) => {
    const m = (mesh.material as THREE.ShaderMaterial).uniforms.uInv.value as THREE.Matrix4
    m.multiplyMatrices(camera.matrixWorld, (camera as THREE.PerspectiveCamera).projectionMatrixInverse)
  }
  return mesh
}
