import * as THREE from 'three'
import type { Flight } from './flight'

const COUNT = 80, AHEAD = 60, BEHIND = 34
const SHUTTER = 0.15 // seconds of flight each streak spans

/**
 * Air streaming past the helicopter: straight back along its nose, at the speed it really flies. True motion blur would
 * also smear sideways while the camera swings through a turn. That is correct, but reads as wind from the side.
 */
export class Wind {
  readonly mesh: THREE.Mesh
  private motes = Array.from({ length: COUNT }, () => new THREE.Vector3())
  private now = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3)
  private then = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3)
  private alpha = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1)
  private width = { value: 0.3 }
  private active = false
  private matrix = new THREE.Matrix4()
  private p = new THREE.Vector3()

  constructor() {
    const g = new THREE.InstancedBufferGeometry(), quad = new THREE.PlaneGeometry(1, 1)
    g.index = quad.index
    g.setAttribute('position', quad.attributes.position)
    g.setAttribute('aNow', this.now)
    g.setAttribute('aThen', this.then)
    g.setAttribute('aAlpha', this.alpha)
    g.instanceCount = COUNT
    this.mesh = new THREE.Mesh(g, new THREE.ShaderMaterial({
      uniforms: { uWidth: this.width }, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      // both ends arrive in camera space
      vertexShader: `attribute vec3 aNow, aThen; attribute float aAlpha; uniform float uWidth; varying vec2 v; varying float vA;
        void main(){ v = position.xy*2.; vec3 p = mix(aNow, aThen, position.y+.5);
          vec2 d = aThen.xy*aNow.z-aNow.xy*aThen.z; d /= max(length(d),1e-4);
          p.xy += vec2(-d.y,d.x)*position.x*uWidth;
          vA = aAlpha*smoothstep(8.,22.,-max(aNow.z,aThen.z));
          gl_Position = vA > .001 ? projectionMatrix*vec4(p,1.) : vec4(2.,2.,2.,1.); }`,
      fragmentShader: 'varying vec2 v; varying float vA; void main(){ gl_FragColor = vec4(1.,1.,1.,vA*.8*(1.-v.y*v.y)*(1.-abs(v.x))); }',
    }))
    this.mesh.frustumCulled = false
    this.mesh.renderOrder = 9
    this.mesh.visible = false
  }

  /** `view` maps world to camera space, without the camera's shake. */
  update(dt: number, flight: Flight, view: THREE.Matrix4) {
    this.mesh.visible = flight.boost > 0.02
    if (!this.mesh.visible) { this.active = false; return }
    // Motes live in the upright frame of the helicopter, which follows its heading but not its banking.
    const toCamera = this.matrix.multiplyMatrices(view, flight.object.matrixWorld)
    const step = Math.max(flight.speed, 0) * dt, length = Math.max(flight.speed, 0) * SHUTTER
    this.motes.forEach((mote, i) => {
      if (!this.active) this.place(mote, -AHEAD + Math.random() * (AHEAD + BEHIND))
      mote.z += step
      if (mote.z > BEHIND) this.place(mote, -AHEAD + (mote.z - BEHIND) % 10)
      const p = this.p, fade = Math.min(1, (mote.z + AHEAD) / 22, (BEHIND - mote.z) / 20)
      this.alpha.setX(i, Math.max(0, fade) * flight.boost)
      p.copy(mote).applyMatrix4(toCamera); this.now.setXYZ(i, p.x, p.y, p.z)
      p.copy(mote).setZ(mote.z - length).applyMatrix4(toCamera); this.then.setXYZ(i, p.x, p.y, p.z)
    })
    this.active = true
    this.width.value = 0.3 + 0.2 * flight.kick
    this.now.needsUpdate = this.then.needsUpdate = this.alpha.needsUpdate = true
  }

  /** Somewhere in a ring around the flight path. */
  private place(mote: THREE.Vector3, z: number) {
    const a = Math.random() * Math.PI * 2, r = 5 + 23 * Math.random()
    mote.set(Math.cos(a) * r, Math.sin(a) * r * 0.7, z)
  }
}
