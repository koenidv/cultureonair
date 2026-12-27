import * as THREE from 'three'
import type { Flight } from './flight'

const COUNT = 64, AHEAD = 26, BEHIND = 40, REACH = 34
const SHUTTER = 0.15 // seconds of travel each streak spans

/**
 * Still air that the helicopter flies through. Motes hang in the world and never turn with her; each is drawn as a streak
 * along the relative wind, which blows against her direction of travel. In a turn that is not where the nose points:
 * momentum carries her on along the old course, so the wind meets her from the outside of the curve.
 */
export class Wind {
  readonly mesh: THREE.Mesh
  private motes = Array.from({ length: COUNT }, () => new THREE.Vector3())
  private now = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3)
  private then = new THREE.InstancedBufferAttribute(new Float32Array(COUNT * 3), 3)
  private alpha = new THREE.InstancedBufferAttribute(new Float32Array(COUNT), 1)
  private width = { value: 0.3 }
  private active = false
  private p = new THREE.Vector3()
  private course = new THREE.Vector3()
  private x = new THREE.Vector3()
  private y = new THREE.Vector3()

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
  update(flight: Flight, view: THREE.Matrix4) {
    this.mesh.visible = flight.boost > 0.02
    if (!this.mesh.visible) { this.active = false; return }
    const { course, x, y, p } = this, at = flight.object.position, speed = flight.velocity.length()
    if (speed > 1) course.copy(flight.velocity).divideScalar(speed)
    x.crossVectors(course, flight.up).normalize()
    y.crossVectors(x, course)
    this.motes.forEach((mote, i) => {
      if (!this.active) this.place(mote, at, Math.random() * (AHEAD + BEHIND) - BEHIND)
      p.copy(mote).sub(at)
      let ahead = p.dot(course), off = Math.hypot(p.dot(x), p.dot(y))
      if (ahead < -BEHIND || ahead > AHEAD + 8 || off > REACH) {
        this.place(mote, at, AHEAD - Math.random() * 8)
        p.copy(mote).sub(at)
        ahead = p.dot(course); off = Math.hypot(p.dot(x), p.dot(y))
      }
      const fade = Math.min(1, (AHEAD - ahead) / 16, (ahead + BEHIND) / 16, (REACH - off) / 8)
      this.alpha.setX(i, Math.max(0, fade) * flight.boost)
      p.copy(mote).applyMatrix4(view); this.now.setXYZ(i, p.x, p.y, p.z)
      p.copy(mote).addScaledVector(course, speed * SHUTTER).applyMatrix4(view); this.then.setXYZ(i, p.x, p.y, p.z)
    })
    this.active = true
    this.width.value = 0.3 + 0.2 * flight.kick
    this.now.needsUpdate = this.then.needsUpdate = this.alpha.needsUpdate = true
  }

  /** Somewhere in a ring around the course, `ahead` of the helicopter. */
  private place(mote: THREE.Vector3, at: THREE.Vector3, ahead: number) {
    const a = Math.random() * Math.PI * 2, r = 5 + 21 * Math.random()
    mote.copy(at).addScaledVector(this.course, ahead).addScaledVector(this.x, Math.cos(a) * r).addScaledVector(this.y, Math.sin(a) * r * 0.7)
  }
}
