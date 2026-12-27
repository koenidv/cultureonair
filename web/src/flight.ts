import * as THREE from 'three'
import { clamp, ease, mapClamped, northAt, RADIUS, shared, toCoord, toDirection, type Coord } from './world'
import { helicopter } from './models'
import { toy } from './shaders'
import type { Controls } from './input'

const SPEED = 27, BOOST = 3
const MIN_ELEVATION = 32, MAX_ELEVATION = 1000

/** Arcade helicopter: quick to answer, with enough weight that starting, stopping and turning feel good. */
export class Flight {
  readonly object = new THREE.Group()
  /** Unit vector from the planet's centre to the helicopter. */
  readonly up = new THREE.Vector3()
  readonly forward = new THREE.Vector3()
  elevation = 46
  /** 0 to 1, how hard the turbines are pushing right now. */
  boost = 0
  /** Decays from 1 after the moment of ignition. */
  kick = 0
  onBoost: () => void = () => {}
  /** World space, tangent to the globe. Lags behind the nose in turns. */
  readonly velocity = new THREE.Vector3()
  private pitch = 0
  private bank = 0
  private yaw = 0
  private climb = 0
  private boosting = false
  private time = 0
  private inner = new THREE.Group()
  private rotor: THREE.Object3D
  private tail: THREE.Object3D
  private effects = { uTime: shared.uTime, uBoost: { value: 0 }, uKick: { value: 0 } }
  private shock: THREE.Mesh
  private right = new THREE.Vector3()
  private back = new THREE.Vector3()
  private matrix = new THREE.Matrix4()

  constructor(start: Coord, heading: number) {
    toDirection(start, this.up)
    northAt(this.up, this.forward).applyAxisAngle(this.up, -THREE.MathUtils.degToRad(heading))
    const paint = new THREE.ShaderMaterial({
      uniforms: { ...shared },
      vertexShader: /* glsl */ `
        attribute vec4 aColor; varying vec3 vN, vPos, vL; varying vec4 vC;
        void main(){ vec4 w = modelMatrix*vec4(position,1.); vPos = w.xyz; vL = position; vC = aColor;
          vN = normalize(mat3(modelMatrix)*normal); gl_Position = projectionMatrix*viewMatrix*w; }`,
      fragmentShader: /* glsl */ `
        uniform vec3 uSun; varying vec3 vN, vPos, vL; varying vec4 vC; ${toy}
        float cut(float d){ float w = fwidth(d); return smoothstep(-w,w,d); }
        float box(vec2 p, vec2 c, vec2 h, float r){ vec2 q = abs(p-c)-h+r; return r-length(max(q,0.))-min(max(q.x,q.y),0.); }
        void main(){
          vec3 v = normalize(cameraPosition-vPos), n = normalize(vN), up = normalize(vPos), c = vC.rgb;
          float glass = 0.;
          if (vC.a > 3.5) {
            // livery: orange over navy with a cream line that sweeps up along the boom
            float sweep = vL.y+.42-smoothstep(.6,4.6,vL.z)*.98;
            c = mix(vec3(.153,.212,.373), c, cut(sweep));
            c = mix(c, vec3(1.,.955,.865), cut(.075-abs(sweep-.10)));
            // wrap-around canopy with slim pillars, one cabin window per side
            float front = min(vL.y+.30+.10*vL.z*0., -(vL.z+1.02-(vL.y-.2)*.42));
            glass = cut(front)*cut(.98-vL.y);
            float pillar = max(cut(.045-abs(vL.x)), cut(.05-abs(vL.z+2.02-(vL.y-.2)*.42)));
            glass *= 1.-pillar*step(-9.,vL.z);
            float side = step(.75,abs(vL.x));
            glass = max(glass, side*cut(box(vL.zy, vec2(.05,.42), vec2(.68,.40), .2)));
            float door = abs(box(vL.zy, vec2(.05,.05), vec2(.86,.95), .26));
            c *= 1.-.30*side*cut(.018-door);
            vec3 r = reflect(-v,n); float sky = dot(r,up);
            vec3 tint = mix(vec3(.10,.17,.34), vec3(.50,.78,.97), smoothstep(-.15,.95,sky));
            tint += smoothstep(.02,.0,abs(sky-.52+.05*sin(vL.z*3.)))*.16;
            c = mix(c, tint, glass);
          }
          c = toyShade(c, n, v, up, uSun, mix(.55,1.3,glass));
          gl_FragColor = vec4(c,1.);
        }`,
    })
    const m = helicopter()
    this.rotor = new THREE.Mesh(m.rotor, paint)
    this.rotor.position.set(0, 2.6, 0.25)
    const disc = new THREE.Mesh(new THREE.CircleGeometry(4.85, 64).rotateX(-Math.PI / 2), new THREE.ShaderMaterial({
      transparent: true, depthWrite: false, side: THREE.DoubleSide, uniforms: this.effects,
      vertexShader: 'varying vec2 v; void main(){ v = position.xz/4.85; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: `varying vec2 v; uniform float uTime, uBoost;
        void main(){ float r = length(v), a = atan(v.y,v.x);
          float s = pow(.5+.5*sin(a*4.+uTime*19.),3.);
          float k = (.05+.16*s)*smoothstep(.12,.4,r)*smoothstep(1.,.97,r) + (.16+.3*uBoost)*smoothstep(.93,.96,r)*smoothstep(1.,.98,r);
          gl_FragColor = vec4(1.,.99,.95,k*(1.+uBoost*.5)); }`,
    }))
    disc.position.set(0, 2.5, 0.25)
    disc.renderOrder = 6
    this.tail = new THREE.Mesh(m.tail, paint)
    this.tail.position.set(0.24, 1.55, 6.75)
    this.inner.add(new THREE.Mesh(m.body, paint), this.rotor, disc, this.tail, this.flames())
    this.shock = this.shockwave()
    this.object.add(this.inner, this.shock)
    this.place()
  }

  get coord() { return toCoord(this.up) }
  get speed() { return this.velocity.length() * Math.sign(this.velocity.dot(this.forward) || 1) }
  /** Speed relative to cruising at the current altitude. 1 is flat out, 3 flat out on turbo. */
  get pace() { return this.velocity.length() / (SPEED * this.reach) }
  /** The higher you are the more ground you cover, which keeps the pace constant on screen. */
  private get reach() { return mapClamped(this.elevation, 46, MAX_ELEVATION, 1, 5) }

  /** Compass heading in degrees, clockwise from north. */
  get heading() {
    const n = northAt(this.up), e = this.right.crossVectors(n, this.up)
    return (THREE.MathUtils.radToDeg(Math.atan2(this.forward.dot(e), this.forward.dot(n))) + 360) % 360
  }

  /** Drawn larger on the map so she stays easy to spot. */
  setScale(target: number, dt: number) { this.inner.scale.setScalar(this.inner.scale.x + (target - this.inner.scale.x) * ease(2.4, dt)) }

  update(dt: number, input: Controls) {
    this.time += dt
    const { up, forward, velocity } = this, top = SPEED * this.reach
    // Turbo on its own flies straight ahead.
    const pitchIn = input.boost && !input.forward ? 1 : input.forward

    if (input.boost && !this.boosting) {
      this.kick = 1
      velocity.addScaledVector(forward, top * 1.1) // the shove
      this.onBoost()
    }
    this.boosting = input.boost
    this.boost += (Number(input.boost) - this.boost) * ease(input.boost ? 7 : 2.2, dt)
    this.kick *= Math.exp(-3.2 * dt)

    this.pitch += (pitchIn - this.pitch) * ease(5, dt)
    // Standing still she spins on the spot; the faster she flies, the more a turn becomes a banked carve.
    const carve = clamp(this.pace, 0, 1), into = this.yaw / mapClamped(carve, 0, 1, 74, 48)
    this.yaw += (input.turn * mapClamped(carve, 0, 1, 74, 48) - this.yaw) * ease(4.5, dt)
    this.bank += (into * (0.07 + 0.45 * carve) - this.bank) * ease(4, dt)
    this.climb += (input.lift - this.climb) * ease(1.9, dt)
    this.elevation = clamp(this.elevation * Math.exp(this.climb * 0.36 * dt), MIN_ELEVATION, MAX_ELEVATION)

    forward.applyAxisAngle(up, -THREE.MathUtils.degToRad(this.yaw * dt))
    this.right.crossVectors(forward, up)

    // In a carve she slides slightly into the turn. Without forward speed there is no sideways force at all.
    let vf = velocity.dot(forward), vs = velocity.dot(this.right)
    const drag = 1.7, limit = top * (1 + (BOOST - 1) * this.boost)
    vf += (this.pitch * limit * (this.pitch < 0 ? 0.55 : 1) - vf) * ease(drag * (1 + this.boost * 1.4), dt)
    vs += (input.turn * top * 0.125 * carve * carve - vs) * ease(3, dt)
    velocity.copy(forward).multiplyScalar(vf).addScaledVector(this.right, vs)

    up.addScaledVector(velocity, dt / (RADIUS + this.elevation)).normalize()
    forward.addScaledVector(up, -forward.dot(up)).normalize()
    velocity.addScaledVector(up, -velocity.dot(up))

    const t = this.time, buzz = this.boost * 0.006
    this.inner.rotation.set(
      -this.pitch * 0.23 - this.boost * 0.13 - this.kick * 0.16 + this.climb * 0.07 + Math.sin(t * 1.3) * 0.014 + Math.sin(t * 61) * buzz,
      0,
      -this.bank + Math.sin(t * 1.7) * 0.016 + Math.sin(t * 53) * buzz,
      'YXZ',
    )
    this.inner.position.y = Math.sin(t * 1.6) * 0.22
    this.rotor.rotation.y = (this.rotor.rotation.y + dt * (19 + 9 * this.boost + 3 * this.climb)) % (Math.PI * 2)
    this.tail.rotation.x = (this.tail.rotation.x + dt * 27) % (Math.PI * 2)
    this.effects.uBoost.value = this.boost
    this.effects.uKick.value = this.kick
    this.shock.visible = this.kick > 0.04
    this.shock.scale.setScalar(1.5 + (1 - this.kick) * 13)
    this.shock.position.z = 5 + (1 - this.kick) * 14
    this.place()
  }

  private place() {
    this.right.crossVectors(this.forward, this.up)
    this.matrix.makeBasis(this.right, this.up, this.back.copy(this.forward).negate())
    this.object.quaternion.setFromRotationMatrix(this.matrix)
    this.object.position.copy(this.up).multiplyScalar(RADIUS + this.elevation)
    shared.uPlayer.value.copy(this.object.position)
  }

  // --- turbo effects -------------------------------------------------------------------------

  private flames() {
    const g = new THREE.Group()
    const material = new THREE.ShaderMaterial({
      uniforms: this.effects, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: `uniform float uTime, uBoost, uKick; varying float vT; varying vec3 vN, vV;
        void main(){ vT = position.z; vec3 p = position; float k = uBoost*(1.+uKick*1.1);
          p.xy *= (.55+.45*k)*(1.+.12*sin(uTime*70.+p.z*5.)); p.z *= k*(.86+.14*sin(uTime*47.)+.08*sin(uTime*91.));
          vec4 m = modelViewMatrix*vec4(p,1.); vN = normalMatrix*normal; vV = -m.xyz; gl_Position = projectionMatrix*m; }`,
      fragmentShader: `uniform float uBoost; varying float vT; varying vec3 vN, vV;
        void main(){ float t = clamp(vT/6.,0.,1.), f = .45+.55*pow(abs(dot(normalize(vN),normalize(vV))),1.4);
          vec3 c = mix(vec3(1.,.86,.36), vec3(1.,.66,.12), smoothstep(.0,.3,t)); c = mix(c, vec3(1.,.36,.12), smoothstep(.4,1.,t));
          gl_FragColor = vec4(c, min(1.,f*1.7)*pow(1.-t,.8)*smoothstep(.02,.3,uBoost)); }`,
    })
    for (const s of [-1, 1]) {
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(0.08, 0.42, 6, 18, 12, true).translate(0, 3, 0).rotateX(Math.PI / 2), material)
      cone.position.set(s * 0.57, 1.31, 2.56)
      cone.rotation.set(-0.2, s * 0.13, 0)
      cone.renderOrder = 7
      g.add(cone)
    }
    return g
  }

  private shockwave() {
    const mesh = new THREE.Mesh(new THREE.RingGeometry(0.62, 1, 64), new THREE.ShaderMaterial({
      uniforms: this.effects, transparent: true, depthWrite: false, side: THREE.DoubleSide,
      vertexShader: 'varying vec2 v; void main(){ v = position.xy; gl_Position = projectionMatrix*modelViewMatrix*vec4(position,1.); }',
      fragmentShader: 'uniform float uKick; varying vec2 v; void main(){ float r = (length(v)-.62)/.38; gl_FragColor = vec4(1.,.97,.9, uKick*uKick*.75*pow(r,2.)*smoothstep(1.,.86,r)); }',
    }))
    mesh.renderOrder = 7
    mesh.visible = false
    return mesh
  }
}

export type View = 'chase' | 'map' | 'intro'

export class ChaseCamera {
  readonly camera = new THREE.PerspectiveCamera(45, 1, 2, 6000)
  view: View = 'intro'
  private yaw = 0
  private drag = 0
  private pitch = 0.5
  private distance = 40
  private lift = 0
  private shift = 0
  private fov = 44
  private time = 0
  /** World to camera without the shake, for motion blur. */
  readonly steady = new THREE.Matrix4()
  private at = new THREE.Vector3()
  private heading = new THREE.Vector3()
  private look = new THREE.Vector3()
  private axis = new THREE.Vector3()

  constructor(flight: Flight) { this.heading.copy(flight.forward) }

  toggle() { this.view = this.view === 'chase' ? 'map' : 'chase' }
  orbit(dx: number) { this.drag -= dx * 0.006 }

  update(dt: number, flight: Flight, dragging: boolean) {
    this.time += dt
    const { up } = flight, cam = this.camera, portrait = cam.aspect < 0.8
    // The camera carries its own heading that trails the helicopter's, for soft turns.
    this.heading.lerp(flight.forward, this.view === 'intro' ? 1 : ease(3.6, dt))
    this.heading.addScaledVector(up, -this.heading.dot(up)).normalize()
    if (!dragging && flight.pace > 0.2) this.drag *= 1 - ease(1.3, dt)

    const horizon = Math.acos(RADIUS / (RADIUS + flight.elevation + this.distance * Math.sin(this.pitch)))
    let pitch: number, distance: number, yaw = this.drag, lift = 0, fov = portrait ? 62 : 50, side = 0
    if (this.view === 'intro') {
      pitch = 0.16; distance = portrait ? 38 : 24; fov = portrait ? 50 : 42
      yaw += Math.PI * 0.8 + Math.sin(this.time * 0.22) * 0.25
      lift = portrait ? -0.01 : 0.05; side = portrait ? 0 : 0.215 * Math.min(1.25, cam.aspect / 1.6)
    } else if (this.view === 'chase') {
      // Frame the helicopter, the horizon above it and the ground right below it, at any altitude:
      // that landing ring is what decides which country is on air.
      distance = 52 + clamp(flight.elevation - 46, 0, 120) * 0.35
      const h = flight.elevation + distance * Math.sin(this.pitch), back = distance * Math.cos(this.pitch)
      const below = Math.atan2(h, back), half = THREE.MathUtils.degToRad(fov / 2)
      pitch = Math.min(Math.max(horizon + half * 0.5, below - half * 0.64), 1.5)
      pitch -= flight.boost * 0.09 // look further ahead at speed
      lift = -0.05
    } else {
      pitch = 1.5; distance = 175 + flight.elevation * 0.55
    }
    // Turbo: she leaps away from the camera while the lens opens up.
    fov += clamp(flight.pace, 0, 1) * 4 + flight.boost * 15 + flight.kick * 5
    distance *= 1 + flight.kick * 0.2 - flight.boost * 0.06

    const intro = this.view === 'intro', k = ease(intro ? 3 : 2.4, dt)
    this.pitch += (pitch - this.pitch) * k
    this.distance += (distance - this.distance) * ease(intro ? 3 : 2.4 + flight.kick * 5, dt)
    this.lift += (lift - this.lift) * k
    this.shift += (side - this.shift) * k
    this.yaw += (yaw - this.yaw) * (intro ? k : ease(dragging ? 14 : 2.6, dt))
    this.fov += (fov - this.fov) * ease(3 + flight.kick * 6, dt)
    cam.fov = this.fov
    cam.updateProjectionMatrix()

    // view direction: heading, turned by yaw, tipped down by pitch
    this.look.copy(this.heading).applyAxisAngle(up, this.yaw)
    this.axis.crossVectors(this.look, up)
    this.look.applyAxisAngle(this.axis, -this.pitch)
    cam.up.crossVectors(this.axis, this.look)
    const shake = flight.boost * 0.09 + flight.kick * 0.35, t = this.time
    this.axis.normalize()
    this.at.copy(flight.object.position)
      .addScaledVector(this.look, -this.distance)
      .addScaledVector(cam.up, -this.lift * this.distance)
      .addScaledVector(this.axis, -this.shift * this.distance)
    cam.position.copy(this.at)
      .addScaledVector(cam.up, (Math.sin(t * 47) + Math.sin(t * 31.7)) * shake * 0.5)
      .addScaledVector(this.axis, (Math.sin(t * 41.3) + Math.sin(t * 27.1)) * shake * 0.5)
    cam.lookAt(this.axis.copy(cam.position).add(this.look))
    this.steady.makeRotationFromQuaternion(cam.quaternion).setPosition(this.at).invert()
    cam.updateMatrixWorld()
  }
}
