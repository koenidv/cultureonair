import * as THREE from 'three'

const COLORS = ['#ffd23f', '#ff8f86', '#8fe3c8', '#ffffff', '#9fd4ff']
type Note = { sprite: THREE.Sprite; life: number; span: number; velocity: THREE.Vector3; spin: number }

/** Little music notes that float out of the headphones while something plays. */
export class Notes {
  readonly group = new THREE.Group()
  private pool: Note[] = []
  private wait = 0

  constructor() {
    const textures = ['♪', '♫', '♬'].flatMap((glyph) => COLORS.map((color) => {
      const c = document.createElement('canvas')
      c.width = c.height = 96
      const x = c.getContext('2d')!
      x.font = '700 76px Jost, "Apple Symbols", "Segoe UI Symbol", sans-serif'
      x.textAlign = 'center'; x.textBaseline = 'middle'
      x.lineJoin = 'round'; x.lineWidth = 9; x.strokeStyle = '#2f3f6b'; x.fillStyle = color
      x.strokeText(glyph, 48, 50); x.fillText(glyph, 48, 50)
      const t = new THREE.CanvasTexture(c)
      t.colorSpace = THREE.NoColorSpace
      return t
    }))
    for (let i = 0; i < 22; i++) {
      const sprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: textures[(i * 7) % textures.length], transparent: true, depthWrite: false }))
      sprite.visible = false
      sprite.renderOrder = 8
      this.group.add(sprite)
      this.pool.push({ sprite, life: 0, span: 1, velocity: new THREE.Vector3(), spin: 0 })
    }
  }

  update(dt: number, playing: boolean, from: THREE.Object3D, up: THREE.Vector3) {
    this.wait -= dt
    if (playing && this.wait <= 0) {
      this.wait = 0.26 + Math.random() * 0.28
      const n = this.pool.find((p) => p.life <= 0)
      if (n) {
        const side = Math.random() < 0.5 ? -1 : 1
        n.sprite.position.set(side * 1.5, -1, -0.8).applyQuaternion(from.quaternion).add(from.position)
        n.velocity.set(side * (1.4 + Math.random() * 1.6), 1.6 + Math.random(), 1 + Math.random() * 2).applyQuaternion(from.quaternion)
        n.span = n.life = 2 + Math.random()
        n.spin = (Math.random() - 0.5) * 0.9
      }
    }
    for (const n of this.pool) {
      if (n.life <= 0) { n.sprite.visible = false; continue }
      n.life -= dt
      const t = 1 - n.life / n.span
      n.sprite.visible = true
      n.sprite.position.addScaledVector(n.velocity, dt).addScaledVector(up, dt * 1.1)
      n.velocity.multiplyScalar(1 - dt * 0.5)
      n.sprite.material.rotation = Math.sin(t * 7) * 0.28 + n.spin * t
      n.sprite.material.opacity = Math.min(1, (1 - t) * 2.5)
      n.sprite.scale.setScalar(1.6 * Math.min(1, t * 7) * (1 + 0.25 * Math.max(0, 1 - Math.abs(t * 7 - 1))))
    }
  }
}
