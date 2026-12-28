import * as THREE from 'three'
import { mergeGeometries, mergeVertices } from 'three/examples/jsm/utils/BufferGeometryUtils.js'

type Vec = [number, number, number]
type Place = { at?: Vec; rot?: Vec; scale?: Vec | number; tint?: number }

/** Bakes colour (and a "takes the instance tint" flag) into a transformed part. */
export function part(geometry: THREE.BufferGeometry, color: string, { at, rot, scale, tint = 0 }: Place = {}) {
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone()
  g.deleteAttribute('uv')
  const s = typeof scale === 'number' ? [scale, scale, scale] : scale ?? [1, 1, 1]
  g.applyMatrix4(new THREE.Matrix4().compose(
    new THREE.Vector3(...(at ?? [0, 0, 0])),
    new THREE.Quaternion().setFromEuler(new THREE.Euler(...(rot ?? [0, 0, 0]))),
    new THREE.Vector3(...(s as Vec)),
  ))
  const n = g.attributes.position.count
  const c = new THREE.Color().setStyle(color, THREE.LinearSRGBColorSpace) // keep display-space values
  const col = new Float32Array(n * 4)
  for (let i = 0; i < n; i++) col.set([c.r, c.g, c.b, tint], i * 4)
  g.setAttribute('aColor', new THREE.BufferAttribute(col, 4))
  return g
}
/** Vertices are shared again after merging, so the GPU transforms each of them only once. */
export const merge = (parts: THREE.BufferGeometry[]) => mergeVertices(mergeGeometries(parts)!)

const ball = (d = 1) => {
  const g = new THREE.IcosahedronGeometry(1, d)
  g.setAttribute('normal', g.attributes.position.clone()) // smooth, not faceted
  return g
}
const box = (x: number, y: number, z: number) => new THREE.BoxGeometry(x, y, z)

function roof(w: number, h: number, d: number) {
  const s = new THREE.Shape([new THREE.Vector2(-w / 2, 0), new THREE.Vector2(w / 2, 0), new THREE.Vector2(0, h)])
  return new THREE.ExtrudeGeometry(s, { depth: d, bevelEnabled: false }).translate(0, 0, -d / 2)
}

function conifer(sides = 8, far = false) {
  const cone = (r: number, h: number) => new THREE.ConeGeometry(r, h, sides, 1, far)
  return merge([
    part(new THREE.CylinderGeometry(0.16, 0.2, 0.8, far ? 3 : 6, 1, far), '#8a5a3c', { at: [0, 0.35, 0] }),
    part(cone(1.12, 1.7), '#2f9a68', { at: [0, 1.35, 0], tint: 1 }),
    part(cone(0.9, 1.5), '#37a870', { at: [0, 2.15, 0], tint: 1 }),
    part(cone(0.62, 1.3), '#45b87b', { at: [0, 2.95, 0], tint: 1 }),
  ])
}
function broadleaf(detail = 1, far = false, crown = 1) {
  return merge([
    part(new THREE.CylinderGeometry(0.15, 0.22, 1.1, far ? 3 : crown > 1 ? 10 : 6, 1, far), '#94613f', { at: [0, 0.5, 0] }),
    part(ball(crown), '#4fb85c', { at: [0, 1.8, 0], scale: [1.15, 1.02, 1.15], tint: 1 }),
    part(ball(detail), '#5fc763', { at: [0.55, 2.25, 0.25], scale: 0.68, tint: 1 }),
    part(ball(detail), '#46ad57', { at: [-0.6, 1.65, 0.35], scale: 0.66, tint: 1 }),
  ])
}
/** From very far away a tree is just a dab of colour. */
const speck = (shape: THREE.BufferGeometry, y: number, color: string, scale = 1) => merge([part(shape, color, { at: [0, y, 0], scale, tint: 1 })])
function palm() {
  const parts = [0, 1, 2].map((i) =>
    part(new THREE.CylinderGeometry(0.13, 0.17, 0.95, 6), i % 2 ? '#b98556' : '#a97548', {
      at: [0.08 * i * i, 0.45 + i * 0.85, 0], rot: [0, 0, -0.1 - i * 0.1],
    }))
  for (let i = 0; i < 7; i++) {
    const a = (i / 7) * Math.PI * 2
    const leaf = new THREE.ConeGeometry(0.34, 1.7, 4).rotateZ(-Math.PI / 2 - 0.42).scale(1, 0.5, 1).translate(0.8, -0.14, 0).rotateY(a)
    leaf.computeVertexNormals()
    parts.push(part(leaf, i % 2 ? '#4fc06a' : '#3fb060', { at: [0.32, 2.75, 0], tint: 1 }))
  }
  parts.push(part(ball(0), '#8a5a3c', { at: [0.45, 2.5, 0.15], scale: 0.17 }), part(ball(0), '#8a5a3c', { at: [0.22, 2.48, -0.14], scale: 0.17 }))
  return merge(parts)
}
function cactus() {
  const c = (r: number, h: number) => new THREE.CapsuleGeometry(r, h, 3, 8)
  return merge([
    part(c(0.3, 1.5), '#5dba74', { at: [0, 1, 0], tint: 1 }),
    part(c(0.17, 0.4), '#5dba74', { at: [0.5, 1.2, 0], tint: 1 }),
    part(c(0.15, 0.25), '#5dba74', { at: [0.3, 0.95, 0], rot: [0, 0, 1.57], tint: 1 }),
    part(c(0.16, 0.3), '#5dba74', { at: [-0.48, 1.5, 0], tint: 1 }),
    part(c(0.14, 0.2), '#5dba74', { at: [-0.3, 1.3, 0], rot: [0, 0, 1.57], tint: 1 }),
    part(ball(0), '#ff7fa5', { at: [0, 2.08, 0], scale: 0.17 }),
  ])
}
function house() {
  return merge([
    part(box(1.35, 0.95, 1.1), '#fff4e2', { at: [0, 0.45, 0] }),
    part(roof(1.65, 0.78, 1.32), '#ffffff', { at: [0, 0.9, 0], tint: 2 }),
    part(box(0.2, 0.5, 0.2), '#e9d6bf', { at: [0.4, 1.45, 0.2] }),
    part(box(0.26, 0.5, 0.06), '#7a5238', { at: [0, 0.25, 0.56] }),
    part(box(0.24, 0.24, 0.06), '#6fc6ef', { at: [0.42, 0.55, 0.56] }),
    part(box(0.24, 0.24, 0.06), '#6fc6ef', { at: [-0.42, 0.55, 0.56] }),
    part(box(0.06, 0.26, 0.5), '#6fc6ef', { at: [0.68, 0.55, 0] }),
    part(box(0.06, 0.26, 0.5), '#6fc6ef', { at: [-0.68, 0.55, 0] }),
  ])
}
function tower() {
  const parts = [
    part(box(1.15, 3.3, 1.15), '#ffffff', { at: [0, 1.6, 0], tint: 3 }),
    part(box(1.3, 0.16, 1.3), '#fff8ec', { at: [0, 3.3, 0] }),
    part(box(0.45, 0.35, 0.45), '#d9e4ee', { at: [0.2, 3.5, 0.1] }),
    part(new THREE.CylinderGeometry(0.03, 0.03, 0.9, 4), '#ff7f50', { at: [-0.3, 3.8, -0.2] }),
  ]
  for (let y = 0; y < 5; y++)
    for (const s of [-1, 1]) {
      parts.push(part(box(0.84, 0.26, 0.05), '#5fbbea', { at: [0, 0.6 + y * 0.58, s * 0.58] }))
      parts.push(part(box(0.05, 0.26, 0.84), '#5fbbea', { at: [s * 0.58, 0.6 + y * 0.58, 0] }))
    }
  return merge(parts)
}

/** Same order as the type ids written by tools/build_planet.py. The first model is for close-ups, later ones, if any, stand in from further away. */
export const PROPS = [
  [conifer(12), conifer(), conifer(6, true), speck(new THREE.ConeGeometry(1.05, 3.2, 5, 1, true), 2, '#38a970')],
  [broadleaf(1, false, 2), broadleaf(), broadleaf(0, true), speck(ball(0), 1.8, '#52ba5c', 1.3)], [palm()], [cactus()], [house()], [tower()],
]

export function cloudPuff(seed: number) {
  let s = seed * 97 + 13
  const r = () => ((s = (s * 16807) % 2147483647) / 2147483647)
  const parts = [], n = 5 + Math.floor(r() * 3)
  for (let i = 0; i < n; i++) {
    const t = (i / (n - 1)) * 2 - 1, size = (1 - t * t * 0.62) * (0.72 + r() * 0.35)
    parts.push(part(ball(2), '#ffffff', { at: [t * 2.1, size * 0.42, (r() - 0.5) * 1.1], scale: [size * 1.08, size * 0.82, size] }))
  }
  return merge(parts)
}

type Section = [z: number, y: number, halfWidth: number, top: number, bottom: number]
/** Skins a smooth hull over cross-sections, Catmull-Rom interpolated along Z. */
function loft(sections: Section[], rings = 72, segments = 48, square = 0.86) {
  const pos: number[] = [], idx: number[] = []
  const spline = (a: number, b: number, c: number, d: number, t: number) =>
    0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t)
  const soft = (v: number) => Math.sign(v) * Math.abs(v) ** square
  for (let r = 0; r <= rings; r++) {
    const f = (r / rings) * (sections.length - 1), i = Math.min(Math.floor(f), sections.length - 2)
    const at = (k: number) => sections[Math.min(Math.max(k, 0), sections.length - 1)]
    const [z, y, w, top, bottom] = [0, 1, 2, 3, 4].map((k) => spline(at(i - 1)[k], at(i)[k], at(i + 1)[k], at(i + 2)[k], f - i))
    for (let j = 0; j < segments; j++) {
      const a = (j / segments) * Math.PI * 2, c = soft(Math.cos(a)), n = soft(Math.sin(a))
      pos.push(Math.max(w, 0.001) * c, y + (n > 0 ? top : bottom) * n, z)
      if (r) {
        const p = r * segments + j, q = r * segments + ((j + 1) % segments)
        idx.push(p - segments, q - segments, p, q - segments, q, p)
      }
    }
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setIndex(idx)
  g.computeVertexNormals()
  return g
}

/** A sleek radio-station helicopter. Faces -Z, about 11 units long. Paint and glass live in its shader (tint 4). */
export function helicopter() {
  const ORANGE = '#ff8f1f', NAVY = '#27365f', STEEL = '#8e9ab5', CREAM = '#fff3dc'
  const cyl = (a: number, b: number, h: number, n = 20) => new THREE.CylinderGeometry(a, b, h, n)
  const sphere = new THREE.SphereGeometry(1, 28, 20)
  const plate = (pts: [number, number][], thick: number) => {
    const g = new THREE.ExtrudeGeometry(new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y))), { depth: thick, bevelEnabled: true, bevelSize: 0.05, bevelThickness: 0.04, bevelSegments: 2 })
    return g.translate(0, 0, -thick / 2).rotateY(-Math.PI / 2) // drawn in (z, y)
  }
  const tube = (pts: Vec[], r: number) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts.map((p) => new THREE.Vector3(...p))), 28, r, 10)
  const body = merge([
    part(loft([
      [-3.95, -0.5, 0.02, 0.02, 0.02], [-3.75, -0.48, 0.55, 0.36, 0.3], [-3.1, -0.36, 1.02, 0.82, 0.58], [-2.1, -0.16, 1.32, 1.24, 0.86],
      [-0.9, 0, 1.45, 1.42, 1.04], [0.4, 0.06, 1.4, 1.4, 1.06], [1.5, 0.2, 1.08, 1.12, 0.92], [2.5, 0.42, 0.62, 0.68, 0.6],
      [3.6, 0.58, 0.4, 0.42, 0.38], [5.2, 0.7, 0.28, 0.28, 0.26], [6.6, 0.8, 0.2, 0.2, 0.18], [6.75, 0.81, 0.02, 0.02, 0.02],
    ]), ORANGE, { tint: 4 }),
    // engine deck, intakes, exhausts
    part(loft([[-1.0, 1.36, 0.02, 0.02, 0.1], [-0.7, 1.42, 0.5, 0.3, 0.3], [0.2, 1.5, 0.72, 0.52, 0.5], [1.3, 1.36, 0.66, 0.5, 0.5], [2.3, 1.02, 0.36, 0.34, 0.4], [2.7, 0.92, 0.02, 0.02, 0.1]], 40, 28), ORANGE),
    ...[-1, 1].flatMap((s) => [
      ...[part(cyl(0.24, 0.2, 0.95, 28), STEEL), part(cyl(0.17, 0.17, 0.04, 28), '#1a2342', { at: [0, 0.47, 0] })]
        .map((g) => g.rotateX(Math.PI / 2 - 0.12).rotateY(s * 0.16).translate(s * 0.5, 1.36, 2.1)),
      part(sphere, '#1a2342', { at: [s * 0.52, 1.6, -0.35], scale: [0.18, 0.2, 0.3] }),
      // skids
      part(tube([[s * 1.42, -1.7, -2.5], [s * 1.42, -2.02, -2.05], [s * 1.42, -2.08, -1.3], [s * 1.42, -2.08, 0.6], [s * 1.42, -2.06, 1.7]], 0.09), NAVY),
      part(sphere, NAVY, { at: [s * 1.42, -1.7, -2.5], scale: 0.09 }),
      part(sphere, NAVY, { at: [s * 1.42, -2.06, 1.7], scale: 0.09 }),
      part(tube([[s * 0.5, -0.9, -1.15], [s * 1.1, -1.35, -1.15], [s * 1.42, -2.06, -1.15]], 0.075), NAVY),
      part(tube([[s * 0.5, -0.9, 0.75], [s * 1.1, -1.35, 0.75], [s * 1.42, -2.06, 0.75]], 0.075), NAVY),
      // stabilisers
      part(plate([[4.75, 0], [5.5, 0], [5.6, 1.35], [5.15, 1.35]], 0.05).rotateZ(-s * Math.PI / 2), ORANGE, { at: [0, 0.72, 0] }),
      part(plate([[4.95, 0.45], [5.72, 0.35], [5.85, 1.12], [5.4, 1.12]], 0.04), NAVY, { at: [s * 1.36, 0, 0] }),
      // broadcast speakers slung under the doors
      part(cyl(0.34, 0.16, 0.6, 24), CREAM, { at: [s * 1.12, -1.12, -0.35], rot: [-Math.PI / 2, 0, 0] }),
      part(cyl(0.27, 0.27, 0.02, 24), '#1a2342', { at: [s * 1.12, -1.12, -0.65], rot: [-Math.PI / 2, 0, 0] }),
    ]),
    part(plate([[5.75, 0.75], [6.6, 0.75], [7.35, 2.35], [6.75, 2.4]], 0.1), ORANGE),
    part(plate([[6.85, 1.92], [7.17, 1.92], [7.36, 2.36], [6.75, 2.41]], 0.13), CREAM),
    part(plate([[5.9, 0.75], [6.6, 0.75], [6.95, -0.15], [6.55, -0.1]], 0.09), NAVY),
    // nose camera, antenna, beacon
    part(sphere, NAVY, { at: [0, -1.02, -2.55], scale: 0.32 }),
    part(sphere, '#6fc6ef', { at: [0, -1.08, -2.83], scale: 0.12 }),
    part(cyl(0.02, 0.03, 0.9, 6), STEEL, { at: [0, 1.32, 3.4], rot: [0.35, 0, 0] }),
    part(sphere, '#ff4d4d', { at: [0, 1.72, 1.25], scale: 0.1 }),
    part(cyl(0.12, 0.2, 0.75, 14), STEEL, { at: [0, 2.2, 0.25] }),
  ])
  // Pitched, slightly drooping blades with painted tips
  const blade = (i: number) => {
    const g = new THREE.BoxGeometry(4.7, 0.05, 0.34, 12, 1, 2).translate(2.45, 0, 0)
    const p = g.attributes.position
    for (let k = 0; k < p.count; k++) { const x = p.getX(k); p.setY(k, p.getY(k) - 0.012 * x * x + p.getZ(k) * 0.12); p.setZ(k, p.getZ(k) * (1 - x * 0.05)) }
    g.computeVertexNormals()
    const tip = new THREE.BoxGeometry(0.42, 0.07, 0.29).translate(4.62, -0.255, 0)
    return [part(g, NAVY).rotateY((i * Math.PI) / 2), part(tip, '#ffd23f').rotateY((i * Math.PI) / 2)]
  }
  const rotor = merge([
    ...[0, 1, 2, 3].flatMap(blade),
    part(cyl(0.32, 0.36, 0.2), STEEL), part(sphere, NAVY, { at: [0, 0.12, 0], scale: [0.24, 0.16, 0.24] }),
  ])
  const tail = merge([0, 1].flatMap((i) => [
    part(box(0.05, 1.7, 0.16), NAVY, { rot: [(i * Math.PI) / 2, 0, 0] }),
    part(box(0.055, 0.2, 0.165), '#ffd23f', { at: i ? [0, 0, 0.78] : [0, 0.78, 0], rot: [(i * Math.PI) / 2, 0, 0] }),
    part(box(0.055, 0.2, 0.165), '#ffd23f', { at: i ? [0, 0, -0.78] : [0, -0.78, 0], rot: [(i * Math.PI) / 2, 0, 0] }),
  ]).concat(part(sphere, STEEL, { scale: 0.12 }), part(cyl(0.06, 0.06, 0.26, 12), STEEL, { at: [-0.12, 0, 0], rot: [0, 0, Math.PI / 2] })))
  return { body, rotor, tail }
}
