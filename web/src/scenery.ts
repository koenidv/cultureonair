import * as THREE from 'three'
import { chunkOf, ChunkGrid, CHUNKS, clamp, HEIGHT_MAX, RADIUS, shared } from './world'
import { cloudPuff, PROPS } from './models'
import { atmosphere, toy } from './shaders'

/** Props further away than this are not drawn. */
const RANGE = 430

const place = /* glsl */ `
mat3 basis(vec3 up, float a){
  vec3 t = normalize(abs(up.y)<.99 ? cross(vec3(0,1,0),up) : cross(vec3(1,0,0),up));
  vec3 b = cross(t,up);
  float c = cos(a), s = sin(a);
  return mat3(t*c+b*s, up, b*c-t*s);
}`

/** Trees, cacti and towns. Only chunks on screen are uploaded, everything pops in with a little bounce. */
export class Props {
  readonly group = new THREE.Group()
  private types: { mesh: THREE.Mesh; shade: THREE.Mesh; data: Float32Array; starts: Uint32Array; attr: THREE.InstancedBufferAttribute; misc: THREE.InstancedBufferAttribute }[] = []
  private key = ''

  constructor(buffer: ArrayBuffer, density: number) {
    const view = new DataView(buffer), STRIDE = 10, n = buffer.byteLength / STRIDE
    const lists: number[][][] = PROPS.map(() => Array.from({ length: 6 * CHUNKS * CHUNKS }, () => []))
    for (let i = 0; i < n; i++) {
      const o = i * STRIDE, type = view.getUint8(o + 8)
      if (type < 4 && (i * 0.618034) % 1 > density) continue
      const x = view.getInt16(o, true) / 32767, y = view.getInt16(o + 2, true) / 32767, z = view.getInt16(o + 4, true) / 32767
      const h = (view.getUint16(o + 6, true) / 65535) * HEIGHT_MAX
      const seed = (i * 0.754877) % 1
      lists[type][chunkOf(x, y, z)].push(x, y, z, h, view.getUint8(o + 9) / 128, seed, seed * 40)
    }
    const material = new THREE.ShaderMaterial({
      uniforms: { ...shared },
      vertexShader: /* glsl */ `
        attribute vec4 aColor, aPlace; attribute vec3 aMisc;
        uniform float uTime; uniform vec3 uPlayer;
        varying vec3 vN, vPos, vC, vUp; varying float vH;
        ${place}
        vec3 pick(float s, vec3 a, vec3 b, vec3 c, vec3 d, vec3 e){ return s<.2?a:s<.4?b:s<.6?c:s<.8?d:e; }
        void main(){
          vec3 up = normalize(aPlace.xyz); mat3 m = basis(up, aMisc.z);
          vec3 root = up*(${RADIUS.toFixed(1)}+aPlace.w-.08);
          float d = distance(cameraPosition, root);
          float t = clamp((${RANGE.toFixed(1)}-40.*aMisc.y-d)/45., 0., 1.);
          float grow = t*(1.+.9*(1.-t)*t*1.6);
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
      uniforms: { ...shared }, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -8,
      vertexShader: /* glsl */ `
        attribute vec4 aPlace; attribute vec3 aMisc; uniform vec3 uSun; varying vec2 vUv; varying float vA; ${place}
        void main(){
          vec3 up = normalize(aPlace.xyz); mat3 m = basis(up, 0.);
          vec3 side = normalize(uSun-up*dot(uSun,up));
          vec3 root = up*(${RADIUS.toFixed(1)}+aPlace.w+.12);
          float d = distance(cameraPosition, root);
          vA = clamp((${(RANGE * 0.75).toFixed(1)}-d)/90., 0., 1.);
          vUv = position.xy;
          vec3 p = root - side*aMisc.x*.75 + m*vec3(position.x,0.,position.y)*aMisc.x*1.9;
          gl_Position = projectionMatrix*viewMatrix*vec4(p,1.);
        }`,
      fragmentShader: /* glsl */ `
        varying vec2 vUv; varying float vA;
        void main(){ gl_FragColor = vec4(.07,.20,.33, .30*vA*smoothstep(1.,.45,length(vUv))); }`,
    })
    PROPS.forEach((make, type) => {
      const chunks = lists[type], total = chunks.reduce((a, c) => a + c.length, 0) / 7
      const starts = new Uint32Array(chunks.length + 1), data = new Float32Array(total * 7)
      chunks.forEach((c, i) => { data.set(c, starts[i] * 7); starts[i + 1] = starts[i] + c.length / 7 })
      const attr = new THREE.InstancedBufferAttribute(new Float32Array(total * 4), 4).setUsage(THREE.DynamicDrawUsage)
      const misc = new THREE.InstancedBufferAttribute(new Float32Array(total * 3), 3).setUsage(THREE.DynamicDrawUsage)
      const instanced = (g: THREE.BufferGeometry, mat: THREE.Material) => {
        const ig = new THREE.InstancedBufferGeometry()
        ig.index = g.index
        for (const k in g.attributes) ig.setAttribute(k, g.attributes[k])
        ig.setAttribute('aPlace', attr).setAttribute('aMisc', misc)
        const mesh = new THREE.Mesh(ig, mat)
        mesh.frustumCulled = false
        this.group.add(mesh)
        return mesh
      }
      const flat = new THREE.PlaneGeometry(2, 2)
      flat.setIndex([0, 1, 2, 2, 1, 3]) // faces +Y once laid down by the vertex shader
      const shade = instanced(flat, shadeMaterial)
      shade.renderOrder = 1
      this.types.push({ mesh: instanced(make(), material), shade, data, starts, attr, misc })
    })
  }

  update(grid: ChunkGrid) {
    const near = grid.visible.filter((i) => grid.chunks[i].distance < RANGE + 55)
    const key = near.join()
    if (key === this.key) return
    this.key = key
    for (const { mesh, shade, data, starts, attr, misc } of this.types) {
      let k = 0
      for (const c of near)
        for (let i = starts[c]; i < starts[c + 1]; i++, k++) {
          const o = i * 7
          attr.setXYZW(k, data[o], data[o + 1], data[o + 2], data[o + 3])
          misc.setXYZ(k, data[o + 4], data[o + 5], data[o + 6])
        }
      for (const a of [attr, misc]) { a.clearUpdateRanges(); a.addUpdateRange(0, k * a.itemSize); a.needsUpdate = true }
      for (const m of [mesh, shade]) { (m.geometry as THREE.InstancedBufferGeometry).instanceCount = k; m.visible = k > 0 }
    }
  }
}

/** Puffy clouds that drift around the globe and drop soft shadows. */
export class Clouds {
  readonly group = new THREE.Group()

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
      for (const [g, mat] of [[cloudPuff(v + 1), material], [flat, shadow]] as const) {
        const ig = new THREE.InstancedBufferGeometry()
        ig.index = g.index
        for (const key in g.attributes) ig.setAttribute(key, g.attributes[key])
        ig.setAttribute('aPlace', new THREE.InstancedBufferAttribute(pos, 4))
        ig.setAttribute('aMisc', new THREE.InstancedBufferAttribute(misc, 3))
        ig.instanceCount = per
        const mesh = new THREE.Mesh(ig, mat)
        mesh.frustumCulled = false
        if (mat === shadow) mesh.renderOrder = 2
        this.group.add(mesh)
      }
    }
  }
}

/** Sky gradient, atmosphere glow and stars, all from one full-screen triangle. */
export function createSky() {
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 1, 3, -1, 1, -1, 3, 1], 3))
  const mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
    uniforms: { ...shared, uInv: { value: new THREE.Matrix4() } },
    depthWrite: false, depthTest: false,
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
  mesh.renderOrder = -10
  mesh.onBeforeRender = (_r, _s, camera) => {
    const m = (mesh.material as THREE.ShaderMaterial).uniforms.uInv.value as THREE.Matrix4
    m.multiplyMatrices(camera.matrixWorld, (camera as THREE.PerspectiveCamera).projectionMatrixInverse)
  }
  return mesh
}
