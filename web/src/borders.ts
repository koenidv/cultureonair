import * as THREE from 'three'
import { crags, slopeTexture } from './shaders'
import { chunkOf, CHUNKS, type ChunkGrid, HEIGHT_MAX, RADIUS, shared, toDirection } from './world'

const LAND = 1 // flags: 0 coast, 1 land border, 2 land border drawn by the neighbour
type Loop = { id: number; points: Float32Array; flags: Uint8Array }
type Path = { p: [number, number][]; closed: boolean }

/** Two rounds of corner cutting turn the simplified outline back into a soft curve. */
function smooth({ p, closed }: Path): Path {
  for (let round = 0; round < 2; round++) {
    const q: [number, number][] = closed ? [] : [p[0]]
    for (let i = 0; i < p.length - 1; i++) {
      const [ax, ay] = p[i], [bx, by] = p[i + 1]
      q.push([ax * 0.75 + bx * 0.25, ay * 0.75 + by * 0.25], [ax * 0.25 + bx * 0.75, ay * 0.25 + by * 0.75])
    }
    q.push(closed ? q[0] : p[p.length - 1])
    p = q
  }
  return { p, closed }
}

/** Ribbon geometry: every path point becomes two vertices that the shader pushes apart (or up). */
function ribbon(paths: Path[]) {
  const dir: number[] = [], side: number[] = [], info: number[] = [], index: number[] = []
  const a = new THREE.Vector3(), b = new THREE.Vector3(), t = new THREE.Vector3(), s = new THREE.Vector3()
  for (const path of paths) {
    const { p, closed } = smooth(path)
    const v: THREE.Vector3[] = []
    for (let i = 0; i < p.length; i++) {
      toDirection({ lon: p[i][0], lat: p[i][1] }, b)
      if (i) {
        const n = Math.ceil((a.distanceTo(b) * RADIUS) / 4) // short enough to follow the hills
        for (let k = 1; k < n; k++) v.push(a.clone().lerp(b, k / n).normalize())
      }
      v.push(b.clone())
      a.copy(b)
    }
    if (v.length < 2) continue
    let along = 0
    const base = dir.length / 3, n = v.length
    for (let i = 0; i < n; i++) {
      const prev = v[i ? i - 1 : closed ? n - 2 : 0], next = v[i < n - 1 ? i + 1 : closed ? 1 : n - 1]
      if (i) along += v[i].distanceTo(v[i - 1]) * RADIUS
      s.crossVectors(t.subVectors(next, prev), v[i]).normalize()
      for (const k of [-1, 1]) { dir.push(v[i].x, v[i].y, v[i].z); side.push(s.x, s.y, s.z); info.push(k, along) }
      if (i) { const o = base + i * 2; index.push(o - 2, o - 1, o, o, o - 1, o + 1) }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(dir, 3))
  g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 3))
  g.setAttribute('aInfo', new THREE.Float32BufferAttribute(info, 2))
  g.setIndex(index)
  return g
}

/** Cuts a ribbon into tiles that share its vertices, so the far side of the world can be skipped. */
function tiles(g: THREE.BufferGeometry) {
  const SPAN = 4, dir = g.attributes.position, index = g.index!.array, parts = new Map<number, number[]>()
  for (let i = 0; i < index.length; i += 3) {
    const v = index[i], c = chunkOf(dir.getX(v), dir.getY(v), dir.getZ(v))
    const u = c % CHUNKS, w = Math.floor(c / CHUNKS) % CHUNKS, face = Math.floor(c / CHUNKS / CHUNKS)
    const tile = (face * CHUNKS + Math.floor(w / SPAN)) * CHUNKS + Math.floor(u / SPAN)
    if (!parts.has(tile)) parts.set(tile, [])
    parts.get(tile)!.push(index[i], index[i + 1], index[i + 2])
  }
  return [...parts.values()].map((part) => {
    const t = new THREE.BufferGeometry(), centre = new THREE.Vector3(), p = new THREE.Vector3()
    for (const name in g.attributes) t.setAttribute(name, g.attributes[name])
    t.setIndex(part)
    for (const v of part) centre.add(p.fromBufferAttribute(dir as THREE.BufferAttribute, v))
    centre.normalize()
    let r = 0
    for (const v of part) r = Math.max(r, p.fromBufferAttribute(dir as THREE.BufferAttribute, v).distanceTo(centre))
    return { geometry: t, centre, radius: r * RADIUS + HEIGHT_MAX }
  })
}

const ground = /* glsl */ `${crags}
uniform sampler2D uShape;
float groundAt(vec3 d){
  vec2 uv = vec2(atan(d.x,d.z)/6.28318530718+.5, asin(clamp(d.y,-1.,1.))/3.14159265359+.5);
  float g = max(textureLod(uShape,uv,0.).g*2.-1.,0.); float h = g*g*${HEIGHT_MAX.toFixed(1)};
  return h + carve(d*${RADIUS.toFixed(1)}, h, distance(cameraPosition, d*(${RADIUS.toFixed(1)}+h)));
}
float horizon(vec3 p){ return smoothstep(-.02,.10,dot(normalize(p),normalize(cameraPosition-p))); }`

/** Crisp vector borders, and a fence of light around the country that is on air. */
export class Borders {
  readonly group = new THREE.Group()
  private loops: Loop[] = []
  private tiles: { mesh: THREE.Mesh; centre: THREE.Vector3; radius: number }[]
  private line: THREE.Mesh
  private fence: THREE.Mesh
  private uniforms

  constructor(buffer: ArrayBuffer, shape: THREE.Texture) {
    const count = new Uint16Array(buffer, 0, 1)[0], head = new DataView(buffer, 4, count * 4)
    const sizes = Array.from({ length: count }, (_, i) => head.getUint16(i * 4 + 2, true))
    const total = sizes.reduce((a, b) => a + b, 0)
    const xy = new Int16Array(buffer, 4 + count * 4, total * 2), flags = new Uint8Array(buffer, 4 + count * 4 + total * 4, total)
    let o = 0
    sizes.forEach((n, i) => {
      this.loops.push({ id: head.getUint8(i * 4), points: Float32Array.from(xy.subarray(o * 2, (o + n) * 2), (v) => (v / 32767) * 180), flags: flags.slice(o, o + n) })
      o += n
    })

    this.uniforms = { ...shared, uShape: { value: shape }, uSlopes: { value: slopeTexture() }, uAge: { value: 99 }, uOrigin: { value: new THREE.Vector3(0, 1, 0) } }
    const common = { uniforms: this.uniforms, transparent: true, depthWrite: false, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -30 }
    const ribbonVertex = (width: string) => /* glsl */ `
      attribute vec3 aSide; attribute vec2 aInfo; ${ground}
      varying vec2 vInfo; varying vec3 vPos; varying float vD;
      void main(){
        vec3 p = position*(${RADIUS.toFixed(1)}+groundAt(position)+.22);
        float d = distance(cameraPosition,p); vD = d;
        p += position*d*.0025 + aSide*aInfo.x*(${width});
        vInfo = aInfo; vPos = p; gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
      }`
    const reveal = /* glsl */ `
      uniform float uAge; uniform vec3 uOrigin;
      float reveal(vec3 p){ float r = acos(clamp(dot(normalize(p),uOrigin),-1.,1.))*${RADIUS.toFixed(1)}; return smoothstep(0.,14.,uAge*(120.+uAge*220.)-r); }`

    const all: Path[] = []
    for (const l of this.loops) {
      let run: [number, number][] = []
      const flush = () => { if (run.length > 1) all.push({ p: run, closed: false }); run = [] }
      for (let i = 0; i < l.flags.length; i++) {
        const pt: [number, number] = [l.points[i * 2], l.points[i * 2 + 1]]
        if (l.flags[i] === LAND) run.push(pt)
        else { if (run.length) run.push(pt); flush() }
      }
      flush()
    }
    const dashes = new THREE.ShaderMaterial({
      ...common,
      vertexShader: ribbonVertex('max(.2, d*.0013)'),
      fragmentShader: /* glsl */ `
        varying vec2 vInfo; varying vec3 vPos; varying float vD; ${'float horizon(vec3 p){ return smoothstep(-.02,.10,dot(normalize(p),normalize(cameraPosition-p))); }'}
        void main(){
          float w = fwidth(vInfo.y), dash = abs(fract(vInfo.y/3.6)-.5)*3.6;
          float on = mix(smoothstep(1.15+w,1.15-w,dash), .62, smoothstep(.35,.9,w));
          float edge = smoothstep(1.,.55,abs(vInfo.x));
          gl_FragColor = vec4(1.,.99,.94, on*edge*.8*horizon(vPos)*smoothstep(1700.,900.,vD));
        }`,
    })
    this.tiles = tiles(ribbon(all)).map(({ geometry, centre, radius }) => ({ mesh: new THREE.Mesh(geometry, dashes), centre, radius }))
    this.line = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      ...common,
      vertexShader: ribbonVertex('max(1.15, d*.0085)'),
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vInfo; varying vec3 vPos; varying float vD; ${reveal}
        void main(){
          float x = abs(vInfo.x), w = fwidth(vInfo.x);
          float core = smoothstep(.27+w,.27-w,x), glow = pow(1.-x,2.)*.6;
          float run = pow(.5+.5*sin(vInfo.y*.09-uTime*2.2),6.);
          vec3 c = mix(vec3(1.,.60,.10), vec3(1.,.93,.70), core*(.72+.28*run));
          float a = max(core, glow)*reveal(vPos)*smoothstep(-.02,.10,dot(normalize(vPos),normalize(cameraPosition-vPos)));
          gl_FragColor = vec4(c,a);
        }`,
    }))
    this.fence = new THREE.Mesh(new THREE.BufferGeometry(), new THREE.ShaderMaterial({
      ...common,
      vertexShader: /* glsl */ `
        attribute vec3 aSide; attribute vec2 aInfo; ${ground} ${reveal}
        varying vec2 vInfo; varying vec3 vPos;
        void main(){
          vec3 p = position*(${RADIUS.toFixed(1)}+groundAt(position)); float d = distance(cameraPosition,p);
          p += position*(aInfo.x*.5+.5)*max(8., d*.05)*reveal(p);
          vInfo = aInfo; vPos = p; gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        uniform float uTime; varying vec2 vInfo; varying vec3 vPos; ${reveal}
        void main(){
          float h = vInfo.x*.5+.5;
          float wave = .62+.22*sin(vInfo.y*.35+uTime*1.7)+.16*sin(vInfo.y*.83-uTime*2.3);
          float flash = exp(-uAge*1.6);
          float a = pow(max(1.-h,0.),1.2)*(.85*wave+flash*.5)*reveal(vPos)*smoothstep(-.02,.12,dot(normalize(vPos),normalize(cameraPosition-vPos)));
          gl_FragColor = vec4(mix(vec3(1.,.62,.12),vec3(1.,.90,.55),h),a);
        }`,
    }))
    for (const { mesh } of this.tiles) mesh.renderOrder = 3
    this.line.renderOrder = 4; this.fence.renderOrder = 5
    for (const m of [...this.tiles.map((t) => t.mesh), this.line, this.fence]) { m.frustumCulled = false; this.group.add(m) }
    this.line.visible = this.fence.visible = false
  }

  /** Oceans have no outline, passing one simply switches the fence off. */
  select(id: number, from: THREE.Vector3) {
    const paths = this.loops.filter((l) => l.id === id).map((l): Path => ({
      p: Array.from(l.flags, (_, i) => [l.points[i * 2], l.points[i * 2 + 1]]), closed: true,
    }))
    this.line.visible = this.fence.visible = paths.length > 0
    if (!paths.length) return
    this.line.geometry.dispose()
    this.line.geometry = this.fence.geometry = ribbon(paths)
    this.uniforms.uOrigin.value.copy(from).normalize()
    this.uniforms.uAge.value = 0
  }

  update(dt: number, grid: ChunkGrid) {
    this.uniforms.uAge.value += dt
    for (const { mesh, centre: c, radius } of this.tiles) mesh.visible = grid.sees(c.x, c.y, c.z, RADIUS, radius)
  }
}
