import * as THREE from 'three'

/** Shared constants and helpers. World units match the original Unity project. */
export const RADIUS = 768
export const HEIGHT_MAX = 16

/** Uniforms every material in the scene reads, so light and time stay in sync. */
export const shared = {
  uTime: { value: 0 },
  uSun: { value: new THREE.Vector3(0, 1, 0) },
  uPlayer: { value: new THREE.Vector3(0, RADIUS + 100, 0) },
}

export type Coord = { lat: number; lon: number }

export const clamp = (x: number, a: number, b: number) => Math.min(b, Math.max(a, x))
export const mapClamped = (x: number, a: number, b: number, c: number, d: number) =>
  c + ((clamp(x, a, b) - a) / (b - a)) * (d - c)
/** Frame-rate independent smoothing factor. */
export const ease = (rate: number, dt: number) => 1 - Math.exp(-rate * dt)

export function toDirection({ lat, lon }: Coord, out = new THREE.Vector3()) {
  const a = THREE.MathUtils.degToRad(lat), o = THREE.MathUtils.degToRad(lon)
  return out.set(Math.cos(a) * Math.sin(o), Math.sin(a), Math.cos(a) * Math.cos(o))
}

export function toCoord(p: THREE.Vector3): Coord {
  return {
    lat: THREE.MathUtils.radToDeg(Math.asin(clamp(p.y / p.length(), -1, 1))),
    lon: THREE.MathUtils.radToDeg(Math.atan2(p.x, p.z)),
  }
}

export const northAt = (up: THREE.Vector3, out = new THREE.Vector3()) =>
  out.set(0, 1, 0).addScaledVector(up, -up.y).normalize()

// --- cube-sphere chunks, shared by terrain and props ------------------------------------------
export const CHUNKS = 16
export const FACES = [
  [[1, 0, 0], [0, 0, -1], [0, 1, 0]],
  [[-1, 0, 0], [0, 0, 1], [0, 1, 0]],
  [[0, 1, 0], [1, 0, 0], [0, 0, -1]],
  [[0, -1, 0], [1, 0, 0], [0, 0, 1]],
  [[0, 0, 1], [1, 0, 0], [0, 1, 0]],
  [[0, 0, -1], [-1, 0, 0], [0, 1, 0]],
].map((f) => f.map((v) => new THREE.Vector3(...(v as [number, number, number]))))

/** tan() warp keeps the cells of a cube-sphere nearly equal in size. */
export const faceDirection = (face: number, u: number, v: number, out = new THREE.Vector3()) => {
  const [n, a, b] = FACES[face]
  return out.copy(n)
    .addScaledVector(a, Math.tan((u * Math.PI) / 4))
    .addScaledVector(b, Math.tan((v * Math.PI) / 4))
    .normalize()
}

export function chunkOf(x: number, y: number, z: number) {
  const ax = Math.abs(x), ay = Math.abs(y), az = Math.abs(z)
  const face = ax >= ay && ax >= az ? (x > 0 ? 0 : 1) : ay >= az ? (y > 0 ? 2 : 3) : z > 0 ? 4 : 5
  const [n, a, b] = FACES[face]
  const d = n.x * x + n.y * y + n.z * z
  const cell = (t: number) =>
    Math.min(CHUNKS - 1, Math.floor(((Math.atan(t / d) / (Math.PI / 4) + 1) / 2) * CHUNKS))
  const u = cell(a.x * x + a.y * y + a.z * z), v = cell(b.x * x + b.y * y + b.z * z)
  return (face * CHUNKS + v) * CHUNKS + u
}

type Chunk = { face: number; u: number; v: number; dir: THREE.Vector3; sphere: THREE.Sphere; distance: number }

/** Works out which chunks can be seen this frame. */
export class ChunkGrid {
  readonly chunks: Chunk[] = []
  readonly visible: number[] = []
  private frustum = new THREE.Frustum()
  private matrix = new THREE.Matrix4()
  private ball = new THREE.Sphere()
  private eye = new THREE.Vector3()

  constructor() {
    for (let face = 0; face < 6; face++)
      for (let j = 0; j < CHUNKS; j++)
        for (let i = 0; i < CHUNKS; i++) {
          const u = -1 + (2 * i) / CHUNKS, v = -1 + (2 * j) / CHUNKS, h = 1 / CHUNKS
          const dir = faceDirection(face, u + h, v + h)
          const corner = faceDirection(face, u, v).multiplyScalar(RADIUS)
          const centre = dir.clone().multiplyScalar(RADIUS + HEIGHT_MAX / 2)
          const r = Math.max(corner.distanceTo(centre), faceDirection(face, u + 2 * h, v).multiplyScalar(RADIUS).distanceTo(centre))
          this.chunks.push({ face, u, v, dir, sphere: new THREE.Sphere(centre, r + HEIGHT_MAX), distance: 0 })
        }
  }

  /** Is anything of a ball around this point (a unit direction and a height) on screen and above the horizon? */
  sees(x: number, y: number, z: number, height: number, radius: number) {
    const b = this.ball
    b.center.set(x, y, z).multiplyScalar(height)
    b.radius = radius
    const d = this.eye.length()
    const reach = Math.acos(Math.min(1, RADIUS / d)) + Math.acos(Math.min(1, RADIUS / height)) + radius / RADIUS
    return this.eye.dot(b.center) / (d * height) > Math.cos(Math.min(Math.PI, reach)) && this.frustum.intersectsSphere(b)
  }

  update(camera: THREE.PerspectiveCamera) {
    this.frustum.setFromProjectionMatrix(this.matrix.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse))
    const d = this.eye.copy(camera.position).length()
    const reach = Math.acos(Math.min(1, RADIUS / d)) + Math.acos(RADIUS / (RADIUS + HEIGHT_MAX + 8)) + 0.075
    const horizon = Math.cos(Math.min(Math.PI, reach))
    this.visible.length = 0
    this.chunks.forEach((c, i) => {
      if (c.dir.dot(camera.position) / d < horizon || !this.frustum.intersectsSphere(c.sphere)) return
      c.distance = c.sphere.center.distanceTo(camera.position)
      this.visible.push(i)
    })
  }
}
